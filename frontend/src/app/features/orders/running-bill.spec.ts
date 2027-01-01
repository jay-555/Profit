import { nextKitchenItems, runningTotal } from './running-bill';

describe('Running bill rounds', () => {
  const first = { orderItemId: 'item-1', orderId: 'round-1', name: 'Aloo Kadai', quantity: 1, total: 200, sent: true };
  const second = { orderItemId: 'item-2', orderId: 'round-2', name: 'Lassi', quantity: 2, total: 150, sent: false };
  const third = { orderItemId: 'item-3', orderId: 'round-3', name: 'Ghevar', quantity: 1, total: 80, sent: false };

  it('sends only the unsent rounds and charges every item once', () => {
    expect(nextKitchenItems([first, second, third])).toEqual([second, third]);
    expect(runningTotal([first, second, third])).toBe(430);
  });

  it('rejects a line that would be charged twice', () => {
    expect(nextKitchenItems([first, { ...second, orderItemId: first.orderItemId }])).toBeNull();
    expect(runningTotal([second, second])).toBeNull();
  });
});
