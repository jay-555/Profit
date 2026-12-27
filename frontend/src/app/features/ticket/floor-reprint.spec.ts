import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ReceiptPrinter } from './bill-settle';
import { reprintSessionBill } from './floor-reprint';

describe('Reprint from the floor', () => {
  const scope = { tenantId: 't', outletId: 'o' };
  const target = { window: {} as Window };
  let http: HttpTestingController, client: HttpClient, printer: jasmine.SpyObj<ReceiptPrinter>;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController); client = TestBed.inject(HttpClient);
    printer = jasmine.createSpyObj<ReceiptPrinter>('ReceiptPrinter', ['open', 'print', 'close']);
  });
  afterEach(() => http.verify());
  const tick = () => new Promise(r => setTimeout(r, 0));
  const receipt = (billId: string) => ({
    sellerLegalName: 'Spice Route Pvt Ltd', sellerAddress: 'MG Road, Jaipur', gstin: '08ABCDE1234F1Z5', paperWidth: 80, footer: '', showPayment: true,
    paidMinor: 0, remainingMinor: 10500, payments: [],
    bill: { id: billId, billNumber: 'INV/1', issuedAt: '2026-12-21T10:00:00Z', currency: 'INR', status: 'issued',
      totals: { subtotalMinor: 10000, discountMinor: 0, serviceMinor: 0, taxableMinor: 10000, taxMinor: 500, roundingMinor: 0, totalMinor: 10500 },
      lines: [{ itemName: 'Dal Tadka', variantName: null, quantity: 1, unitMinor: 10000, totalMinor: 10500, taxableMinor: 10000, taxMinor: 500, modifiers: [],
        taxComponents: [{ code: 'CGST', rateBps: 250, amountMinor: 250 }, { code: 'SGST', rateBps: 250, amountMinor: 250 }] }] },
  });

  it('prints the issued bill of the table', async () => {
    const done = reprintSessionBill(client, printer, target, scope, 's1');
    http.expectOne(r => r.url.endsWith('/billing/sessions/s1/bill-request') && r.headers.get('X-Outlet-Id') === 'o').flush({ status: 'issued', billId: 'b1' });
    await tick();
    http.expectOne(r => r.url.endsWith('/billing/bills/b1/receipt')).flush(receipt('b1'));
    expect(await done).toBe('printed');
    // The activity log hears about it, and the paper is out whether or not that works.
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/billing/bills/b1/reprints') && r.headers.get('X-Outlet-Id') === 'o').flush(null, { status: 404, statusText: 'Not Found' });
    expect(printer.print).toHaveBeenCalledWith(target, jasmine.objectContaining({ gstin: '08ABCDE1234F1Z5' }));
  });

  it('asks nothing of the server when the print window was blocked', async () => {
    expect(await reprintSessionBill(client, printer, null, scope, 's1')).toBe('blocked');
  });

  it('closes the window and reports a failure when the receipt does not match the bill', async () => {
    const done = reprintSessionBill(client, printer, target, scope, 's1');
    http.expectOne(r => r.url.endsWith('/bill-request')).flush({ status: 'settled', billId: 'b1' });
    await tick();
    http.expectOne(r => r.url.endsWith('/receipt')).flush(receipt('other'));
    expect(await done).toBe('failed');
    expect(printer.close).toHaveBeenCalledWith(target);
    expect(printer.print).not.toHaveBeenCalled();
  });
});
