import { ActiveBill } from '../../core/models/order.models';
import { oneRowPerTable } from './older-table-rows';

const row = (id: string, sessionId: string, extra: Partial<ActiveBill> = {}): ActiveBill => ({
  id, sessionId, orderId: id, orderNumber: id.toUpperCase(), invoiceNumber: null, tables: '15', customerName: null, type: 'dine-in',
  status: 'served', amount: 110, amountKind: 'estimate', updatedAt: '2026-12-30T10:00:00Z', consolidated: false,
  readyCount: 0, sentCount: 1, servedCount: 1, missingTicket: false, paymentPending: false, ...extra
});

describe('One row for a table opened before one-bill checkout', () => {
  it('adds up every KOT of the table and leaves other rows alone', () => {
    const one = row('d', 's2', { consolidated: true }), single = row('c', 's3');
    const rows = oneRowPerTable([row('b', 's1'), one, row('a', 's1', { amount: 410 }), single]);
    expect(rows.map(r => [r.id, r.amount, r.separateKots])).toEqual([['s1', 520, 2], ['d', 110, undefined], ['c', 110, undefined]]);
    expect(rows[0].orderNumber).toBe('A');
    expect(rows[0].servedCount).toBe(2);
    expect(rows[1]).toBe(one);
  });

  it('shows the KOT that still needs staff, whichever comes first', () => {
    for (const rows of [[row('a', 's1'), row('b', 's1', { status: 'draft' })], [row('b', 's1', { status: 'draft' }), row('a', 's1')]])
      expect(oneRowPerTable(rows)[0].status).toBe('draft');
  });

  it('calls the sum due only when every KOT has its bill, and hides it when one amount is hidden', () => {
    const due = { status: 'payment-due', amountKind: 'due' as const, invoiceNumber: 'INV-1', amount: 116 };
    expect(oneRowPerTable([row('a', 's1', due), row('b', 's1', due)])[0]).toEqual(jasmine.objectContaining({ amount: 232, amountKind: 'due', invoiceNumber: 'INV-1' }));
    expect(oneRowPerTable([row('a', 's1', due), row('b', 's1')])[0]).toEqual(jasmine.objectContaining({ status: 'payment-due', amountKind: 'estimate', invoiceNumber: null }));
    expect(oneRowPerTable([row('a', 's1', { amount: null, amountKind: null }), row('b', 's1')])[0].amount).toBeNull();
  });
});
