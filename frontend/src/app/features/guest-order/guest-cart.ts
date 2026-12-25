import { GuestMenu, GuestMenuItem, GuestOrderLine, GuestOrderSubmission } from './guest-order.models';

export const MAX_LINES = 20;
export const MAX_QUANTITY = 20;
export const MAX_NOTES = 200;

/**
 * The order being put together on this phone. The request id changes with every edit, so sending the
 * same order again after a lost reply is recognised, while a changed order counts as a new one.
 */
export interface GuestCart { requestId: string; lines: GuestOrderLine[]; }

export interface PricedCartLine { line: GuestOrderLine; name: string; choices: string; unitPrice: number; total: number; }

const paise = (amount: number) => Math.round(amount * 100);

/** crypto.randomUUID is missing when a phone opens the page over plain http, so the id is built from random bytes. */
export function newRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = toHex(bytes);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function newGuestKey(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function emptyCart(): GuestCart {
  return { requestId: newRequestId(), lines: [] };
}

/** Whether a dish needs a choice before it can be added. */
export function needsChoice(item: GuestMenuItem): boolean {
  return item.variants.length > 0 || item.groups.length > 0;
}

export function addLine(cart: GuestCart, line: GuestOrderLine): GuestCart {
  const same = cart.lines.findIndex(row => row.menuItemId === line.menuItemId && row.variantId === line.variantId && !row.notes && !line.notes
    && row.modifierOptionIds.length === line.modifierOptionIds.length && row.modifierOptionIds.every(id => line.modifierOptionIds.includes(id)));
  if (same >= 0) return setQuantity(cart, same, cart.lines[same].quantity + line.quantity);
  if (cart.lines.length >= MAX_LINES) return cart;
  return { requestId: newRequestId(), lines: [...cart.lines, line] };
}

/** Quantity zero removes the line. */
export function setQuantity(cart: GuestCart, index: number, quantity: number): GuestCart {
  const lines = quantity < 1
    ? cart.lines.filter((_, i) => i !== index)
    : cart.lines.map((line, i) => i === index ? { ...line, quantity: Math.min(quantity, MAX_QUANTITY) } : line);
  return { requestId: newRequestId(), lines };
}

export function setNotes(cart: GuestCart, index: number, notes: string): GuestCart {
  const value = notes.trim().slice(0, MAX_NOTES) || null;
  return { requestId: newRequestId(), lines: cart.lines.map((line, i) => i === index ? { ...line, notes: value } : line) };
}

/** Prices a line from the menu on screen. Returns null when the dish, size or an add-on is no longer offered. */
export function priceLine(menu: GuestMenu, line: GuestOrderLine): PricedCartLine | null {
  const item = menu.categories.flatMap(category => category.items).find(row => row.id === line.menuItemId);
  if (!item) return null;
  const variant = item.variants.find(row => row.id === line.variantId);
  if (!variant && (line.variantId || item.variants.length)) return null;
  const options = item.groups.flatMap(group => group.options).filter(option => line.modifierOptionIds.includes(option.id));
  if (options.length !== line.modifierOptionIds.length) return null;
  for (const group of item.groups) {
    const picked = group.options.filter(option => line.modifierOptionIds.includes(option.id)).length;
    if (picked < group.minSelections || picked > group.maxSelections) return null;
  }
  const unit = paise(variant?.price ?? item.price) + options.reduce((sum, option) => sum + paise(option.price), 0);
  return {
    line,
    name: item.name,
    choices: [variant?.name, ...options.map(option => option.name)].filter(Boolean).join(', '),
    unitPrice: unit / 100,
    total: unit * line.quantity / 100
  };
}

export function cartTotal(lines: readonly PricedCartLine[]): number {
  return lines.reduce((sum, line) => sum + paise(line.total), 0) / 100;
}

/** Drops lines the menu no longer offers and names what was dropped by count. */
export function pruneCart(menu: GuestMenu, cart: GuestCart): { cart: GuestCart; removed: number } {
  const lines = cart.lines.filter(line => priceLine(menu, line));
  const removed = cart.lines.length - lines.length;
  return { cart: removed ? { requestId: newRequestId(), lines } : cart, removed };
}

export function toSubmission(cart: GuestCart, total: number): GuestOrderSubmission {
  return { requestId: cart.requestId, lines: cart.lines, expectedSubtotal: total };
}

const GUEST_KEY = 'hos_guest_key';
const cartKey = (token: string) => 'hos_guest_cart_' + token;

/** Private browsing can refuse storage. The page then works until it is closed. */
export function loadGuestKey(storage: Storage): string {
  try {
    const saved = storage.getItem(GUEST_KEY);
    if (saved && /^[0-9a-f]{64}$/.test(saved)) return saved;
    const key = newGuestKey();
    storage.setItem(GUEST_KEY, key);
    return key;
  } catch {
    return newGuestKey();
  }
}

export function loadCart(storage: Storage, token: string): GuestCart {
  try {
    const saved = JSON.parse(storage.getItem(cartKey(token)) ?? 'null') as GuestCart | null;
    const usable = saved && typeof saved.requestId === 'string' && Array.isArray(saved.lines)
      && saved.lines.every(line => typeof line?.menuItemId === 'string' && Array.isArray(line.modifierOptionIds) && Number.isInteger(line.quantity));
    return usable ? saved : emptyCart();
  } catch {
    return emptyCart();
  }
}

export function saveCart(storage: Storage, token: string, cart: GuestCart): void {
  try {
    if (cart.lines.length) storage.setItem(cartKey(token), JSON.stringify(cart));
    else storage.removeItem(cartKey(token));
  } catch { /* The order stays on screen. */ }
}
