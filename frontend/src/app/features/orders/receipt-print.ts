import type { Receipt } from './bill-receipt.component';

const METHODS = ['Cash', 'UPI', 'Debit card', 'Credit card', 'Due'];

/** The receipt's words for a bill status. */
export function receiptStatus(status: string): string {
  return status === 'partially_paid' ? 'Partially paid' : status === 'paid' ? 'Paid' : 'Issued';
}

/**
 * Writes a receipt into a print window as plain text nodes (no interpolated HTML, scripts or external resources).
 * Shared by the receipt preview and the Bill & Settle screen so both print the same paper.
 */
export function writeReceipt(doc: Window, r: Receipt, width: number, statusLabel = receiptStatus(r.bill.status)): void {
  doc.opener = null;
  doc.document.title = 'Receipt ' + r.bill.billNumber;
  doc.document.body.replaceChildren();
  doc.document.head.querySelectorAll('style').forEach(s => s.remove());
  const style = doc.document.createElement('style');
  style.textContent = '@page{margin:2mm}body{margin:0;width:' + (width - 4) + 'mm;font:11px/1.4 monospace;color:#000;overflow-wrap:anywhere}p{margin:3px 0}h2{font-size:14px}';
  doc.document.head.appendChild(style);
  const line = (v: string, tag = 'p') => { const e = doc.document.createElement(tag); e.textContent = v; doc.document.body.appendChild(e); };
  const fmt = (n: number) => 'INR ' + (n / 100).toFixed(2);
  line(r.sellerLegalName, 'h2'); line(r.sellerAddress); line('GSTIN: ' + r.gstin);
  line((r.bill.sessionId ? 'Session invoice ' : 'Invoice ') + r.bill.billNumber);
  line(new Date(r.bill.issuedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST');
  for (const l of r.bill.lines) {
    line(l.itemName + (l.variantName ? ' (' + l.variantName + ')' : ''), 'strong');
    line(l.quantity + ' x ' + fmt(l.unitMinor) + ' | Line total ' + fmt(l.totalMinor));
    for (const m of l.modifiers) line(m.groupName + ': ' + m.optionName + ' ' + fmt(m.unitMinor));
    for (const t of l.taxComponents) line(t.code + ' ' + t.rateBps / 100 + '%: ' + fmt(t.amountMinor));
  }
  const t = r.bill.totals;
  for (const [name, value] of [['Subtotal', t.subtotalMinor], ['Discount', t.discountMinor], ['Service charge', t.serviceMinor],
    ['Taxable', t.taxableMinor], ['GST', t.taxMinor], ['Round-off', t.roundingMinor], ['Total', t.totalMinor],
    ['Paid', r.paidMinor], ['Balance', r.remainingMinor]] as [string, number][]) line(name + ': ' + fmt(value));
  if (r.dueMinor) line('Due (to pay later): ' + fmt(r.dueMinor));
  line('Status: ' + statusLabel);
  if (r.showPayment) for (const p of r.payments) {
    line(METHODS[p.method] + ': ' + fmt(p.amountMinor));
    if (p.cashTenderedMinor !== null) { line('Cash received: ' + fmt(p.cashTenderedMinor)); if (p.tipMinor) line('Tip: ' + fmt(p.tipMinor)); line('Change: ' + fmt(p.changeMinor)); }
  }
  line(r.footer);
}
