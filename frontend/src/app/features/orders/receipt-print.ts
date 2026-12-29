import { paymentName } from './payment-labels';
import type { Receipt, ReceiptLayout } from './bill-receipt.component';

/** What a thermal printer can really print on: the roll is wider than its print head. */
const PRINTABLE_MM: Record<number, number> = { 58: 48, 80: 72 };
const TEXT_PX: Record<ReceiptLayout['textSize'], number> = { small: 11, normal: 12, large: 14 };

/** The receipt's words for a bill status. */
export function receiptStatus(status: string): string {
  return status === 'partially_paid' ? 'Partially paid' : status === 'paid' ? 'Paid' : 'Issued';
}

/** What the bill calls its discount: the coupon code, the customer's tag, Complimentary for a free bill, or just Discount. */
export function discountLabel(couponCode?: string | null, tagName?: string | null, pointsUsed?: number | null, complimentary = false): string {
  return complimentary ? 'Complimentary' : typeof pointsUsed === 'number' ? 'Loyalty points' + (pointsUsed ? ` (${pointsUsed} used)` : '') : couponCode ? 'Coupon ' + couponCode : tagName ? tagName + ' discount' : 'Discount';
}

/** Bills issued before the layout was kept print their seller details in full, as they did then. */
export function receiptLayout(r: Receipt): ReceiptLayout {
  return r.layout ?? {
    tradingName: r.sellerLegalName, outletName: null, phone: null, fssai: null,
    showGstin: true, showFssai: false, showAddress: true, showPhone: false, showLegalName: false,
    header: '', headerAlign: 'center', textSize: 'normal', showItemRate: true, showModifiers: true, showItemTax: false,
    showCustomer: true, showDeliveryAddress: true, showWaiter: true,
  };
}

/** Styles for the bill, the same on screen and on paper. */
export function billCss(): string {
  return `
.bill{box-sizing:border-box;background:#fff;color:#000;font-family:Arial,"Liberation Sans",Helvetica,sans-serif;line-height:1.35;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;padding:3mm 0}
.bill p{margin:0}
.bill .name{font-size:1.45em;font-weight:700;line-height:1.2}
.bill .center{text-align:center}
.bill .rule{border-top:1px dashed #000;margin:.5em 0}
.bill .row{display:flex;justify-content:space-between;gap:.6em}
.bill .row>:last-child{text-align:right;white-space:nowrap}
.bill .row.wrap>:last-child{white-space:normal}
.bill .total{font-size:1.4em;font-weight:700;margin:.15em 0}
.bill table{width:100%;border-collapse:collapse;font:inherit;table-layout:auto}
.bill th,.bill td{padding:.15em 0;text-align:left;vertical-align:top;font-size:1em}
.bill th{font-weight:700;border-bottom:1px solid #000}
.bill .num{text-align:right;white-space:nowrap;overflow-wrap:normal;padding-left:.6em}
.bill .item{font-weight:700}
.bill .sub{padding:0 0 0 .8em;font-size:.92em}
.bill .banner{border:1px solid #000;font-weight:700;text-align:center;padding:.2em;margin-bottom:.5em}
.bill .foot{margin-top:.5em}`;
}

/**
 * Draws a bill from its receipt and the restaurant's receipt settings, as plain text nodes (no interpolated HTML, scripts or
 * external resources). The setup preview, the receipt preview and the printer all use this, so they always match.
 */
export function renderBill(doc: Document, r: Receipt, width: number, statusLabel = receiptStatus(r.bill.status), sample = false): HTMLElement {
  const layout = receiptLayout(r), t = r.bill.totals;
  const el = (tag: string, cls = '', text = '') => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const amount = (n: number) => (n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const root = el('div', 'bill');
  root.style.width = (PRINTABLE_MM[width] ?? 72) + 'mm';
  root.style.fontSize = (TEXT_PX[layout.textSize] ?? TEXT_PX.normal) + 'px';
  const add = (tag: string, cls: string, text: string) => root.appendChild(el(tag, cls, text));
  const rule = () => root.appendChild(el('div', 'rule'));
  const row = (label: string, value: string, cls = '') => {
    const e = el('div', cls ? 'row ' + cls : 'row'); e.append(el('span', '', label), el('span', '', value)); root.appendChild(e);
  };

  if (sample) add('p', 'banner', 'SAMPLE - NOT AN INVOICE');
  const side = layout.headerAlign === 'left' ? '' : 'center';
  const name = layout.tradingName || r.sellerLegalName;
  add('p', ('name ' + side).trim(), name);
  if (layout.header) add('p', side, layout.header);
  if (layout.showLegalName && r.sellerLegalName !== name) add('p', side, r.sellerLegalName);
  if (layout.outletName && layout.outletName !== name && layout.outletName !== r.sellerAddress) add('p', side, layout.outletName);
  if (layout.showAddress) add('p', side, r.sellerAddress);
  if (layout.showPhone && layout.phone) add('p', side, 'Phone: ' + layout.phone);
  if (layout.showGstin && r.gstin !== 'UNREGISTERED') add('p', side, 'GSTIN: ' + r.gstin);
  if (layout.showFssai && layout.fssai) add('p', side, 'FSSAI: ' + layout.fssai);
  rule();
  row('Invoice', r.bill.billNumber, 'wrap');
  row('Date', new Date(r.bill.issuedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }), 'wrap');
  if (layout.showCustomer !== false && (r.customerName || r.customerPhone)) {
    if (r.customerName) row('Customer', r.customerName, 'wrap');
    if (r.customerPhone) row('Phone', r.customerPhone, 'wrap');
  }
  // A GST bill must name the business it is for, so this prints even when the customer's own name and phone are hidden.
  const buyer = r.customerBusiness;
  if (buyer?.gstin) {
    row('Billed to', buyer.name ?? '', 'wrap');
    row('Business address', buyer.address ?? '', 'wrap');
    row('Customer GSTIN', buyer.gstin, 'wrap');
  }
  if (layout.showDeliveryAddress !== false && r.deliveryAddress) row('Address', r.deliveryAddress, 'wrap');
  if (layout.showWaiter !== false && r.waiterName) row('Waiter', r.waiterName, 'wrap');
  rule();

  const table = el('table'), head = el('tr'), columns = layout.showItemRate ? 4 : 3;
  head.append(el('th', '', 'Item'), el('th', 'num', 'Qty'));
  if (layout.showItemRate) head.append(el('th', 'num', 'Rate'));
  head.append(el('th', 'num', 'Amount'));
  const thead = el('thead'), body = el('tbody'); thead.append(head); table.append(thead, body);
  const under = (text: string) => { const tr = el('tr'), td = el('td', 'sub', text); td.setAttribute('colspan', String(columns)); tr.append(td); body.append(tr); };
  for (const l of r.bill.lines) {
    const tr = el('tr');
    tr.append(el('td', 'item', l.itemName + (l.variantName ? ' (' + l.variantName + ')' : '')), el('td', 'num', String(l.quantity)));
    if (layout.showItemRate) tr.append(el('td', 'num', amount(l.unitMinor)));
    // The amount as entered, before discount and GST, so the column adds up to the subtotal.
    tr.append(el('td', 'num', amount(l.grossMinor ?? l.totalMinor)));
    body.append(tr);
    if (l.hsnCode) under('HSN ' + l.hsnCode);
    // A packing charge is part of the amount, so it prints even when add-ons are hidden.
    for (const m of l.modifiers) if (layout.showModifiers || m.groupName === 'Packing') under('+ ' + m.optionName + (m.unitMinor ? ' ' + amount(m.unitMinor) : ''));
    if (layout.showItemTax) for (const c of l.taxComponents) under(c.code + ' ' + c.rateBps / 100 + '%: ' + amount(c.amountMinor));
  }
  root.append(table);
  rule();

  row('Subtotal', amount(t.subtotalMinor));
  if (t.discountMinor) row(discountLabel(r.bill.couponCode, r.bill.customerTagName, r.bill.pointsUsed, !!r.bill.complimentary), '-' + amount(t.discountMinor));
  if (t.serviceMinor) row('Service charge', amount(t.serviceMinor));
  if (t.taxMinor) {
    row('Taxable value', amount(t.taxableMinor));
    const taxes = new Map<string, number>();
    for (const l of r.bill.lines) for (const c of l.taxComponents) if (c.amountMinor) {
      const key = c.code + ' ' + c.rateBps / 100 + '%'; taxes.set(key, (taxes.get(key) ?? 0) + c.amountMinor);
    }
    // Only trust the split when it adds up to the bill's tax; otherwise show one GST line.
    const split = [...taxes].reduce((s, [, v]) => s + v, 0) === t.taxMinor ? [...taxes] : [['GST', t.taxMinor] as [string, number]];
    for (const [label, value] of split) row(label, amount(value));
  }
  if (t.roundingMinor) row('Round-off', (t.roundingMinor < 0 ? '-' : '+') + amount(Math.abs(t.roundingMinor)));
  rule();
  row('TOTAL', '₹' + amount(t.totalMinor), 'total');
  rule();
  if (r.showPayment) for (const p of r.payments) {
    row(paymentName(p.method, p.note), amount(p.amountMinor));
    if (p.cashTenderedMinor !== null && (p.changeMinor || p.tipMinor)) {
      row('Cash received', amount(p.cashTenderedMinor));
      if (p.tipMinor) row('Tip', amount(p.tipMinor));
      if (p.changeMinor) row('Change', amount(p.changeMinor));
    } else if (p.tipMinor) row('Tip', amount(p.tipMinor));
  }
  if (r.dueMinor) row('Due Amount', amount(r.dueMinor));
  if (r.remainingMinor && r.paidMinor) { row('Paid', amount(r.paidMinor)); row('Balance', amount(r.remainingMinor)); }
  if (r.pointsEarned) row(r.bill.status === 'paid' ? 'Points earned' : 'Points on full payment', String(r.pointsEarned));
  row('Status', r.bill.complimentary ? 'Complimentary' : statusLabel);
  if (r.footer) add('p', 'foot center', r.footer);
  return root;
}

/**
 * Writes the bill into a print window or frame. The page is set to the paper roll's width and the bill's own height, so the
 * printer does not lay it out on A4 or feed a long blank tail.
 */
export function writeReceipt(target: Window, r: Receipt, width: number, statusLabel = receiptStatus(r.bill.status), sample = false): void {
  target.opener = null;
  const doc = target.document, paper = width === 58 ? 58 : 80;
  doc.title = 'Receipt ' + r.bill.billNumber;
  doc.head.querySelectorAll('style').forEach(s => s.remove());
  const style = doc.createElement('style');
  style.textContent = 'html,body{margin:0;padding:0;background:#fff}body>.bill{margin:0 auto}body{width:' + paper + 'mm}' + billCss();
  doc.head.appendChild(style);
  const bill = renderBill(doc, r, paper, statusLabel, sample);
  doc.body.replaceChildren(bill);
  const height = Math.ceil(bill.getBoundingClientRect().height * 25.4 / 96) + 2;
  // A page wider than it is tall would be printed sideways.
  style.textContent += '@page{size:' + paper + 'mm ' + Math.max(height, paper + 1) + 'mm;margin:0}';
}
