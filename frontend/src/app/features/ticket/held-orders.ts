import { DiningCustomer } from '../../core/tenant/live-tables.service';
import { Cart, CartStorage, cartCount, cartTotal, loadCartFromJson } from './ticket-cart';

/** A new order set aside before it went to the kitchen. It stays on this device only. */
export interface HeldOrder {
  id: string;
  at: string;
  orderType: 'dine-in' | 'takeaway' | 'delivery';
  tableId: string;
  tableLabel: string;
  delivery: { phone: string; name: string; address: string };
  cart: Cart;
  guests?: number | null;
  customer?: DiningCustomer | null;
  waiter?: string | null;
}
export const MAX_HELD = 20;

export const heldKey = (tenantId: string, outletId: string, userId: string) => `bd.held.v1.${tenantId}.${outletId}.${userId}`;

const text = (v: unknown) => typeof v === 'string' ? v : '';

/** Reads the held orders. An entry that is damaged is left out, never half trusted. */
export function loadHeld(storage: CartStorage, key: string): HeldOrder[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_HELD).flatMap((h: Partial<HeldOrder> | null) => {
      const cart = loadCartFromJson(JSON.stringify(h?.cart ?? null));
      if (!h || !cart.lines.length || typeof h.id !== 'string' || typeof h.at !== 'string' ||
        !['dine-in', 'takeaway', 'delivery'].includes(h.orderType ?? '')) return [];
      return [{ id: h.id, at: h.at, orderType: h.orderType!, tableId: text(h.tableId), tableLabel: text(h.tableLabel),
        delivery: { phone: text(h.delivery?.phone), name: text(h.delivery?.name), address: text(h.delivery?.address) },
        cart: { ...cart, roundId: null },
        ...(typeof h.guests === 'number' && Number.isInteger(h.guests) && h.guests >= 1 && h.guests <= 99 ? { guests: h.guests } : {}),
        ...(typeof h.customer?.phone === 'string' && h.customer.phone ? { customer: { phone: h.customer.phone, name: typeof h.customer.name === 'string' ? h.customer.name : null } } : {}),
        ...(typeof h.waiter === 'string' && h.waiter ? { waiter: h.waiter } : {}) }];
    });
  } catch { return []; }
}

/** False when the device would not keep them, so the caller never clears an order that was not saved. */
export function saveHeld(storage: CartStorage, key: string, held: readonly HeldOrder[]): boolean {
  try {
    if (held.length) storage.setItem(key, JSON.stringify(held));
    else storage.removeItem(key);
    return true;
  } catch { return false; }
}

export const heldCount = (h: HeldOrder) => cartCount(h.cart);
export const heldTotal = (h: HeldOrder) => cartTotal(h.cart);
export const heldPlace = (h: HeldOrder) => h.orderType === 'dine-in' ? (h.tableLabel ? `Table ${h.tableLabel}` : 'Dine-in')
  : h.orderType === 'takeaway' ? 'Takeaway' : (h.delivery.name ? `Delivery · ${h.delivery.name}` : 'Delivery');
