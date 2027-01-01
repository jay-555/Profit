import { ActiveBill } from '../../core/models/order.models';

/** The step that still needs staff first, so one row never hides an unsent or unpaid KOT behind a finished one. */
const FIRST = ['partially-paid', 'payment-due', 'billing', 'draft', 'ready', 'awaiting-kitchen', 'in-kitchen', 'served', 'empty', 'paid'];
const rank = (status: string) => { const i = FIRST.indexOf(status); return i < 0 ? FIRST.length : i; };
const add = (rows: ActiveBill[], of: (row: ActiveBill) => number | undefined) => rows.reduce((sum, row) => sum + (of(row) ?? 0), 0);

/**
 * A table opened before one-bill checkout comes back as one row per KOT. Staff settle a table, not a KOT, so its rows are
 * shown as one with everything it owes. The row keeps the visit's id, which does not change as KOTs are served or paid.
 */
export function oneRowPerTable(rows: readonly ActiveBill[]): ActiveBill[] {
  const visits = new Map<string, ActiveBill[]>();
  for (const row of rows) if (!row.consolidated) visits.set(row.sessionId, [...(visits.get(row.sessionId) ?? []), row]);
  return rows.flatMap(row => {
    const kots = row.consolidated ? [row] : visits.get(row.sessionId)!;
    if (kots.length === 1) return [row];
    if (kots[0] !== row) return [];
    const lead = [...kots].sort((a, b) => rank(a.status) - rank(b.status))[0];
    return [{
      ...lead,
      id: row.sessionId,
      orderNumber: kots.map(k => k.orderNumber).sort()[0],
      invoiceNumber: kots.length === kots.filter(k => k.invoiceNumber).length ? lead.invoiceNumber : null,
      amount: kots.some(k => k.amount === null) ? null : Math.round(add(kots, k => k.amount ?? 0) * 100) / 100,
      amountKind: kots.every(k => k.amountKind === 'due') ? 'due' : lead.amountKind === null ? null : 'estimate',
      readyCount: add(kots, k => k.readyCount), sentCount: add(kots, k => k.sentCount),
      servedCount: kots.some(k => k.servedCount == null) ? undefined : add(kots, k => k.servedCount),
      missingTicket: kots.some(k => k.missingTicket), paymentPending: kots.some(k => k.paymentPending),
      separateKots: kots.length
    }];
  });
}
