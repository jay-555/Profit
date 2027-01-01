import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ReceiptPrinter } from '../ticket/bill-settle';
import { OrderBillComponent } from './order-bill.component';

const scope = { tenantId: 't', outletId: 'o', userId: 'u' };
const ORDER = '0d3f3a5e-1111-4222-8333-444455556666';
const BILL = '9a1b2c3d-1111-4222-8333-444455556666';
const ITEM = 'aa1b2c3d-1111-4222-8333-444455556666';
const FP = 'a'.repeat(64);
const totals = { subtotalMinor: 10000, discountMinor: 0, serviceMinor: 0, taxableMinor: 10000, taxMinor: 500, roundingMinor: 0, totalMinor: 10500 };
const lines = [{ orderItemId: ITEM, itemName: 'Paneer Tikka', variantName: null, quantity: 1, unitMinor: 10000, modifierMinor: 0, modifiers: [],
  grossMinor: 10000, itemDiscountMinor: 0, billDiscountMinor: 0, serviceMinor: 0, taxableMinor: 10000, taxMinor: 500, totalMinor: 10500,
  policy: { priceMode: 0, treatment: 0 }, taxComponents: [{ code: 'CGST', rateBps: 250, amountMinor: 250 }, { code: 'SGST', rateBps: 250, amountMinor: 250 }] }];
const preview = { orderId: ORDER, orderVersion: 3, currency: 'INR', previewFingerprint: FP, totals, lines };
const bill = { id: BILL, orderId: ORDER, orderVersion: 3, billNumber: 'TK/000000007', currency: 'INR', status: 'issued', totals, lines };
const ledger = (over: object = {}) => ({ billId: BILL, currency: 'INR', status: 'issued', version: 1, totalMinor: 10500, paidMinor: 0, remainingMinor: 10500, payments: [] as object[], ...over });

describe('Order Bill & Settle (POS takeaway)', () => {
  let fixture: ComponentFixture<OrderBillComponent>;
  let http: HttpTestingController;
  let printer: { open: jasmine.Spy; print: jasmine.Spy; close: jasmine.Spy };
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const action = (name: string) => (fixture.nativeElement as HTMLElement).querySelector(`[data-action="${name}"]`) as HTMLButtonElement | null;
  const settle = async () => { for (let i = 0; i < 3; i++) await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); };
  const isGet = (tail: string) => (r: { method: string; url: string }) => r.method === 'GET' && r.url.endsWith(tail);
  const isPost = (tail: string) => (r: { method: string; url: string }) => r.method === 'POST' && r.url.endsWith(tail);

  function open(inputs: Record<string, unknown> = {}) {
    printer = { open: jasmine.createSpy('open').and.returnValue({ window: {} }), print: jasmine.createSpy('print'), close: jasmine.createSpy('close') };
    TestBed.configureTestingModule({
      imports: [OrderBillComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: ReceiptPrinter, useValue: printer }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(OrderBillComponent);
    const all: Record<string, unknown> = { scope, orderId: ORDER, version: 3, canCheckout: true, canCollect: true, canComplete: true, kitchenReady: true,
      takeawaySession: 'sess-1', ...inputs };
    for (const [k, v] of Object.entries(all)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
  }
  beforeEach(() => localStorage.clear());
  afterEach(() => { localStorage.clear(); http.verify(); });

  it('goes from the itemised bill to Print bill, Settle and order completed', async () => {
    open();
    await settle();
    const lookup = http.expectOne(isGet(`/orders/${ORDER}/bill`));
    expect(lookup.request.params.get('optional')).toBe('true');
    lookup.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    http.expectOne(isPost('/billing/preview')).flush(preview);
    await settle();
    expect(text()).toContain('Paneer Tikka');
    expect(text()).toContain('CGST 2.5%');
    expect(text()).toContain('Running');
    action('print-bill')!.click();
    await settle();
    expect(printer.open).toHaveBeenCalledTimes(1);
    const issue = http.expectOne(isPost('/billing/bills'));
    expect(issue.request.body.previewFingerprint).toBe(FP);
    expect(JSON.parse(localStorage.getItem(`hos_bill_v1:u:t:o:${ORDER}`)!).operationId).toBe(issue.request.body.operationId);
    issue.flush(bill);
    await settle();
    http.expectOne(isGet(`/bills/${BILL}/payments`)).flush(ledger());
    await settle();
    http.expectOne(isGet(`/bills/${BILL}/receipt`)).flush(null, { status: 503, statusText: 'x' });
    await settle();
    expect(text()).toContain('tap Reprint');
    expect(text()).toContain('TK/000000007');
    expect(text()).toContain('To collect');

    const input = (fixture.nativeElement as HTMLElement).querySelector('[data-tender]') as HTMLInputElement;
    input.value = '200'; input.dispatchEvent(new Event('input')); fixture.detectChanges();
    expect(text()).toContain('₹95.00');
    fixture.componentInstance.cash.setPrintOnSettle(false);
    action('settle')!.click();
    await settle();
    const pay = http.expectOne(isPost(`/bills/${BILL}/payments`));
    expect(pay.request.body).toEqual(jasmine.objectContaining({ method: 'cash', amountMinor: 10500, cashTenderedMinor: 20000 }));
    pay.flush({});
    await settle();
    http.expectOne(isGet(`/bills/${BILL}/payments`)).flush(ledger({ status: 'paid', version: 2, paidMinor: 10500, remainingMinor: 0, payments: [{ operationId: pay.request.body.operationId }] }));
    await settle();
    const complete = http.expectOne(isPost(`/orders/${ORDER}/complete`));
    expect(complete.request.body).toEqual({ expectedVersion: 3 });
    const done = jasmine.createSpy('done');
    fixture.componentInstance.orderCompleted.subscribe(done);
    complete.flush({ orderId: ORDER, billId: BILL, orderVersion: 4, status: 'completed' });
    await settle();
    expect(done).toHaveBeenCalled();
    expect(fixture.componentInstance.stage()).toBe('done');
    expect(text()).toContain('Change ₹95.00');
    expect(localStorage.getItem(`hos_bill_v1:u:t:o:${ORDER}`)).toBeNull();
    http.expectNone(isPost('/live-tables/takeaways/sess-1/close'));
    expect(text()).toContain('token closes once all its orders are paid');
  });

  it('waits for the kitchen before preparing a bill', async () => {
    open({ kitchenReady: false });
    await settle();
    http.expectOne(isGet(`/orders/${ORDER}/bill`)).flush(null, { status: 404, statusText: 'Not Found' });
    await settle();
    http.expectNone(isPost('/billing/preview'));
    expect(text()).toContain('every kitchen ticket');
  });

  it('asks to check a saved issuance instead of issuing a second bill', async () => {
    localStorage.setItem(`hos_bill_v1:u:t:o:${ORDER}`, JSON.stringify({ operationId: '11111111-2222-4333-8444-555555555555',
      preview: { orderId: ORDER, expectedOrderVersion: 3, itemDiscounts: [], billDiscount: null }, previewFingerprint: FP }));
    open();
    await settle();
    expect(fixture.componentInstance.stage()).toBe('recover');
    http.expectNone(isGet(`/orders/${ORDER}/bill`));
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.ob-primary')!.click();
    await settle();
    const replay = http.expectOne(isPost('/billing/bills'));
    expect(replay.request.body.operationId).toBe('11111111-2222-4333-8444-555555555555');
    replay.flush(bill);
    await settle();
    http.expectOne(isGet(`/bills/${BILL}/payments`)).flush(ledger());
    await settle();
    expect(fixture.componentInstance.stage()).toBe('pay');
  });

  it('shows a completed order as paid with a reprint', async () => {
    open({ completed: true });
    await settle();
    http.expectOne(isGet(`/orders/${ORDER}/bill`)).flush({ ...bill, status: 'paid' });
    await settle();
    expect(fixture.componentInstance.stage()).toBe('done');
    action('reprint')!.click();
    await settle();
    http.expectOne(isGet(`/bills/${BILL}/receipt`)).flush({
      sellerLegalName: 'Spice Route Pvt Ltd', sellerAddress: 'MG Road, Jaipur', gstin: '08ABCDE1234F1Z5', paperWidth: 80, footer: '', showPayment: false,
      paidMinor: 10500, remainingMinor: 0, payments: [], bill: { ...bill, status: 'paid', issuedAt: '2026-12-24T10:00:00Z' }
    });
    await settle();
    expect(printer.print).toHaveBeenCalledTimes(1);
    // Reported to the activity log, and nothing on the screen depends on it.
    http.expectOne(isPost(`/bills/${BILL}/reprints`)).flush(null, { status: 503, statusText: 'x' });
    await settle();
    expect(text()).not.toContain('could not be printed');
  });

  it('records cash but leaves completion to someone with access', async () => {
    open({ canComplete: false });
    await settle();
    http.expectOne(isGet(`/orders/${ORDER}/bill`)).flush(bill);
    await settle();
    http.expectOne(isGet(`/bills/${BILL}/payments`)).flush(ledger());
    await settle();
    fixture.componentInstance.cash.setPrintOnSettle(false);
    fixture.componentInstance.cash.setTender(10500);
    fixture.detectChanges();
    action('settle')!.click();
    await settle();
    const pay = http.expectOne(isPost(`/bills/${BILL}/payments`));
    pay.flush({});
    await settle();
    http.expectOne(isGet(`/bills/${BILL}/payments`)).flush(ledger({ status: 'paid', version: 2, paidMinor: 10500, remainingMinor: 0, payments: [{ operationId: pay.request.body.operationId }] }));
    await settle();
    http.expectNone(isPost(`/orders/${ORDER}/complete`));
    expect(text()).toContain('order completion access');
  });
});
