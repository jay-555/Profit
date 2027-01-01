import { HeldOrder, heldPlace, loadHeld, saveHeld } from './held-orders';

describe('Held orders', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  };
  const held: HeldOrder = { id: 'h1', at: '2026-12-29T10:00:00Z', orderType: 'dine-in', tableId: 't1', tableLabel: 'T1',
    delivery: { phone: '', name: '', address: '' },
    cart: { roundId: null, orderNote: 'Quick', lines: [{ lineId: 'l1', menuItemId: 'm', name: 'Dal', variantId: null, variantName: null, optionIds: [], optionNames: [], unitPrice: 100, quantity: 2, notes: '' }] } };

  it('keeps an order with its table and note, and forgets the key once none are left', () => {
    const storage = memory();
    expect(saveHeld(storage, 'k', [held])).toBeTrue();
    expect(loadHeld(storage, 'k')).toEqual([held]);
    expect(heldPlace(held)).toBe('Table T1');
    saveHeld(storage, 'k', []);
    expect(storage.getItem('k')).toBeNull();
  });

  it('leaves out damaged entries and says when the device cannot save', () => {
    const storage = memory();
    storage.setItem('k', JSON.stringify([{ id: 'x' }, null, held]));
    expect(loadHeld(storage, 'k').map(h => h.id)).toEqual(['h1']);
    storage.setItem('k', 'not json');
    expect(loadHeld(storage, 'k')).toEqual([]);
    expect(saveHeld({ ...storage, setItem: () => { throw new Error('full'); } }, 'k', [held])).toBeFalse();
  });

  it('keeps the guests and customer chosen before the first KOT, and drops a damaged choice', () => {
    const storage = memory();
    const withPeople: HeldOrder = { ...held, guests: 3, customer: { phone: '9876543210', name: 'Asha' } };
    saveHeld(storage, 'k', [withPeople]);
    expect(loadHeld(storage, 'k')).toEqual([withPeople]);
    storage.setItem('k', JSON.stringify([{ ...held, guests: -1, customer: { name: 'No number' } }]));
    expect(loadHeld(storage, 'k')).toEqual([held]);
  });
});
