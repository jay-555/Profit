import { ReceiptPrinter } from './bill-settle';

describe('Receipt printer', () => {
  afterEach(() => document.querySelectorAll('[data-receipt-frame]').forEach(f => f.remove()));

  it('prints from a hidden frame on the page instead of a pop-up window', () => {
    const open = spyOn(window, 'open');
    const printer = new ReceiptPrinter();
    const target = printer.open()!;
    expect(open).not.toHaveBeenCalled();
    expect(target.frame?.isConnected).toBeTrue();
    expect(target.frame?.getAttribute('aria-hidden')).toBe('true');
    expect(target.window).toBe(target.frame!.contentWindow!);
    printer.close(target);
    expect(target.frame?.isConnected).toBeFalse();
  });

  it('writes the receipt into the frame and prints it', () => {
    const printer = new ReceiptPrinter();
    const target = printer.open()!;
    const print = spyOn(target.window, 'print');
    printer.print(target, {
      sellerLegalName: 'Spice Route Pvt Ltd', sellerAddress: 'MG Road, Jaipur', gstin: '08ABCDE1234F1Z5', paperWidth: 80, footer: 'Thank you', showPayment: false,
      paidMinor: 0, remainingMinor: 10500, payments: [],
      bill: { id: 'b1', billNumber: 'INV/7', issuedAt: '2026-12-21T10:00:00Z', currency: 'INR', status: 'issued',
        totals: { subtotalMinor: 10000, discountMinor: 0, serviceMinor: 0, taxableMinor: 10000, taxMinor: 500, roundingMinor: 0, totalMinor: 10500 },
        lines: [{ itemName: 'Dal Tadka', variantName: null, quantity: 1, unitMinor: 10000, totalMinor: 10500, taxableMinor: 10000, taxMinor: 500, modifiers: [], taxComponents: [] }] },
    } as never);
    expect(print).toHaveBeenCalled();
    expect(target.window.document.body.textContent).toContain('INV/7');
    expect(target.window.document.body.textContent).toContain('Dal Tadka');
  });
});
