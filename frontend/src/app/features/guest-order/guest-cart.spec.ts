import {
  GuestCart, MAX_LINES, addLine, cartTotal, emptyCart, loadCart, loadGuestKey, priceLine, pruneCart, saveCart, setNotes, setQuantity
} from './guest-cart';
import { GuestMenu, GuestOrderLine } from './guest-order.models';

const menu: GuestMenu = {
  restaurantName: 'Fixture', outletName: 'Main', tableLabel: '1', currency: 'INR', orderingNote: null,
  categories: [{ id: 'c', name: 'All', items: [
    { id: 'tea', name: 'Tea', description: null, dietaryType: 'veg', isBestseller: false, price: 20.1, variants: [], groups: [] },
    { id: 'pizza', name: 'Pizza', description: null, dietaryType: 'veg', isBestseller: false, price: 0, variants: [{ id: 'small', name: 'Small', price: 150 }],
      groups: [{ id: 'crust', name: 'Crust', minSelections: 1, maxSelections: 1, options: [{ id: 'thin', name: 'Thin', price: 25.2, dietaryType: 'veg' }] }] }
  ] }]
};
const line = (menuItemId: string, extra: Partial<GuestOrderLine> = {}): GuestOrderLine =>
  ({ menuItemId, variantId: null, modifierOptionIds: [], quantity: 1, notes: null, ...extra });
const pizza = line('pizza', { variantId: 'small', modifierOptionIds: ['thin'] });

describe('guest cart', () => {
  beforeEach(() => localStorage.clear());

  it('adds the same dish to its line and keeps a dish with a note apart', () => {
    let cart = addLine(addLine(emptyCart(), line('tea')), line('tea'));
    expect(cart.lines).toEqual([line('tea', { quantity: 2 })]);
    cart = addLine(setNotes(cart, 0, ' No sugar '), line('tea'));
    expect(cart.lines.map(row => [row.quantity, row.notes])).toEqual([[2, 'No sugar'], [1, null]]);
  });

  it('gives a changed order a new id and leaves a full order alone', () => {
    const first = addLine(emptyCart(), line('tea'));
    expect(setQuantity(first, 0, 2).requestId).not.toBe(first.requestId);
    expect(first.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const full: GuestCart = { requestId: 'full', lines: Array.from({ length: MAX_LINES }, (_, i) => line('dish-' + i)) };
    expect(addLine(full, line('tea'))).toBe(full);
  });

  it('removes a line at zero and caps the quantity', () => {
    const cart = addLine(emptyCart(), line('tea'));
    expect(setQuantity(cart, 0, 99).lines[0].quantity).toBe(20);
    expect(setQuantity(cart, 0, 0).lines).toEqual([]);
  });

  it('prices sizes and add-ons without rounding errors', () => {
    const priced = [priceLine(menu, line('tea', { quantity: 3 }))!, priceLine(menu, pizza)!];
    expect(priced.map(row => row.total)).toEqual([60.3, 175.2]);
    expect(priced[1].choices).toBe('Small, Thin');
    expect(cartTotal(priced)).toBe(235.5);
  });

  it('drops what the menu no longer offers', () => {
    expect(priceLine(menu, line('pizza'))).toBeNull();
    expect(priceLine(menu, line('pizza', { variantId: 'small' }))).toBeNull();
    const cart: GuestCart = { requestId: 'old', lines: [line('gone'), line('tea')] };
    const pruned = pruneCart(menu, cart);
    expect(pruned.removed).toBe(1);
    expect(pruned.cart.lines).toEqual([line('tea')]);
    const unchanged: GuestCart = { requestId: 'same', lines: [line('tea')] };
    expect(pruneCart(menu, unchanged).cart).toBe(unchanged);
  });

  it('remembers the order for each table code and the key for the phone', () => {
    const cart = addLine(emptyCart(), pizza);
    saveCart(localStorage, 'table-a', cart);
    expect(loadCart(localStorage, 'table-a')).toEqual(cart);
    expect(loadCart(localStorage, 'table-b').lines).toEqual([]);
    localStorage.setItem('hos_guest_cart_table-a', '{"lines":"bad"}');
    expect(loadCart(localStorage, 'table-a').lines).toEqual([]);
    const key = loadGuestKey(localStorage);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(loadGuestKey(localStorage)).toBe(key);
  });

  it('still works when the browser refuses storage', () => {
    const blocked = { getItem: () => { throw new Error('blocked'); } } as unknown as Storage;
    expect(loadGuestKey(blocked)).toMatch(/^[0-9a-f]{64}$/);
    expect(loadCart(blocked, 't').lines).toEqual([]);
  });
});
