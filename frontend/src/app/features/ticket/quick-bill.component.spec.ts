import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { TILL_KEY, deviceOrderOwner } from '../../core/auth/till.service';
import { BillRulesService } from '../../core/tenant/bill-rules.service';
import { GuestOrdersService } from '../../core/tenant/guest-orders.service';
import { ReceiptPrinter } from './bill-settle';
import { QuickBillComponent } from './quick-bill.component';
import { cartKey } from './ticket-cart';

describe('Quick bill window', () => {
  let fixture: ComponentFixture<QuickBillComponent>;
  let http: HttpTestingController;
  let printer: { open: jasmine.Spy; print: jasmine.Spy; close: jasmine.Spy };
  let events: string[];
  const guests = { enabled: signal(false), canDecide: signal(true), orders: signal<{ sessionId: string | null; tableId: string }[]>([]), refresh: () => {} };
  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent ?? '';
  const action = (name: string) => el().querySelector(`[data-action="${name}"]`) as HTMLButtonElement | null;
  const settle = async () => { for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); } };
  const get = (tail: string) => http.expectOne(r => r.method === 'GET' && r.url.endsWith(tail));
  const post = (tail: string) => http.expectOne(r => r.method === 'POST' && r.url.endsWith(tail));
  const totals = { subtotalMinor: 80000, discountMinor: 2000, serviceMinor: 0, taxableMinor: 78000, taxMinor: 3900, roundingMinor: 0, totalMinor: 81900 };
  const line = { itemName: 'Dal Tadka', variantName: null, quantity: 1, unitMinor: 80000, totalMinor: 81900, taxableMinor: 78000, taxMinor: 3900, modifiers: [], taxComponents: [] };
  const receipt = {
    sellerLegalName: 'Spice Route Pvt Ltd', sellerAddress: 'MG Road, Jaipur', gstin: '08ABCDE1234F1Z5', paperWidth: 80, footer: '', showPayment: true,
    paidMinor: 0, remainingMinor: 81900, payments: [],
    bill: { id: 'b1', billNumber: 'B-1', issuedAt: '2026-12-24T10:00:00Z', currency: 'INR', status: 'issued', totals, lines: [line] },
  };
  const ledger = { billId: 'b1', currency: 'INR', totalMinor: 81900, paidMinor: 0, remainingMinor: 81900, version: 0, payments: [] };

  async function open(orderLink = true) {
    events = [];
    printer = { open: jasmine.createSpy('open').and.returnValue({ window: {} }), print: jasmine.createSpy('print'), close: jasmine.createSpy('close') };
    TestBed.configureTestingModule({ imports: [QuickBillComponent], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
      { provide: GuestOrdersService, useValue: guests }, { provide: ReceiptPrinter, useValue: printer },
      { provide: AuthService, useValue: { user: () => ({ id: 'u' }) } },
      { provide: BillRulesService, useValue: { get: () => Promise.reject(new Error('off')) } },
      { provide: PermissionService, useValue: { hasPermission: () => true, hasAllPermissions: () => true, permissions: () => [] } }] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(QuickBillComponent);
    fixture.componentRef.setInput('scope', { tenantId: 't', outletId: 'o', userId: 'u' });
    fixture.componentRef.setInput('order', { sessionId: 's1', label: 'Table T2', tableId: 't2', type: 'dine-in' });
    fixture.componentRef.setInput('orderLink', orderLink);
    fixture.componentInstance.printed.subscribe(() => events.push('printed'));
    fixture.componentInstance.closed.subscribe(() => events.push('closed'));
    fixture.detectChanges();
    await settle();
  }
  async function toReview() {
    await open();
    get('/bill-request').flush({ status: 'none', revision: null, billId: null }); await settle();
    get('/estimate').flush({ revision: 'REV', confirmedPayableMinor: 84000, draftSubtotalMinor: 0 }); await settle();
    post('/bill-request').flush({ requestId: 'rq1', status: 'ready' }); await settle();
    post('/preview').flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp', totals, lines: [{ orderId: 'a', line: { ...line, orderItemId: 'i1' } }] });
    await settle();
  }
  async function issue() {
    action('print-bill')!.click();
    expect(printer.open).toHaveBeenCalled(); // in the tap itself, or the browser blocks the print
    await settle();
    post('/issue').flush({ billId: 'b1', totals, lines: [], requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp' }); await settle();
    get('/bills/b1/payments').flush(ledger); await settle();
    http.match(r => r.url.endsWith('/payment-preferences/collection')).forEach(r => r.flush({ cash: true, upi: true, debitCard: true, creditCard: true }));
  }
  const cart = (owner: string) => localStorage.setItem(cartKey('t', 'o', owner, 's1'), JSON.stringify({ lines: [{ lineId: 'l1', menuItemId: 'i1', name: 'Dal', quantity: 1, unitPrice: 100, variantId: null, variantName: null, optionIds: [], optionNames: [], notes: '' }], roundId: null, orderNote: '' }));

  beforeEach(() => localStorage.clear());
  afterEach(() => { fixture?.destroy(); guests.enabled.set(false); guests.orders.set([]); localStorage.clear(); });

  it('shows the final total and one Print button, not the full bill', async () => {
    await toReview();
    expect(action('print-bill')!.textContent).toContain('Print ₹819.00');
    expect(text()).toContain("can't be added or cancelled after");
    for (const full of ['coupon-toggle', 'split-bill', 'issue-only']) expect(action(full)).withContext(full).toBeNull();
    expect(text()).not.toContain('Dal Tadka');
  });

  it('issues and prints the bill, then tells the page', async () => {
    await toReview(); await issue();
    expect(events).toEqual([]);
    get('/bills/b1/receipt').flush(receipt); await settle();
    expect(printer.print).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['printed']);
  });

  it('cannot be closed between the tap and the printer', async () => {
    await toReview(); await issue();
    fixture.componentInstance.dismiss();
    expect(events).toEqual([]);
    get('/bills/b1/receipt').flush(receipt); await settle();
    fixture.componentInstance.dismiss();
    expect(events).toEqual(['printed', 'closed']);
  });

  it('stays open with Print again when the receipt cannot be printed', async () => {
    await toReview(); await issue();
    get('/bills/b1/receipt').flush(null, { status: 503, statusText: 'x' }); await settle();
    expect(events).toEqual([]);
    expect(text()).toContain('The bill is safe; tap Print again');
    expect(text()).toContain('not on paper yet');
    expect(text()).not.toContain('already printed');
    action('reprint')!.click(); await settle();
    get('/bills/b1/receipt').flush(receipt); await settle();
    post('/bills/b1/reprints').flush(null);
    expect(events).toEqual(['printed']);
  });

  it('keeps the same bill when More options opens the full screen', async () => {
    await toReview();
    action('more')!.click(); await settle();
    expect(text()).toContain('Dal Tadka');
    expect(action('split-bill')).toBeTruthy();
    http.expectNone(r => r.url.endsWith('/bill-request'));
  });

  it('offers Print again and Take payment when the bill is already printed', async () => {
    await open();
    get('/bill-request').flush({ status: 'issued', revision: 'R', billId: 'b1' }); await settle();
    get('/bills/b1/payments').flush(ledger); await settle();
    http.match(() => true).forEach(r => r.flush(null, { status: 503, statusText: 'x' })); await settle();
    expect(text()).toContain('Bill already printed');
    expect(text()).toContain('₹819.00');
    expect(action('reprint')).toBeTruthy();
    action('more')!.click(); await settle();
    expect(el().querySelector('[data-tender]')).toBeTruthy();
  });

  for (const till of [false, true]) {
    it(`will not bill items still unsent on this ${till ? 'till' : 'device'}, and links to the order`, async () => {
      if (till) localStorage.setItem(TILL_KEY, JSON.stringify({ id: 'desk', name: 'Desk', token: 'x', outletId: 'o', idleMinutes: 5 }));
      expect(deviceOrderOwner('u')).toBe(till ? 'till-desk' : 'u');
      cart(deviceOrderOwner('u'));
      await open();
      get('/bill-request').flush({ status: 'none', revision: null, billId: null }); await settle();
      expect(text()).toContain('not sent yet');
      expect(action('print-bill')).toBeNull();
      expect(el().querySelector('a.qb-open')!.getAttribute('href')).toBe('/ticket/session/s1?outlet=o');
    });
  }

  it('goes back to the order instead of linking to it on the order screen', async () => {
    cart('u');
    await open(false);
    get('/bill-request').flush({ status: 'none', revision: null, billId: null }); await settle();
    expect(el().querySelector('a.qb-open')).toBeNull();
    (el().querySelector('button.qb-open') as HTMLButtonElement).click();
    expect(events).toEqual(['closed']);
  });

  it('warns about a waiting guest order with a link to it', async () => {
    guests.enabled.set(true); guests.orders.set([{ sessionId: 's1', tableId: 't2' }]);
    await toReview();
    expect(text()).toContain('1 guest order from this table will not be on this bill');
    expect(el().querySelector('[data-note="guest-orders"] a')!.getAttribute('href')).toBe('/guest-orders');
  });

  it('shows an error with Try again when the table cannot be checked', async () => {
    await open();
    get('/bill-request').flush(null, { status: 500, statusText: 'x' }); await settle();
    http.match(() => true).forEach(r => r.flush(null, { status: 500, statusText: 'x' })); await settle();
    expect(text()).toContain('Try again');
    expect(action('print-bill')).toBeNull();
  });
});
