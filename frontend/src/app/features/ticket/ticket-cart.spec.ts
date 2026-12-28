import { CustomDish } from '../orders/order-customization';
import {
  Cart, CartStorage, addLine, cartKey, cartTotal, changeQuantity, emptyCart, lineFor, loadCart, needsChoice, repeatRound, roundSent,
  saveCart, loadCartFromJson, sendBody, setNotes, setOpenPrice, setOrderNote, parseOpenPrice, repriceLines, allergyOrderNote, openItemLine } from './ticket-cart';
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
  it('asks about optional add-ons too, so staff can pick them', () => {
    const extras = { id: 'g', name: 'Extras', minSelections: 0, maxSelections: 2, options: [{ id: 'o', name: 'Cheese', price: 20, isAvailable: true, modifierGroupId: 'g' }] };
    expect(needsChoice(dish({ groups: [extras as never] }))).toBeTrue();
    expect(needsChoice(dish({ groups: [{ ...extras, options: [] } as never] }))).toBeFalse();
  });
  it('accepts only a typed price above zero with at most two decimals', () => {
    expect(['120', ' 99.5 ', '0.01', '.5', '9999999.99'].map(parseOpenPrice)).toEqual([120, 99.5, 0.01, 0.5, 9999999.99]);
    expect(['', '0', '0.00', '-5', '1.234', '1e3', 'abc', '12,5', '.', '10000000'].map(parseOpenPrice)).toEqual(Array(10).fill(null));
  });
  describe('open price dish', () => {
    const fish = dish({ id: 'fish', price: 0, openPrice: true,
      groups: [{ id: 'g', name: 'Extras', minSelections: 0, maxSelections: 1, options: [{ id: 'o', name: 'Butter', price: 20, isAvailable: true, modifierGroupId: 'g' } as never] } as never] });
    it('always asks before adding, and prices the line from the typed price plus add-ons', () => {
      expect(needsChoice(fish)).toBeTrue();
      const line = lineFor(fish, null, ['o'], 2, '', 450.5);
      expect(line.openPrice).toBe(450.5);
      expect(line.unitPrice).toBe(470.5);
      const body = sendBody(addLine(emptyCart(), line), 'r', false);
      expect(body.lines[0].unitPrice).toBe(450.5);
      expect(body.expectedSubtotal).toBe(941);
    });
    it('merges lines only when the typed price is the same', () => {
      let cart = addLine(emptyCart(), lineFor(fish, null, [], 1, '', 300));
      cart = addLine(cart, lineFor(fish, null, [], 1, '', 300));
      cart = addLine(cart, lineFor(fish, null, [], 1, '', 350));
      expect(cart.lines.map(l => [l.quantity, l.openPrice])).toEqual([[2, 300], [1, 350]]);
    });
    it('changes the typed price before sending and keeps the add-ons', () => {
      let cart = addLine(emptyCart(), lineFor(fish, null, ['o'], 1, '', 300));
      cart = setOpenPrice(cart, cart.lines[0].lineId, 400);
      expect(cart.lines[0].unitPrice).toBe(420);
      expect(setOpenPrice(cart, cart.lines[0].lineId, 0)).toBe(cart);
      // Added at the menu price before the dish became open price.
      let old = addLine(emptyCart(), lineFor({ ...fish, price: 100, openPrice: false }, null, ['o']));
      old = setOpenPrice(old, old.lines[0].lineId, 400, 20);
      expect(old.lines[0]).toEqual(jasmine.objectContaining({ openPrice: 400, unitPrice: 420 }));
    });
    it('comes back after a reload, and a damaged price is not trusted', () => {
      const cart = addLine(emptyCart(), lineFor(fish, null, [], 1, '', 300));
      expect(loadCartFromJson(JSON.stringify(cart)).lines[0].openPrice).toBe(300);
      expect(loadCartFromJson(JSON.stringify({ ...cart, lines: [{ ...cart.lines[0], openPrice: -1 }] })).lines).toEqual([]);
    });
    it('is left out when the last round is repeated', () => {
      const round = { lines: [{ menuItemId: 'fish', variantId: null, modifierOptionIds: [], itemName: 'Fresh fish', quantity: 1, notes: null }] } as unknown as TicketRound;
      expect(repeatRound(round, [fish])).toEqual({ lines: [], skipped: ['Fresh fish'] });
    });
    it('sends no price for an ordinary dish', () => {
      const line = lineFor(dish(), null, [], 1, '', 5);
      expect(line.unitPrice).toBe(200);
      expect('unitPrice' in sendBody(addLine(emptyCart(), line), 'r', false).lines[0]).toBeFalse();
    });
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
  it('keeps an open item as its own line and sends the custom name, price and station', () => {
    const cart = addLine(emptyCart(), openItemLine('Chef special', 180, 2, 'st1'));
    expect(cart.lines[0]).toEqual(jasmine.objectContaining({ name: 'Chef special', openItem: true, stationId: 'st1', quantity: 2, unitPrice: 180 }));
    const body = sendBody(cart, 'r1', false);
    expect(body.lines[0]).toEqual(jasmine.objectContaining({ openItemName: 'Chef special', stationId: 'st1', unitPrice: 180, quantity: 2 }));
    expect(loadCartFromJson(JSON.stringify(cart)).lines[0].openItem).toBeTrue();
  });
  it('reprices waiting lines when the menu or the place changes, and leaves the ones it cannot check', () => {
    const fish = dish({ id: 'f', name: 'Fish', price: 0, openPrice: true, packingCharge: 5 } as Partial<CustomDish>);
    let cart = [lineFor(dish(), null, [], 2), lineFor(fish, null, [], 1, '', 300), lineFor(dish({ id: 'gone' }), null, [])].reduce(addLine, emptyCart());
    cart = addLine(cart, openItemLine('Special', 50, 1, 'st'));
    expect(cart.lines.map(l => l.unitPrice)).toEqual([200, 305, 200, 50]);
    const packed = repriceLines(cart, [dish({ packingCharge: 10 }), { ...fish, packingCharge: 8 }]);
    expect(packed.lines.map(l => l.unitPrice)).toEqual([210, 308, 200, 50]);
    expect(packed.lines.map(l => l.lineId)).toEqual(cart.lines.map(l => l.lineId));
    expect(repriceLines(packed, [dish({ packingCharge: 10 }), { ...fish, packingCharge: 8 }])).toBe(packed);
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
