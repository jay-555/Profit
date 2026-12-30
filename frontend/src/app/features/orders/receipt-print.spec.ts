import { Receipt, ReceiptLayout, validReceipt } from './bill-receipt.component';
import { renderBill, renderCreditNote, writeCreditNote, writeReceipt } from './receipt-print';

describe('Printed bill', () => {
  const layout: ReceiptLayout = {
    tradingName: 'Spice Route', outletName: 'MG Road', phone: '0141 555', fssai: 'F123', showGstin: true, showFssai: true, showAddress: true,
    showPhone: true, showLegalName: true, header: 'Pure veg', headerAlign: 'center', textSize: 'normal', showItemRate: true, showModifiers: true, showItemTax: false,
  };
  const receipt = (over: Partial<ReceiptLayout> | null = {}, extra: Partial<Receipt> = {}): Receipt => ({
    sellerLegalName: 'Spice Route Pvt Ltd', sellerAddress: '12 MG Road, Jaipur', gstin: '08ABCDE1234F1Z5', paperWidth: 80, footer: 'Come again',
    showPayment: true, paidMinor: 52500, remainingMinor: 0, payments: [{ id: 'p', method: 0, amountMinor: 52500, cashTenderedMinor: 60000, changeMinor: 7500 }],
    layout: over && { ...layout, ...over },
    bill: { id: 'b', billNumber: 'POS/7', issuedAt: '2026-12-21T10:00:00Z', currency: 'INR', status: 'paid',
      totals: { subtotalMinor: 50000, discountMinor: 0, serviceMinor: 0, taxableMinor: 50000, taxMinor: 2500, roundingMinor: 0, totalMinor: 52500 },
      lines: [{ orderItemId: 'i', itemName: 'Dal Tadka', variantName: 'Full', quantity: 2, unitMinor: 24000, modifierMinor: 1000,
        modifiers: [{ groupName: 'Extras', optionName: 'Ghee', unitMinor: 1000 }], grossMinor: 50000, taxableMinor: 50000, taxMinor: 2500, totalMinor: 52500,
        taxComponents: [{ code: 'CGST', rateBps: 250, amountMinor: 1250 }, { code: 'SGST', rateBps: 250, amountMinor: 1250 }] }] },
    ...extra,
  });
  const text = (r: Receipt) => renderBill(document, r, r.paperWidth).textContent!;

  it('prints a free bill as Complimentary, with no tax and nothing to pay', () => {
    const r = receipt({}, { paidMinor: 0, payments: [] });
    const [line] = r.bill.lines;
    r.bill = { ...r.bill, complimentary: 'guest_complaint', totals: { subtotalMinor: 50000, discountMinor: 50000, serviceMinor: 0, taxableMinor: 0, taxMinor: 0, roundingMinor: 0, totalMinor: 0 },
      lines: [{ ...line, taxableMinor: 0, taxMinor: 0, totalMinor: 0, taxComponents: line.taxComponents.map(c => ({ ...c, amountMinor: 0 })) }] };
    expect(validReceipt(r, 'b', 0)).toBeTrue();
    expect(text(r)).toContain('Complimentary-500.00');
    expect(text(r)).toContain('TOTAL₹0.00');
    expect(text(r)).toContain('StatusComplimentary');
    expect(text(r)).not.toContain('GST 2.5%');
    // Why it was free is for the restaurant, not the guest.
    expect(text(r)).not.toContain('complaint');
  });

  it('prints a credit note with its own number, the bill it is for and the tax given back', () => {
    const note = { id: 'n', creditNoteNumber: 'CN/POS/000001', createdAt: '2026-12-22T10:00:00Z', reasonCode: 'quality', note: 'Cold', refundMethod: 'upi',
      taxableMinor: 25000, taxMinor: 1250, roundingMinor: 0, totalMinor: 26250, lines: [{ billLineId: 'l', orderItemId: 'i', name: 'Dal Tadka (Full)', quantity: 1, taxableMinor: 25000, totalMinor: 26250,
        taxComponents: [{ code: 'CGST', rateBps: 250, amountMinor: 625 }, { code: 'SGST', rateBps: 250, amountMinor: 625 }] }] };
    const r = receipt({}, { customerBusiness: { gstin: '27ABCDE1234F1Z5', name: 'Acme', address: 'Pune' } as never });
    r.bill.lines = [{ ...r.bill.lines[0], hsnCode: '996331' }];
    const printed = renderCreditNote(document, r, note, 80).textContent!;
    for (const part of ['CREDIT NOTE', 'Spice Route Pvt Ltd', '08ABCDE1234F1Z5', 'Credit noteCN/POS/000001', 'For invoicePOS/7', '27ABCDE1234F1Z5', 'Dal Tadka (Full)1250.00', 'HSN 996331',
      'Taxable value250.00', 'CGST 2.5%6.25', 'SGST 2.5%6.25', 'REFUND₹262.50', 'Given back byUPI', 'ReasonFood quality: Cold', 'Signature']) expect(printed).withContext(part).toContain(part);
    const frame = document.body.appendChild(document.createElement('iframe'));
    writeCreditNote(frame.contentWindow!, r, note, 58);
    expect(frame.contentDocument!.title).toBe('Credit note CN/POS/000001');
    expect(frame.contentDocument!.head.textContent).toContain('58mm');
    frame.remove();
  });

  it('prints the HSN code when the dish has one, and packing even when add-ons are hidden', () => {
    const r = receipt({ showModifiers: false });
    expect(text(r)).not.toContain('HSN');
    const [line] = r.bill.lines;
    r.bill.lines = [{ ...line, hsnCode: '996331', modifiers: [...line.modifiers, { groupName: 'Packing', optionName: 'Packing charge', unitMinor: 1000 }] }];
    expect(text(r)).toContain('HSN 996331');
    expect(text(r)).toContain('Packing charge 10.00');
    expect(text(r)).not.toContain('Ghee');
  });

  it('prints what an Other payment was and the tip charged with it', () => {
    const printed = text(receipt({}, { payments: [{ id: 'p', method: 10, amountMinor: 52500, cashTenderedMinor: null, changeMinor: 0, tipMinor: 2000, note: 'Paytm wallet' }] }));
    expect(printed).toContain('Other: Paytm wallet525.00');
    expect(printed).toContain('Tip20.00');
    expect(printed).toContain('TOTAL₹525.00');
  });

  it('prints each detail only while its setting is on', () => {
    const cases: [keyof ReceiptLayout, string][] = [['showGstin', '08ABCDE1234F1Z5'], ['showFssai', 'F123'], ['showAddress', '12 MG Road, Jaipur'],
      ['showPhone', '0141 555'], ['showLegalName', 'Spice Route Pvt Ltd'], ['showItemRate', '240.00'], ['showModifiers', 'Ghee']];
    for (const [key, shown] of cases) {
      expect(text(receipt())).withContext(key).toContain(shown);
      expect(text(receipt({ [key]: false }))).withContext(key).not.toContain(shown);
    }
    expect(text(receipt())).toContain('Pure veg');
    expect(text(receipt())).toContain('Come again');
  });

  it('prints the customer and delivery address when those settings are on', () => {
    const printed = text(receipt({}, { customerName: 'Asha Verma', customerPhone: '+919876543210', deliveryAddress: '12 MG Road, Jaipur' }));
    expect(printed).toContain('Asha Verma');
    expect(printed).toContain('+919876543210');
    expect(printed).toContain('12 MG Road, Jaipur');
    expect(text(receipt({ showCustomer: false, showDeliveryAddress: false }, { customerName: 'Asha Verma', customerPhone: '+919876543210', deliveryAddress: '12 MG Road, Jaipur' }))).not.toContain('Asha Verma');
  });

  it('prints the business the bill is for, even when the customer name is hidden', () => {
    const customerBusiness = { gstin: '27AAPFU0939F1ZV', name: 'Asha Traders', address: '44 Park Street, Pune' };
    for (const showCustomer of [true, false]) {
      const printed = text(receipt({ showCustomer }, { customerName: 'Asha Verma', customerBusiness }));
      for (const shown of ['27AAPFU0939F1ZV', 'Asha Traders', '44 Park Street, Pune']) expect(printed).withContext(shown).toContain(shown);
    }
    expect(text(receipt({}, { customerBusiness: null }))).not.toContain('Billed to');
  });

  it('shows GST once for the bill, and under items only when asked', () => {
    const count = (r: Receipt) => text(r).split('CGST 2.5%').length - 1;
    expect(count(receipt())).toBe(1);
    expect(count(receipt({ showItemTax: true }))).toBe(2);
  });

  it('leaves out zero lines and an unregistered GSTIN', () => {
    const t = text(receipt({}, { gstin: 'UNREGISTERED' }));
    for (const word of ['Discount', 'Service charge', 'Round-off', 'Balance', 'GSTIN']) expect(t).not.toContain(word);
  });

  it('prints the coupon code and amount when a coupon was applied', () => {
    const billed = receipt();
    billed.bill = { ...billed.bill, couponCode: 'SAVE10', totals: { ...billed.bill.totals, discountMinor: 5000, totalMinor: 47500 } };
    expect(text(billed)).toContain('Coupon SAVE10');
    expect(text(billed)).toContain('50.00');
  });

  it('names the customer tag that gave the discount', () => {
    const billed = receipt();
    billed.bill = { ...billed.bill, customerTagName: 'VIP', totals: { ...billed.bill.totals, discountMinor: 5000, totalMinor: 47500 } };
    expect(text(billed)).toContain('VIP discount');
  });

  it('shows the loyalty points used and earned', () => {
    const billed = receipt();
    billed.pointsEarned = 8;
    billed.bill = { ...billed.bill, pointsUsed: 120, totals: { ...billed.bill.totals, discountMinor: 12000 } };
    expect(text(billed)).toContain('Loyalty points (120 used)');
    billed.bill.status = 'issued';
    expect(text(billed)).toContain('Points on full payment');
    billed.bill.status = 'paid';
    expect(text(billed)).toContain('Points earned');
  });

  it('applies the text size and header position', () => {
    const bill = renderBill(document, receipt({ textSize: 'large', headerAlign: 'left' }), 58);
    expect(bill.style.fontSize).toBe('14px');
    expect(bill.style.width).toBe('48mm');
    expect(bill.querySelector('.name')!.classList).not.toContain('center');
  });

  it('keeps the seller details on bills issued before the layout was kept', () => {
    const t = text(receipt(null));
    for (const word of ['Spice Route Pvt Ltd', '12 MG Road, Jaipur', '08ABCDE1234F1Z5']) expect(t).toContain(word);
  });

  it('sets the page to the roll width and the height of the bill', () => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
    document.body.appendChild(frame);
    try {
      writeReceipt(frame.contentWindow!, receipt(), 80);
      const size = /@page\{size:80mm (\d+)mm;margin:0\}/.exec(frame.contentDocument!.head.textContent!);
      expect(size).not.toBeNull();
      expect(Number(size![1])).toBeGreaterThan(80);
      expect(Number(size![1])).toBeLessThan(200);
    } finally { frame.remove(); }
  });
});
