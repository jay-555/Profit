import { InjectionToken } from '@angular/core';
import { CustomDish } from '../orders/order-customization';
import { DiningTicket, SendRoundBody, TicketRound } from './ticket.models';

/** One dish waiting on the device. Prices are for one unit, with the size and add-ons already included. */
export interface CartLine {
  lineId: string;
  menuItemId: string;
  name: string;
  variantId: string | null;
  variantName: string | null;
  optionIds: string[];
  optionNames: string[];
  unitPrice: number;
  quantity: number;
  notes: string;
  /** Set only on an open price dish: the price staff typed, before add-ons. `unitPrice` already includes it. */
  openPrice?: number;
  /** True for a one-off item with a custom name that is not on the menu. */
  openItem?: boolean;
  /** Kitchen station chosen for an open item. */
  stationId?: string;
}
export const EMPTY_MENU_ITEM = '00000000-0000-0000-0000-000000000000';
/** The unsent items for one table on one device. `roundId` is set once a send starts, and kept until the server confirms it. */
/** `orderNote` is one note for the whole order, shown on every kitchen slip of the send. */
export interface Cart { lines: CartLine[]; roundId: string | null; orderNote?: string; }

export const emptyCart = (): Cart => ({ lines: [], roundId: null });
export const MAX_QUANTITY = 99;
export const MAX_LINES = 50;
export const MAX_NOTE = 500;
export const MAX_ORDER_NOTE = 200;
export const MAX_OPEN_PRICE = 9999999.99;

/** Reads a typed price: rupees above zero with at most two decimals. Anything else gives null. */
export function parseOpenPrice(text: string): number | null {
  const clean = text.trim();
  if (!/^(\d{1,7}(\.\d{0,2})?|\.\d{1,2})$/.test(clean)) return null;
  const price = Number(clean);
  return price > 0 ? price : null;
}
const isOpenPrice = (price: unknown): price is number =>
  typeof price === 'number' && price > 0 && price <= MAX_OPEN_PRICE;

/** Puts the customer's allergy note first in the whole-order note, keeping what staff typed, within the note limit. */
export function allergyOrderNote(current: string, allergy: string): string {
  const flag = `ALLERGY: ${allergy.trim()}`;
  const rest = current.trim();
  return (rest ? `${flag}. ${rest}` : flag).slice(0, MAX_ORDER_NOTE);
}
/** Quick notes for the kitchen, offered in the Notes dialog. */
export const NOTE_OPTIONS = ['No onion', 'No garlic', 'Less spicy', 'Extra spicy', 'Less oil', 'No sugar', 'Extra sauce', 'Serve first', 'Pack separately'] as const;

export function newId(): string { return crypto.randomUUID(); }

const cents = (amount: number) => Math.round(amount * 100);
export function lineTotal(line: CartLine): number { return cents(line.unitPrice) * line.quantity / 100; }
export function cartTotal(cart: Cart): number { return cart.lines.reduce((sum, l) => sum + cents(l.unitPrice) * l.quantity, 0) / 100; }
export function cartCount(cart: Cart): number { return cart.lines.reduce((sum, l) => sum + l.quantity, 0); }

/** Two taps on the same dish with the same choices, note and typed price become one line. */
function sameDish(a: CartLine, b: CartLine): boolean {
  return a.menuItemId === b.menuItemId && a.variantId === b.variantId && a.notes.trim() === b.notes.trim() && a.openPrice === b.openPrice &&
    !!a.openItem === !!b.openItem && a.stationId === b.stationId && a.name === b.name && a.unitPrice === b.unitPrice &&
    [...a.optionIds].sort().join() === [...b.optionIds].sort().join();
}

export function addLine(cart: Cart, line: CartLine): Cart {
  const match = cart.lines.find(l => sameDish(l, line));
  if (match) return changeQuantity(cart, match.lineId, match.quantity + line.quantity);
  if (cart.lines.length >= MAX_LINES) return cart;
  return { ...cart, lines: [...cart.lines, { ...line, quantity: Math.min(line.quantity, MAX_QUANTITY) }] };
}
/** A quantity of zero or less removes the line. */
export function changeQuantity(cart: Cart, lineId: string, quantity: number): Cart {
  if (!Number.isInteger(quantity) || quantity < 1) return removeLine(cart, lineId);
  return { ...cart, lines: cart.lines.map(l => l.lineId === lineId ? { ...l, quantity: Math.min(quantity, MAX_QUANTITY) } : l) };
}
export function setNotes(cart: Cart, lineId: string, notes: string): Cart {
  return { ...cart, lines: cart.lines.map(l => l.lineId === lineId ? { ...l, notes: notes.slice(0, MAX_NOTE) } : l) };
}
/**
 * Changes the typed price of one open price line, keeping its add-ons. `addOns` is what the add-ons cost today; it is used
 * only for a line added before the dish became open price, which has no typed price to subtract.
 */
export function setOpenPrice(cart: Cart, lineId: string, price: number, addOns = 0): Cart {
  if (!isOpenPrice(price)) return cart;
  return { ...cart, lines: cart.lines.map(l => {
    if (l.lineId !== lineId) return l;
    const extra = l.openPrice === undefined ? cents(addOns) : cents(l.unitPrice) - cents(l.openPrice);
    return { ...l, openPrice: price, unitPrice: (cents(price) + extra) / 100 };
  }) };
}
export function setOrderNote(cart: Cart, note: string): Cart {
  return { ...cart, orderNote: note.slice(0, MAX_ORDER_NOTE) };
}
export function removeLine(cart: Cart, lineId: string): Cart {
  return { ...cart, lines: cart.lines.filter(l => l.lineId !== lineId) };
}

/** Builds a cart line for a dish and the choices made, priced from the current menu, or from `openPrice` on an open price dish. */
export function lineFor(dish: CustomDish, variantId: string | null, optionIds: string[], quantity = 1, notes = '', openPrice?: number): CartLine {
  const variant = dish.variants.find(v => v.id === variantId) ?? null;
  const options = dish.groups.flatMap(g => g.options).filter(o => optionIds.includes(o.id));
  const typed = dish.openPrice ? openPrice : undefined;
  const unitPrice = (cents(typed ?? variant?.price ?? dish.price) + cents(dish.packingCharge ?? 0) + options.reduce((sum, o) => sum + cents(o.price), 0)) / 100;
  return {
    lineId: newId(), menuItemId: dish.id, name: dish.name, variantId, variantName: variant?.name ?? null,
    optionIds: [...optionIds], optionNames: options.map(o => o.name), unitPrice, quantity, notes,
    ...(typed === undefined ? {} : { openPrice: typed }),
  };
}

/**
 * Prices waiting lines from the menu as it is now, for example after the order becomes a takeaway or moves to another area.
 * A line whose dish, size or add-ons left the menu keeps its price; the send says what is wrong with it.
 */
export function repriceLines(cart: Cart, dishes: readonly CustomDish[]): Cart {
  let changed = false;
  const lines = cart.lines.map(line => {
    const dish = line.openItem ? undefined : dishes.find(d => d.id === line.menuItemId);
    if (!dish || (dish.openPrice && line.openPrice === undefined)) return line;
    const now = lineFor(dish, line.variantId, line.optionIds, line.quantity, line.notes, line.openPrice);
    const complete = now.optionNames.length === line.optionIds.length && (!line.variantId || now.variantName !== null);
    if (!complete || now.unitPrice === line.unitPrice) return line;
    changed = true;
    return { ...line, unitPrice: now.unitPrice };
  });
  return changed ? { ...cart, lines } : cart;
}

/** Builds a cart line for an open item: custom name, typed price, quantity and kitchen station. */
export function openItemLine(name: string, price: number, quantity: number, stationId: string, notes = ''): CartLine {
  return {
    lineId: newId(), menuItemId: EMPTY_MENU_ITEM, name: name.trim(), variantId: null, variantName: null,
    optionIds: [], optionNames: [], unitPrice: price, quantity: Math.min(Math.max(quantity, 1), MAX_QUANTITY), notes,
    openItem: true, stationId, openPrice: price,
  };
}

/** A dish that needs no choices can be added with one tap. */
export function needsChoice(dish: CustomDish): boolean {
  return dish.openPrice || dish.variants.length > 0 || dish.groups.some(g => g.options.length > 0);
}

/**
 * Copies the last sent round into new lines at today's prices. Dishes that are gone or sold out are named
 * in `skipped` so staff can see what did not come across. Open price dishes are skipped too: their price must be typed again.
 */
export function repeatRound(round: TicketRound | undefined, dishes: readonly CustomDish[]): { lines: CartLine[]; skipped: string[] } {
  const lines: CartLine[] = [];
  const skipped: string[] = [];
  for (const sent of round?.lines ?? []) {
    const dish = dishes.find(d => d.id === sent.menuItemId);
    const variantOk = !sent.variantId || !!dish?.variants.find(v => v.id === sent.variantId && v.isAvailable);
    const optionsOk = sent.modifierOptionIds.every(id => dish?.groups.some(g => g.options.some(o => o.id === id && o.isAvailable)));
    if (!dish || !dish.available || dish.openPrice || !variantOk || !optionsOk) { skipped.push(sent.itemName); continue; }
    lines.push(lineFor(dish, sent.variantId, sent.modifierOptionIds, sent.quantity, sent.notes ?? ''));
  }
  return { lines, skipped };
}

/** The kitchen has no separate field for the order note, so it is added to every line to print on each station's slip. */
function lineNote(line: CartLine, orderNote: string): string | null {
  const own = line.notes.trim();
  const all = orderNote ? (own ? `${own} | ORDER: ${orderNote}` : `ORDER: ${orderNote}`) : own;
  return all ? all.slice(0, MAX_NOTE) : null;
}

export function sendBody(cart: Cart, roundId: string, print: boolean): SendRoundBody {
  const orderNote = (cart.orderNote ?? '').trim();
  return {
    roundId, print, expectedSubtotal: cartTotal(cart),
    lines: cart.lines.map(l => ({
      lineId: l.lineId, menuItemId: l.openItem ? EMPTY_MENU_ITEM : l.menuItemId, variantId: l.variantId, modifierOptionIds: l.optionIds,
      quantity: l.quantity, notes: lineNote(l, orderNote),
      ...(l.openPrice === undefined ? {} : { unitPrice: l.openPrice }),
      ...(l.openItem ? { openItemName: l.name, stationId: l.stationId } : {}),
    })),
  };
}

/** True when the server already holds a round with this id, so the send went through even though the reply was lost. */
export function roundSent(ticket: DiningTicket | null, roundId: string | null): boolean {
  return !!roundId && !!ticket?.rounds.some(r => r.orderId === roundId);
}

// ---- Saving the cart on the device so a reload or a lost signal never loses typed items ----

export interface CartStorage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void; }
export const cartKey = (tenantId: string, outletId: string, userId: string, session: string) =>
  `bd.cart.v1.${tenantId}.${outletId}.${userId}.${session}`;

const isLine = (l: unknown): l is CartLine => {
  const x = l as CartLine;
  return !!x && typeof x.lineId === 'string' && typeof x.menuItemId === 'string' && typeof x.name === 'string' &&
    (x.variantId === null || typeof x.variantId === 'string') && (x.variantName === null || typeof x.variantName === 'string') &&
    Array.isArray(x.optionIds) && x.optionIds.every(i => typeof i === 'string') &&
    Array.isArray(x.optionNames) && x.optionNames.every(i => typeof i === 'string') &&
    typeof x.unitPrice === 'number' && Number.isFinite(x.unitPrice) && x.unitPrice >= 0 &&
    Number.isInteger(x.quantity) && x.quantity >= 1 && x.quantity <= MAX_QUANTITY && typeof x.notes === 'string' && x.notes.length <= MAX_NOTE &&
    (x.openPrice === undefined || isOpenPrice(x.openPrice)) &&
    (x.openItem === undefined || x.openItem === true) &&
    (x.stationId === undefined || typeof x.stationId === 'string') &&
    (!x.openItem || (typeof x.stationId === 'string' && x.stationId.length > 0 && isOpenPrice(x.openPrice) && x.name.trim().length > 0));
};
/** Reads a cart from saved text. Damaged data gives an empty cart, never a half-trusted one. */
export function loadCartFromJson(raw: string | null): Cart {
  try {
    if (!raw) return emptyCart();
    const parsed = JSON.parse(raw) as Cart;
    if (!Array.isArray(parsed.lines) || parsed.lines.length > MAX_LINES || !parsed.lines.every(isLine) ||
      (parsed.roundId !== null && typeof parsed.roundId !== 'string')) return emptyCart();
    const orderNote = typeof parsed.orderNote === 'string' ? parsed.orderNote.slice(0, MAX_ORDER_NOTE) : '';
    return { lines: parsed.lines, roundId: parsed.roundId, orderNote };
  } catch { return emptyCart(); }
}
/** Returns the saved cart, or an empty one when nothing valid is saved. Damaged data is ignored, never trusted. */
export function loadCart(storage: CartStorage, key: string): Cart {
  try { return loadCartFromJson(storage.getItem(key)); } catch { return emptyCart(); }
}
export function saveCart(storage: CartStorage, key: string, cart: Cart): void {
  try {
    if (!cart.lines.length && !cart.roundId) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(cart));
  } catch { /* Storage can be full or blocked; the cart still works in memory. */ }
}

export const CART_STORAGE = new InjectionToken<CartStorage>('Where unsent items are kept on this device', {
  providedIn: 'root', factory: () => localStorage,
});
