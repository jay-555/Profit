import { CustomDish } from '../orders/order-customization';
import {
  Cart, CartStorage, addLine, cartKey, cartTotal, changeQuantity, emptyCart, lineFor, loadCart, needsChoice, repeatRound, roundSent,
  saveCart, loadCartFromJson, sendBody, setNotes, setOrderNote, allergyOrderNote } from './ticket-cart';
import { DiningTicket, TicketRound } from './ticket.models';

const dish = (over: Partial<CustomDish> = {}): CustomDish => ({
  id: 'd1', name: 'Paneer Tikka', categoryId: 'c', description: null, dietaryType: 'veg', price: 200, available: true,
  variants: [], groups: [], requiresSelection: false, ...over,
} as CustomDish);
const memory = (): CartStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: k => void data.delete(k) };
};

describe('Table ticket cart', () => {
  it('merges two taps on the same dish into one line', () => {
    let cart = addLine(emptyCart(), lineFor(dish(), null, []));
    cart = addLine(cart, lineFor(dish(), null, []));
    expect(cart.lines.length).toBe(1);
    expect(cart.lines[0].quantity).toBe(2);
  });
  it('keeps lines apart when the note or the add-ons differ', () => {
    let cart = addLine(emptyCart(), lineFor(dish(), null, []));
    cart = addLine(cart, lineFor(dish(), null, [], 1, 'No onion'));
    expect(cart.lines.length).toBe(2);
  });
  it('adds prices in whole paise so totals never drift', () => {
    const cart = addLine(emptyCart(), lineFor(dish({ price: 0.1 }), null, [], 3));
    expect(cartTotal(cart)).toBe(0.3);
  });
  it('removes a line when its quantity drops below one', () => {
    let cart = addLine(emptyCart(), lineFor(dish(), null, []));
    cart = changeQuantity(cart, cart.lines[0].lineId, 0);
    expect(cart.lines).toEqual([]);
  });
  it('caps quantity at 99 and notes at 500 characters', () => {
    let cart = addLine(emptyCart(), lineFor(dish(), null, []));
    cart = changeQuantity(cart, cart.lines[0].lineId, 500);
    cart = setNotes(cart, cart.lines[0].lineId, 'x'.repeat(900));
    expect(cart.lines[0].quantity).toBe(99);
    expect(cart.lines[0].notes.length).toBe(500);
  });
  it('prices a line with its size and add-ons', () => {
    const d = dish({
      variants: [{ id: 'v', name: 'Full', price: 300, isAvailable: true } as never],
      groups: [{ id: 'g', name: 'Extras', minSelections: 0, maxSelections: 2, options: [{ id: 'o', name: 'Cheese', price: 20, isAvailable: true, modifierGroupId: 'g' } as never] } as never],
    });
    const line = lineFor(d, 'v', ['o']);
    expect(line.unitPrice).toBe(320);
    expect(needsChoice(d)).toBeTrue();
    expect(needsChoice(dish())).toBeFalse();
  });
  it('builds the send body with the expected total and no empty notes', () => {
    const cart: Cart = addLine(emptyCart(), lineFor(dish(), null, [], 2));
    const body = sendBody(cart, 'round-1', true);
    expect(body.roundId).toBe('round-1');
    expect(body.print).toBeTrue();
    expect(body.expectedSubtotal).toBe(400);
    expect(body.lines[0].notes).toBeNull();
  });
  it('adds the order note to every line, after the dish note', () => {
    let cart: Cart = addLine(emptyCart(), lineFor(dish(), null, [], 1, 'No onion'));
    cart = addLine(cart, lineFor(dish({ id: 'd2', name: 'Naan' }), null, []));
    cart = setOrderNote(cart, ' Birthday ');
    const notes = sendBody(cart, 'r', false).lines.map(l => l.notes);
    expect(notes).toEqual(['No onion | ORDER: Birthday', 'ORDER: Birthday']);
  });
  it('caps the order note and keeps it through saving and loading, and old saved carts still load', () => {
    const cart = setOrderNote(addLine(emptyCart(), lineFor(dish(), null, [])), 'x'.repeat(300));
    expect(cart.orderNote!.length).toBe(200);
    expect(loadCartFromJson(JSON.stringify(cart)).orderNote).toBe('x'.repeat(200));
    const old = { lines: cart.lines, roundId: null };
    expect(loadCartFromJson(JSON.stringify(old)).lines.length).toBe(1);
    expect(loadCartFromJson(JSON.stringify(old)).orderNote).toBe('');
  });
  it('knows a round landed when the ticket already holds its id', () => {
    const ticket = { rounds: [{ orderId: 'r1' }] } as DiningTicket;
    expect(roundSent(ticket, 'r1')).toBeTrue();
    expect(roundSent(ticket, 'r2')).toBeFalse();
    expect(roundSent(null, 'r1')).toBeFalse();
    expect(roundSent(ticket, null)).toBeFalse();
  });
  it('repeats the last round and names the dishes that are gone or sold out', () => {
    const round = { lines: [
      { menuItemId: 'd1', variantId: null, modifierOptionIds: [], quantity: 2, notes: 'Less spicy', itemName: 'Paneer Tikka' },
      { menuItemId: 'gone', variantId: null, modifierOptionIds: [], quantity: 1, notes: null, itemName: 'Old Special' },
      { menuItemId: 'd2', variantId: null, modifierOptionIds: [], quantity: 1, notes: null, itemName: 'Dal' },
    ] } as unknown as TicketRound;
    const result = repeatRound(round, [dish(), dish({ id: 'd2', name: 'Dal', available: false })]);
    expect(result.lines.map(l => [l.name, l.quantity, l.notes])).toEqual([['Paneer Tikka', 2, 'Less spicy']]);
    expect(result.skipped).toEqual(['Old Special', 'Dal']);
  });

  describe('saved on the device', () => {
    it('brings the cart and its round id back after a reload', () => {
      const storage = memory(), key = cartKey('t', 'o', 'u', 's');
      saveCart(storage, key, { ...addLine(emptyCart(), lineFor(dish(), null, [])), roundId: 'r1' });
      const back = loadCart(storage, key);
      expect(back.lines.length).toBe(1);
      expect(back.roundId).toBe('r1');
    });
    it('keeps each table and each user separate', () => {
      expect(cartKey('t', 'o', 'u', 's1')).not.toBe(cartKey('t', 'o', 'u', 's2'));
      expect(cartKey('t', 'o', 'u1', 's')).not.toBe(cartKey('t', 'o', 'u2', 's'));
    });
    it('ignores damaged or tampered data', () => {
      const storage = memory();
      storage.setItem('k', '{not json');
      expect(loadCart(storage, 'k')).toEqual(emptyCart());
      storage.setItem('k', JSON.stringify({ lines: [{ lineId: 1 }], roundId: null }));
      expect(loadCart(storage, 'k')).toEqual(emptyCart());
    });
    it('deletes the saved copy once the cart is empty', () => {
      const storage = memory();
      saveCart(storage, 'k', addLine(emptyCart(), lineFor(dish(), null, [])));
      saveCart(storage, 'k', emptyCart());
      expect(storage.data.has('k')).toBeFalse();
    });
  });
});

describe('Allergy order note', () => {
  it('puts the allergy first and keeps what staff typed, within the limit', () => {
    expect(allergyOrderNote('', ' Peanuts ')).toBe('ALLERGY: Peanuts');
    expect(allergyOrderNote('Serve together', 'Peanuts')).toBe('ALLERGY: Peanuts. Serve together');
    expect(allergyOrderNote('x'.repeat(200), 'Peanuts').length).toBe(200);
  });
});
