import { provideHttpClient } from '@angular/common/http';
import { GuestOrdersService } from '../../core/tenant/guest-orders.service';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { RETURN_AFTER_SETTLE_MS, TableBillComponent } from './table-bill.component';
import { ReceiptPrinter } from './bill-settle';
import { BillRules, BillRulesService } from '../../core/tenant/bill-rules.service';

const scope = { tenantId: 't', outletId: 'o', userId: 'u' };
const url = (tail: string) => (r: { url: string }) => r.url.endsWith(tail);

describe('Table bill step', () => {
  let fixture: ComponentFixture<TableBillComponent>;
  let http: HttpTestingController;
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const button = (label: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button, a')).find(b => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const settle = async () => { await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); };

  let printer: { open: jasmine.Spy; print: jasmine.Spy; close: jasmine.Spy };
  let perms: string[];
  let rules: BillRules | null;
  const guestDesk = { enabled: signal(false), canDecide: signal(true), orders: signal<{ sessionId: string | null; tableId: string }[]>([]), refresh: jasmine.createSpy('refresh') };

  async function open(pending = 0, inputs: { tableId?: string; takeaway?: boolean } = {}) {
    printer = { open: jasmine.createSpy('open').and.returnValue({ window: {} }), print: jasmine.createSpy('print'), close: jasmine.createSpy('close') };
    perms ??= ['payments:collect', 'billing:settle', 'tables:manage'];
    TestBed.configureTestingModule({
      imports: [TableBillComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: GuestOrdersService, useValue: guestDesk },
        { provide: ReceiptPrinter, useValue: printer },
        { provide: BillRulesService, useValue: { get: () => rules ? Promise.resolve(rules) : Promise.reject(new Error('off')) } },
        { provide: PermissionService, useValue: { hasPermission: (p: string) => perms.includes(p), hasAllPermissions: (required: string[]) => required.every(p => perms.includes(p)), permissions: () => perms } }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TableBillComponent);
    fixture.componentRef.setInput('scope', scope);
    fixture.componentRef.setInput('session', 's1');
    fixture.componentRef.setInput('pendingItems', pending);
    if (inputs.tableId) fixture.componentRef.setInput('tableId', inputs.tableId);
    if (inputs.takeaway) fixture.componentRef.setInput('takeaway', true);
    fixture.detectChanges();
    await Promise.resolve();
    return fixture.componentInstance.ready;
  }
  afterEach(() => { fixture?.destroy(); http.verify(); perms = undefined as unknown as string[]; rules = null; localStorage.clear(); });
  const action = (name: string) => (fixture.nativeElement as HTMLElement).querySelector(`[data-action="${name}"]`) as HTMLButtonElement | null;

  const orderPage = (billingMode: string | null) => ({ orders: [], offset: 0, limit: 1, hasMore: false, billingMode });

  it('starts checking the table as soon as it is shown, and shows an error instead of waiting forever', async () => {
    const done = open();
    http.expectOne(url('/billing/sessions/s1/bill-request')).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    http.expectOne(url('/orders/session/s1')).flush(orderPage('session'));
    await done; await settle();
    expect(fixture.componentInstance.stage()).toBe('error');
    expect(text()).toContain('not switched on');
    expect(text()).not.toContain('Checking the table');
    expect(button('Try again')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('app-older-table-bill')).toBeNull();
  });

  for (const status of [403, 503]) {
    it(`still bills an older table when the table bill check answers ${status}`, async () => {
      const done = open();
      http.expectOne(url('/bill-request')).flush(null, { status, statusText: 'No' });
      await settle();
      http.expectOne(url('/orders/session/s1')).flush(orderPage(null));
      await done; await settle();
      expect(fixture.componentInstance.stage()).toBe('old');
      http.expectOne(url('/orders/session/s1')).flush(orderPage(null));
      await settle();
    });
  }

  it('bills a table opened the old way inside the same dialog', async () => {
    const done = open();
    http.expectOne(url('/billing/sessions/s1/bill-request')).flush(null, { status: 404, statusText: 'Not Found' });
    await done; await settle();
    expect(fixture.componentInstance.stage()).toBe('old');
    expect(fixture.nativeElement.querySelector('app-older-table-bill')).not.toBeNull();
    http.expectOne(url('/orders/session/s1')).flush(orderPage(null));
    await settle();
  });

  it('says why the bill cannot be made while the kitchen has not served everything', async () => {
    const done = open();
    http.expectOne(url('/bill-request')).flush({ status: 'waiting', revision: 'R', billId: null });
    await settle();
    http.expectOne(url('/estimate')).flush({ revision: 'R', confirmedPayableMinor: 10000, draftSubtotalMinor: 0 });
    await done; await settle();
    expect(text()).toContain('marked every KOT as served');
    expect(button('Check again')).toBeTruthy();
  });

  it('will not bill while items sit unsent in the cart', async () => {
    const done = open(2);
    http.expectOne(url('/bill-request')).flush({ status: 'none', revision: null, billId: null });
    await done; await settle();
    expect(text()).toContain('not sent yet');
    http.expectNone(url('/estimate'));
  });

  it('goes straight to the itemised bill, issues one bill and moves on to payment', async () => {
    const done = open();
    http.expectOne(url('/bill-request')).flush({ status: 'none', revision: null, billId: null });
    await settle();
    http.expectOne(url('/estimate')).flush({ revision: 'REV', confirmedPayableMinor: 108150, draftSubtotalMinor: 0 });
    await settle();
    expect(text()).toContain('Preparing the bill');
    expect(button('Review bill')).toBeUndefined();
    const request = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/bill-request'));
    expect(request.request.body.expectedRevision).toBe('REV');
    request.flush({ requestId: 'rq1', status: 'ready' });
    await settle();
    http.expectOne(url('/preview')).flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp',
      totals: { totalMinor: 108150, taxableMinor: 103000, taxMinor: 5150, roundingMinor: 0 },
      lines: [{ orderId: 'a', line: { orderItemId: 'i1', itemName: 'Dal Makhani', quantity: 1, totalMinor: 24000 } }] });
    await done; await settle();
    expect(text()).toContain('Dal Makhani');
    expect(text()).toContain('1 ×');
    expect(text()).toContain('can no longer be added or cancelled');
    action('print-bill')!.click();
    expect(printer.open).toHaveBeenCalled();
    await settle();
    const issue = http.expectOne(url('/issue'));
    expect(issue.request.body).toEqual(jasmine.objectContaining({ requestId: 'rq1', previewFingerprint: 'fp' }));
    issue.flush({ billId: 'b1', totals: { totalMinor: 108150, taxableMinor: 103000, taxMinor: 5150, roundingMinor: 0 }, lines: [], requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp' });
    await settle();
    expect(fixture.componentInstance.stage()).toBe('pay');
    expect(fixture.componentInstance.billId()).toBe('b1');
    http.match(r => r.url.includes('/bills/b1/')).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    await settle();
    http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    await settle();
    expect(printer.close).toHaveBeenCalled();
  });

  it('warns about guest orders from this table that staff have not accepted yet', async () => {
    guestDesk.enabled.set(true);
    guestDesk.orders.set([{ sessionId: 's1', tableId: 't9' }, { sessionId: null, tableId: 't1' }, { sessionId: 'other', tableId: 't1' }]);
    const done = open(0, { tableId: 't1' });
    http.expectOne(url('/bill-request')).flush({ status: 'none', revision: null, billId: null });
    await settle();
    http.expectOne(url('/estimate')).flush({ revision: 'REV', confirmedPayableMinor: 5000, draftSubtotalMinor: 0 });
    await settle();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/bill-request')).flush({ requestId: 'rq1', status: 'ready' });
    await settle();
    http.expectOne(url('/preview')).flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp',
      totals: { totalMinor: 5000, taxableMinor: 5000, taxMinor: 0, roundingMinor: 0 }, lines: [] });
    await done; await settle();
    expect(guestDesk.refresh).toHaveBeenCalled();
    expect(text()).toContain('2 guest orders from this table still wait');
    guestDesk.orders.set([]);
    await settle();
    expect(text()).not.toContain('guest order');
    guestDesk.enabled.set(false);
  });

  it('says why when the outlet needs a customer on the bill, and checks again after one is added', async () => {
    const done = open();
    http.expectOne(url('/bill-request')).flush({ status: 'none', revision: null, billId: null });
    await settle();
    http.expectOne(url('/estimate')).flush({ revision: 'REV', confirmedPayableMinor: 5000, draftSubtotalMinor: 0 });
    await settle();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/bill-request')).flush({ code: 'customer_required' }, { status: 409, statusText: 'Conflict' });
    await done; await settle();
    expect(fixture.componentInstance.stage()).toBe('blocked');
    expect(text()).toContain('needs a customer on every bill');
    http.expectNone(url('/preview'));
    button('Check again')!.click();
    await settle();
    expect(http.expectOne(r => r.method === 'GET' && r.url.endsWith('/bill-request'))).toBeTruthy();
    http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
  });

  it('offers to try again when the bill could not be prepared', async () => {
    const done = open();
    http.expectOne(url('/bill-request')).flush({ status: 'none', revision: null, billId: null });
    await settle();
    http.expectOne(url('/estimate')).flush({ revision: 'REV', confirmedPayableMinor: 5000, draftSubtotalMinor: 0 });
    await settle();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/bill-request')).flush({ requestId: 'rq1', status: 'ready' });
    await settle();
    http.expectOne(url('/preview')).flush(null, { status: 500, statusText: 'Server Error' });
    await done; await settle();
    expect(text()).toContain('Could not prepare the bill');
    button('Try again')!.click();
    await settle();
    expect(http.expectOne(r => r.method === 'POST' && r.url.endsWith('/bill-request')).request.body.expectedRevision).toBe('REV');
    http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
  });

  it('opens straight to payment when the bill was already issued', async () => {
    const done = open();
    http.expectOne(url('/bill-request')).flush({ status: 'issued', revision: 'R', billId: 'b9' });
    await settle();
    http.expectOne(r => r.url.endsWith('/billing/bills/b9/payments') && r.method === 'GET' && r.params.keys().length === 0 && true)
      .flush({ billId: 'b9', currency: 'INR', status: 'open', version: 1, totalMinor: 5000, paidMinor: 0, remainingMinor: 5000, payments: [] });
    await done; await settle();
    expect(fixture.componentInstance.stage()).toBe('pay');
    expect(text()).toContain('Bill correction');
    http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
  });

  it('opens void, comp and refund on an issued bill and asks for a reason', async () => {
    perms = ['payments:collect', 'billing:settle', 'billing:checkout', 'orders:cancel'];
    const done = open();
    http.expectOne(url('/bill-request')).flush({ status: 'issued', revision: 'R', billId: 'b9' });
    await settle();
    http.expectOne(r => r.url.endsWith('/billing/bills/b9/payments') && r.method === 'GET')
      .flush({ billId: 'b9', currency: 'INR', status: 'issued', version: 1, totalMinor: 5000, paidMinor: 0, remainingMinor: 5000, payments: [] });
    await done; await settle();
    http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    await settle();
    const summary = (fixture.nativeElement as HTMLElement).querySelector('details.tb-more summary') as HTMLElement;
    expect(summary?.textContent).toContain('Bill correction');
    (summary.parentElement as HTMLDetailsElement).open = true;
    summary.parentElement!.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    await settle();
    http.expectOne(r => r.url.endsWith('/bills/b9/corrections') && r.method === 'GET').flush([]);
    http.expectOne(r => r.url.endsWith('/bills/b9/payments') && r.method === 'GET')
      .flush({ billId: 'b9', payments: [] });
    await settle();
    expect(text()).toContain('Void, comp or refund');
    button('Review correction')!.click();
    await settle();
    button('Confirm correction request')!.click();
    await settle();
    expect(text()).toContain('enter an amount and a reason');
    http.expectNone(r => r.method === 'POST' && r.url.endsWith('/corrections'));
  });

  describe('Bill & Settle cash panel', () => {
    const ledger = (over: object = {}) => ({ billId: 'b9', currency: 'INR', status: 'issued', version: 1, totalMinor: 124000, paidMinor: 0, remainingMinor: 124000, payments: [] as object[], ...over });
    const isPost = (tail: string) => (r: { method: string; url: string }) => r.method === 'POST' && r.url.endsWith(tail);
    const isGet = (tail: string) => (r: { method: string; url: string }) => r.method === 'GET' && r.url.endsWith(tail);
    const type = async (value: string) => {
      const input = (fixture.nativeElement as HTMLElement).querySelector('[data-tender]') as HTMLInputElement;
      input.value = value; input.dispatchEvent(new Event('input')); await settle();
    };

    async function openIssued(tableId?: string, prefs: object = { cash: true, upi: true, debitCard: true, creditCard: true }) {
      const done = open(0, { tableId });
      http.expectOne(isGet('/bill-request')).flush({ status: 'issued', revision: 'R', billId: 'b9' });
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger());
      await done; await settle();
      http.expectOne(isGet('/bills/b9/receipt')).flush(null, { status: 503, statusText: 'x' });
      http.expectOne(isGet('/payment-preferences/collection')).flush(prefs);
      await settle();
    }

    it('shows the amount to collect, quick note amounts, and the change to return', async () => {
      await openIssued();
      expect(text()).toContain('To collect');
      const notes = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('[data-note]')).map(b => b.textContent?.replace(/\s+/g, ' ').trim());
      expect(notes[0]).toContain('Exact');
      expect(notes.slice(1).join(' ')).toContain('1,250');
      expect(notes.slice(1).join(' ')).toContain('1,300');
      await type('1300');
      expect(text()).toContain('Change to return');
      expect(text()).toContain('₹60.00');
      expect(action('settle')!.disabled).toBeFalse();
      expect(action('settle')!.textContent).toContain('Settle ₹1,240.00');
    });

    it('will not settle when the cash handed over is short', async () => {
      await openIssued();
      await type('1000');
      expect(text()).toContain('Short by');
      expect(action('settle')!.disabled).toBeTrue();
    });

    it('records the cash and closes the bill in one server call, then prints and frees the table', async () => {
      await openIssued('t1');
      await type('1300');
      action('settle')!.click();
      await settle();
      expect(printer.open).toHaveBeenCalled();
      const pay = http.expectOne(isPost('/sessions/s1/settle-cash'));
      expect(pay.request.body).toEqual(jasmine.objectContaining({ billId: 'b9', expectedBillVersion: 1, amountMinor: 124000, cashTenderedMinor: 130000 }));
      const op = pay.request.body.paymentOperationId, settleOp = pay.request.body.settleOperationId;
      expect(settleOp).toMatch(/^[0-9a-f-]{36}$/); expect(settleOp).not.toBe(op);
      const saved = JSON.parse(localStorage.getItem('hos_payment_v1:u:t:o:b9')!);
      expect([saved.operationId, saved.settleOperationId]).toEqual([op, settleOp]);
      pay.flush({});
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ status: 'paid', version: 2, paidMinor: 124000, remainingMinor: 0, payments: [{ operationId: op }] }));
      await settle();
      http.expectNone(isPost('/sessions/s1/settle'));
      expect(fixture.componentInstance.stage()).toBe('paid');
      expect(localStorage.getItem('hos_payment_v1:u:t:o:b9')).toBeNull();
      expect(text()).toContain('Change ₹60.00');
      http.expectOne(isGet('/bills/b9/receipt')).flush(null, { status: 503, statusText: 'x' });
      await settle();
      expect(printer.close).toHaveBeenCalled();
      expect(text()).toContain('tap Reprint');
      http.expectOne(isGet('/live-tables/t1')).flush({ tableId: 't1', status: 'occupied', sessionId: 's1', version: 7 });
      await settle();
      const free = http.expectOne(isPost('/live-tables/t1/close'));
      expect(free.request.body).toEqual({ version: 7 });
      free.flush(null);
      await settle();
      expect(text()).toContain('Table freed');
    });

    it('falls back to recording cash and settling in two calls on an API without the one-step call', async () => {
      await openIssued();
      fixture.componentInstance.setPrintOnSettle(false);
      await type('1240');
      action('settle')!.click();
      await settle();
      http.expectOne(isPost('/sessions/s1/settle-cash')).flush(null, { status: 404, statusText: 'Not Found' });
      await settle();
      const pay = http.expectOne(isPost('/bills/b9/payments'));
      expect(pay.request.body.settleOperationId).toBeUndefined();
      const op = pay.request.body.operationId;
      pay.flush({});
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ status: 'paid', version: 2, paidMinor: 124000, remainingMinor: 0, payments: [{ operationId: op }] }));
      await settle();
      const close = http.expectOne(isPost('/sessions/s1/settle'));
      expect(close.request.body).toEqual(jasmine.objectContaining({ billId: 'b9', expectedBillVersion: 2 }));
      close.flush({});
      await settle();
      expect(fixture.componentInstance.stage()).toBe('paid');
    });

    it('keeps the same payment and settle ids when the server does not answer, and finishes them on the next tap', async () => {
      await openIssued();
      fixture.componentInstance.setPrintOnSettle(false);
      await type('1240');
      action('settle')!.click();
      await settle();
      const first = http.expectOne(isPost('/sessions/s1/settle-cash'));
      const { paymentOperationId: op, settleOperationId: settleOp } = first.request.body;
      first.error(new ProgressEvent('error'));
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger());
      await settle();
      expect(text()).toContain('it will not be recorded twice');
      expect(fixture.componentInstance.recovery()?.operationId).toBe(op);
      action('settle')!.click();
      await settle();
      const again = http.expectOne(isPost('/sessions/s1/settle-cash')).request.body;
      expect([again.paymentOperationId, again.settleOperationId]).toEqual([op, settleOp]);
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
      await settle();
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    });

    it('forgets a payment the server refused and asks to check the amount', async () => {
      await openIssued();
      fixture.componentInstance.setPrintOnSettle(false);
      await type('1240');
      action('settle')!.click();
      await settle();
      http.expectOne(isPost('/sessions/s1/settle-cash')).flush({ code: 'settlement_not_verified' }, { status: 409, statusText: 'Conflict' });
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger());
      await settle();
      expect(text()).toContain('did not record this payment');
      expect(localStorage.getItem('hos_payment_v1:u:t:o:b9')).toBeNull();
      expect(fixture.componentInstance.recovery()).toBeNull();
    });

    it('finishes a cash payment started the old way with the old two calls', async () => {
      localStorage.setItem('hos_payment_v1:u:t:o:b9', JSON.stringify({ operationId: '11111111-2222-4333-8444-555555555555', expectedVersion: 1, method: 'cash', amountMinor: 124000, cashTenderedMinor: 150000 }));
      await openIssued();
      fixture.componentInstance.setPrintOnSettle(false);
      action('settle')!.click();
      await settle();
      expect(http.expectOne(isPost('/bills/b9/payments')).request.body.operationId).toBe('11111111-2222-4333-8444-555555555555');
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
      await settle();
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    });

    it('on reopening, offers to finish a cash payment this device started', async () => {
      localStorage.setItem('hos_payment_v1:u:t:o:b9', JSON.stringify({ operationId: '11111111-2222-4333-8444-555555555555', expectedVersion: 1, method: 'cash', amountMinor: 124000, cashTenderedMinor: 150000 }));
      await openIssued();
      expect(text()).toContain('may not have reached the server');
      expect(text()).toContain('₹260.00');
    });

    it('records cash but leaves closing to a manager when the role cannot settle', async () => {
      perms = ['payments:collect'];
      await openIssued();
      fixture.componentInstance.setPrintOnSettle(false);
      await type('1240');
      action('settle')!.click();
      await settle();
      const pay = http.expectOne(isPost('/bills/b9/payments'));
      const op = pay.request.body.operationId;
      pay.flush({});
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ status: 'paid', version: 2, paidMinor: 124000, remainingMinor: 0, payments: [{ operationId: op }] }));
      await settle();
      http.expectNone(isPost('/sessions/s1/settle'));
      expect(text()).toContain('Someone with settle rights');
    });

    it('settles from the keyboard with F8 and picks a quick amount with Alt+1', async () => {
      await openIssued();
      fixture.componentInstance.setPrintOnSettle(false);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', altKey: true }));
      await settle();
      expect(fixture.componentInstance.changeMinor()).toBe(0);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8' }));
      await settle();
      expect(http.expectOne(isPost('/sessions/s1/settle-cash')).request.body.cashTenderedMinor).toBe(124000);
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
      await settle();
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    });
  });

  describe('tips and dues', () => {
    const ledger = (over: object = {}) => ({ billId: 'b9', currency: 'INR', status: 'issued', version: 1, totalMinor: 124000, paidMinor: 0, remainingMinor: 124000, payments: [] as object[], ...over });
    const isPost = (tail: string) => (r: { method: string; url: string }) => r.method === 'POST' && r.url.endsWith(tail);
    const isGet = (tail: string) => (r: { method: string; url: string }) => r.method === 'GET' && r.url.endsWith(tail);
    const el = <T extends HTMLElement>(sel: string) => (fixture.nativeElement as HTMLElement).querySelector(sel) as T | null;
    const typeIn = async (sel: string, value: string) => { const i = el<HTMLInputElement>(sel)!; i.value = value; i.dispatchEvent(new Event('input')); await settle(); };
    const withDues = (duesEnabled: boolean | null) => ({ roundToRupee: true, cashierDiscountLimitBps: 0, cashierDiscountCapMinor: null, configured: true, duesEnabled });
    async function openIssued() {
      const done = open();
      http.expectOne(isGet('/bill-request')).flush({ status: 'issued', revision: 'R', billId: 'b9' });
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger());
      await done; await settle();
      http.expectOne(isGet('/bills/b9/receipt')).flush(null, { status: 503, statusText: 'x' });
      http.expectOne(isGet('/payment-preferences/collection')).flush({ cash: true, upi: true, debitCard: true, creditCard: true });
      await settle(); await settle();
      fixture.componentInstance.setPrintOnSettle(false);
    }

    it('reads a concurrent partial payment without clearing typed cash or posting anything', async () => {
      await openIssued();
      await typeIn('[data-tender]', '500');
      fixture.componentRef.setInput('liveRevision', 1);
      fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve, 190));
      http.expectOne(isGet('/bill-request')).flush({ status: 'issued', billId: 'b9' });
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({
        status: 'partially_paid', version: 2, paidMinor: 44000, remainingMinor: 80000
      }));
      await settle();
      expect(fixture.componentInstance.dueMinor()).toBe(80000);
      expect(el<HTMLInputElement>('[data-tender]')?.value).toBe('500');
    });

    it('keeps one split bill open while live updates from other tables arrive', async () => {
      const splits = [{ billId: 'b1', billNumber: 'A-1', index: 1, totalMinor: 62000, status: 'issued', settled: false }, { billId: 'b2', billNumber: 'A-2', index: 2, totalMinor: 62000, status: 'issued', settled: false }];
      const done = open();
      http.expectOne(isGet('/bill-request')).flush({ status: 'issued', revision: 'R', billId: 'b1', splitBills: splits });
      await done; await settle();
      expect(fixture.componentInstance.stage()).toBe('split');
      const opening = fixture.componentInstance.openSplitBill('b2'); await settle();
      const half = ledger({ billId: 'b2', totalMinor: 62000, remainingMinor: 62000 });
      http.expectOne(isGet('/bills/b2/payments')).flush(half);
      await opening; await settle();
      expect(fixture.componentInstance.stage()).toBe('pay');
      fixture.componentRef.setInput('liveRevision', 1);
      fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve, 190));
      http.expectOne(isGet('/bill-request')).flush({ status: 'issued', billId: 'b1', splitBills: splits });
      await settle();
      http.expectOne(isGet('/bills/b2/payments')).flush(half);
      await settle();
      expect(fixture.componentInstance.stage()).toBe('pay');
      expect(fixture.componentInstance.billId()).toBe('b2');
      http.match(() => true).forEach(r => r.flush(null, { status: 503, statusText: 'x' }));
    });

    it('keeps the change as a tip and sends it with the one-step settle', async () => {
      await openIssued();
      expect(el('[data-tip]')).toBeNull();
      await typeIn('[data-tender]', '1300');
      expect(el('[data-tip]')).not.toBeNull();
      action('keep-change')!.click(); await settle();
      expect(text()).toContain('Change to return');
      expect(text()).toContain('₹0.00');
      await typeIn('[data-tip]', '40');
      expect(text()).toContain('₹20.00');
      action('settle')!.click(); await settle();
      const pay = http.expectOne(isPost('/sessions/s1/settle-cash'));
      expect(pay.request.body).toEqual(jasmine.objectContaining({ amountMinor: 124000, cashTenderedMinor: 130000, tipMinor: 4000, dueMinor: 0, dueOperationId: null }));
      expect(JSON.parse(localStorage.getItem('hos_payment_v1:u:t:o:b9')!).tipMinor).toBe(4000);
      pay.flush({}); await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ status: 'paid', version: 2, paidMinor: 124000, remainingMinor: 0, payments: [{ operationId: pay.request.body.paymentOperationId }] }));
      await settle();
      expect(text()).toContain('Tip ₹40.00');
      expect(text()).toContain('Change ₹20.00');
    });

    it('will not settle when the cash does not cover the bill and the tip', async () => {
      await openIssued();
      await typeIn('[data-tender]', '1250');
      await typeIn('[data-tip]', '20');
      expect(text()).toContain('Short by');
      expect(action('settle')!.disabled).toBeTrue();
    });

    it('leaves what the cash does not cover due against the customer', async () => {
      rules = withDues(true);
      await openIssued();
      el<HTMLButtonElement>('[data-method="due"]')!.click(); await settle();
      await typeIn('[data-tender]', '1000');
      expect(text()).toContain('Due Amount from the customer');
      expect(text()).toContain('₹240.00');
      expect(action('settle')!.textContent).toContain('₹240.00 Due Amount');
      action('settle')!.click(); await settle();
      const pay = http.expectOne(isPost('/sessions/s1/settle-cash'));
      const body = pay.request.body;
      expect(body).toEqual(jasmine.objectContaining({ amountMinor: 100000, cashTenderedMinor: 100000, dueMinor: 24000, tipMinor: 0 }));
      expect(body.dueOperationId).toMatch(/^[0-9a-f-]{36}$/);
      expect(new Set([body.paymentOperationId, body.settleOperationId, body.dueOperationId]).size).toBe(3);
      pay.flush({}); await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ status: 'paid', version: 3, paidMinor: 124000, remainingMinor: 0, payments: [{ operationId: body.paymentOperationId }, { operationId: body.dueOperationId }] }));
      await settle();
      expect(fixture.componentInstance.stage()).toBe('paid');
      expect(text()).toContain('Due Amount ₹240.00 from the customer');
    });

    it('puts the whole bill on due, and says so when the table has no customer', async () => {
      rules = withDues(true);
      await openIssued();
      el<HTMLButtonElement>('[data-method="due"]')!.click(); await settle();
      expect(action('settle')!.textContent).toContain('₹1,240.00 Due Amount');
      action('settle')!.click(); await settle();
      const pay = http.expectOne(isPost('/sessions/s1/settle-cash'));
      expect(pay.request.body).toEqual(jasmine.objectContaining({ amountMinor: 0, cashTenderedMinor: 0, dueMinor: 124000, dueOperationId: null }));
      pay.flush({ code: 'customer_required_for_due' }, { status: 409, statusText: 'Conflict' }); await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger()); await settle();
      expect(text()).toContain('Due Amount needs a customer on this table');
      expect(localStorage.getItem('hos_payment_v1:u:t:o:b9')).toBeNull();
    });

    it('offers Due only when the owner allows dues and the role can settle', async () => {
      rules = withDues(false);
      await openIssued();
      expect(el('[data-method="due"]')).toBeNull();
    });

    it('offers no Due to a role that cannot settle', async () => {
      rules = withDues(true);
      perms = ['payments:collect'];
      await openIssued();
      expect(el('[data-method="due"]')).toBeNull();
      expect(el('[data-tip]')).toBeNull();
    });
  });

  describe('direct UPI and card buttons', () => {
    const ledger = (over: object = {}) => ({ billId: 'b9', currency: 'INR', status: 'issued', version: 1, totalMinor: 124000, paidMinor: 0, remainingMinor: 124000, payments: [] as object[], ...over });
    const isPost = (tail: string) => (r: { method: string; url: string }) => r.method === 'POST' && r.url.endsWith(tail);
    const isGet = (tail: string) => (r: { method: string; url: string }) => r.method === 'GET' && r.url.endsWith(tail);
    const el = <T extends HTMLElement>(sel: string) => (fixture.nativeElement as HTMLElement).querySelector(sel) as T | null;
    const typeIn = async (sel: string, value: string) => { const i = el<HTMLInputElement>(sel)!; i.value = value; i.dispatchEvent(new Event('input')); await settle(); };
    async function openIssued(prefs: object = { cash: true, upi: true, debitCard: true, creditCard: true }, tableId?: string) {
      const done = open(0, { tableId });
      http.expectOne(isGet('/bill-request')).flush({ status: 'issued', revision: 'R', billId: 'b9' });
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger());
      await done; await settle();
      http.expectOne(isGet('/bills/b9/receipt')).flush(null, { status: 503, statusText: 'x' });
      http.expectOne(isGet('/payment-preferences/collection')).flush(prefs);
      await settle(); await settle();
      fixture.componentInstance.setPrintOnSettle(false);
    }

    it('resumes a dismissed Cashfree checkout and closes the table only after the ledger confirms payment', async () => {
      const prefs = { available: true, testMode: true, cash: true, upi: false, debitCard: false, creditCard: false,
        policy: { online: true, gateway: 'cashfree' } };
      const attempts = '/bills/b9/payment-attempts';
      const order = { id: 'attempt', provider: 'cashfree', paymentSessionId: 'test_session', orderId: 'bd_test', amountMinor: 124000 };
      const browser = window as Window & { Cashfree?: unknown };
      const original = browser.Cashfree;
      const checkout = jasmine.createSpy('checkout').and.returnValues(
        Promise.resolve({ error: { message: 'closed' } }), Promise.resolve({ paymentDetails: {} }));
      const sdk = jasmine.createSpy('Cashfree').and.returnValue({ checkout });
      browser.Cashfree = sdk;
      async function loadPanel(pending: object[]) {
        http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ reservedMinor: pending.length ? 124000 : 0 }));
        await settle();
        http.expectOne(isGet('/payment-preferences/collection')).flush(prefs);
        await settle();
        http.expectOne(isGet(attempts)).flush(pending);
        await settle();
      }
      try {
        await openIssued(prefs, 't1');
        action('other-pay')!.click();
        await settle();
        await loadPanel([]);
        await typeIn('app-verified-payment input[type="tel"]', '9999999999');
        button('Online payment')!.click();
        await settle();
        const create = http.expectOne(isPost(attempts));
        const operationId = create.request.body.operationId;
        expect(create.request.body).toEqual(jasmine.objectContaining({
          method: 'gateway', amountMinor: 124000, expectedGateway: 'cashfree', customerPhone: '9999999999'
        }));
        create.flush(order);
        await settle();
        expect(sdk).toHaveBeenCalledOnceWith({ mode: 'sandbox' });
        expect(checkout).toHaveBeenCalledOnceWith({ paymentSessionId: order.paymentSessionId, redirectTarget: '_modal' });
        http.expectOne(isPost(attempts + '/attempt/checkout-result')).flush(null, { status: 202, statusText: 'Accepted' });
        await settle();
        await loadPanel([{ ...order, method: 'gateway', providerOrder: order.orderId, operationId, version: 1 }]);
        expect(button('Online payment')).toBeUndefined();
        expect(action('split-bill')).toBeNull();
        expect(fixture.componentInstance.canSettleNow()).toBeFalse();
        button('Resume Checkout')!.click();
        await settle();
        const resume = http.expectOne(isPost(attempts));
        expect(resume.request.body.operationId).toBe(operationId);
        resume.flush(order);
        await settle();
        expect(checkout).toHaveBeenCalledTimes(2);
        const verify = http.expectOne(isPost(attempts + '/attempt/checkout-result'));
        expect(verify.request.body).toEqual({ orderId: order.orderId });
        verify.flush({});
        await settle();
        http.expectNone(isPost('/sessions/s1/settle'));
        http.expectOne(isGet('/bills/b9/payments')).flush(ledger({
          status: 'paid', version: 2, paidMinor: 124000, remainingMinor: 0, reservedMinor: 0,
          payments: [{ id: crypto.randomUUID(), billId: 'b9', operationId, recordedBy: crypto.randomUUID(),
            recordedAt: new Date().toISOString(), method: 9, amountMinor: 124000, remainingMinor: 0,
            changeMinor: 0, cashTenderedMinor: null, resultingBillVersion: 2 }]
        }));
        await settle();
        action('settle')!.click();
        await settle();
        const settlement = http.expectOne(isPost('/sessions/s1/settle'));
        expect(settlement.request.body).toEqual(jasmine.objectContaining({ billId: 'b9', expectedBillVersion: 2 }));
        http.expectNone(isPost('/live-tables/t1/close'));
        settlement.flush({});
        await settle();
        expect(fixture.componentInstance.stage()).toBe('paid');
        http.expectOne(isGet('/live-tables/t1')).flush({ tableId: 't1', status: 'occupied', sessionId: 's1', version: 7 });
        await settle();
        const close = http.expectOne(isPost('/live-tables/t1/close'));
        expect(close.request.body).toEqual({ version: 7 });
        close.flush(null);
        await settle();
        expect(text()).toContain('Table freed');
      } finally {
        if (original === undefined) delete browser.Cashfree;
        else browser.Cashfree = original;
      }
    });

    it('routes verified payments through the ledger and prevents splitting while a payment is reserved', async () => {
      const prefs = { available: true, cash: true, upi: true, debitCard: true, creditCard: true };
      await openIssued(prefs);
      expect(el('[data-method="upi"]')).toBeNull();
      expect(el('[data-method="card"]')).toBeNull();
      expect(el('[data-method="cash"]')).toBeTruthy();
      action('other-pay')!.click();
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ reservedMinor: 5000 }));
      await settle();
      http.expectOne(isGet('/payment-preferences/collection')).flush(prefs);
      await settle();
      http.expectOne(isGet('/bills/b9/payment-attempts')).flush([]);
      await settle();
      expect(el('app-verified-payment')).toBeTruthy();
      expect(action('split-bill')).toBeNull();
      expect(action('cash-pay')).toBeNull();
      expect(fixture.componentInstance.canSettleNow()).toBeFalse();
    });

    it('shows Cash, Card, UPI and Due as buttons and hides the old other-method link', async () => {
      rules = { roundToRupee: true, cashierDiscountLimitBps: 0, cashierDiscountCapMinor: null, configured: true, duesEnabled: true };
      await openIssued();
      expect(el('[data-method="cash"]')).toBeTruthy();
      expect(el('[data-method="card"]')).toBeTruthy();
      expect(el('[data-method="upi"]')).toBeTruthy();
      expect(el('[data-method="due"]')).toBeTruthy();
      expect(text()).not.toContain('Other payment method');
    });

    it('hides methods the outlet turned off', async () => {
      await openIssued({ cash: true, upi: false, debitCard: false, creditCard: false });
      expect(el('[data-method="cash"]')).toBeTruthy();
      expect(el('[data-method="upi"]')).toBeNull();
      expect(el('[data-method="card"]')).toBeNull();
    });

    it('records a full UPI payment in one tap after choosing UPI, then closes the bill', async () => {
      await openIssued();
      el<HTMLButtonElement>('[data-method="upi"]')!.click(); await settle();
      expect(text()).toContain('confirmed outside this app');
      expect(el<HTMLInputElement>('[data-amount]')!.value).toBe('1240');
      expect(el('[data-reference]')).toBeTruthy();
      action('record-payment')!.click(); await settle();
      const pay = http.expectOne(isPost('/bills/b9/payments'));
      expect(pay.request.body).toEqual(jasmine.objectContaining({ method: 'upi', amountMinor: 124000, cashTenderedMinor: null, expectedVersion: 1 }));
      const op = pay.request.body.operationId;
      expect(JSON.parse(localStorage.getItem('hos_payment_v1:u:t:o:b9')!).operationId).toBe(op);
      pay.flush({}); await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ status: 'paid', version: 2, paidMinor: 124000, remainingMinor: 0, payments: [{ operationId: op }] }));
      await settle();
      http.expectOne(isPost('/sessions/s1/settle')).flush({});
      await settle();
      expect(fixture.componentInstance.stage()).toBe('paid');
      expect(localStorage.getItem('hos_payment_v1:u:t:o:b9')).toBeNull();
    });

    it('leaves the remaining balance after a part UPI payment, then takes the rest in cash', async () => {
      await openIssued();
      el<HTMLButtonElement>('[data-method="upi"]')!.click(); await settle();
      await typeIn('[data-amount]', '400');
      expect(text()).toContain('Balance after this payment');
      action('record-payment')!.click(); await settle();
      const pay = http.expectOne(isPost('/bills/b9/payments'));
      expect(pay.request.body.amountMinor).toBe(40000);
      pay.flush({}); await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ status: 'partially_paid', version: 2, paidMinor: 40000, remainingMinor: 84000, payments: [{ operationId: pay.request.body.operationId }] }));
      await settle();
      expect(fixture.componentInstance.stage()).toBe('pay');
      expect(fixture.componentInstance.dueMinor()).toBe(84000);
      el<HTMLButtonElement>('[data-method="cash"]')!.click(); await settle();
      await typeIn('[data-tender]', '840');
      action('settle')!.click(); await settle();
      const cash = http.expectOne(isPost('/sessions/s1/settle-cash'));
      expect(cash.request.body).toEqual(jasmine.objectContaining({ amountMinor: 84000, cashTenderedMinor: 84000, expectedBillVersion: 2 }));
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
      await settle();
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    });

    it('retries a lost UPI response with the same operation id', async () => {
      await openIssued();
      el<HTMLButtonElement>('[data-method="upi"]')!.click(); await settle();
      action('record-payment')!.click(); await settle();
      const first = http.expectOne(isPost('/bills/b9/payments'));
      const op = first.request.body.operationId;
      first.error(new ProgressEvent('error')); await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger()); await settle();
      expect(text()).toContain('it will not be recorded twice');
      action('record-payment')!.click(); await settle();
      expect(http.expectOne(isPost('/bills/b9/payments')).request.body.operationId).toBe(op);
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
      await settle();
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    });

    it('asks for debit or credit when both card types are enabled, then records the card payment', async () => {
      await openIssued();
      el<HTMLButtonElement>('[data-method="card"]')!.click(); await settle();
      expect(el('[data-card="debit_card"]')).toBeTruthy();
      expect(el('[data-card="credit_card"]')).toBeTruthy();
      expect(action('record-payment')!.disabled).toBeTrue();
      el<HTMLButtonElement>('[data-card="credit_card"]')!.click(); await settle();
      action('record-payment')!.click(); await settle();
      expect(http.expectOne(isPost('/bills/b9/payments')).request.body.method).toBe('credit_card');
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
      await settle();
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    });

    it('pays one bill with cash, UPI and card and shows the remaining balance after each payment', async () => {
      await openIssued();
      const cashAmount = el<HTMLInputElement>('[data-cash-amount]')!;
      cashAmount.value = '400'; cashAmount.dispatchEvent(new Event('input')); await settle();
      await typeIn('[data-tender]', '400');
      expect(text()).toContain('Balance after this payment');
      expect(action('settle')!.textContent).toContain('Record payment');
      action('settle')!.click(); await settle();
      const cash = http.expectOne(isPost('/bills/b9/payments'));
      expect(cash.request.body).toEqual(jasmine.objectContaining({ method: 'cash', amountMinor: 40000, cashTenderedMinor: 40000 }));
      cash.flush({}); await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({
        status: 'partially_paid', version: 2, paidMinor: 40000, remainingMinor: 84000,
        payments: [{ operationId: cash.request.body.operationId, method: 0, amountMinor: 40000, remainingMinor: 84000 }],
      }));
      await settle();
      expect(text()).toContain('Partially paid');
      expect(text()).toContain('Recorded payments');
      expect(text()).toContain('To collect');
      expect(fixture.componentInstance.dueMinor()).toBe(84000);
      el<HTMLButtonElement>('[data-method="upi"]')!.click(); await settle();
      await typeIn('[data-amount]', '400');
      action('record-payment')!.click(); await settle();
      const upi = http.expectOne(isPost('/bills/b9/payments'));
      expect(upi.request.body).toEqual(jasmine.objectContaining({ method: 'upi', amountMinor: 40000 }));
      upi.flush({}); await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({
        status: 'partially_paid', version: 3, paidMinor: 80000, remainingMinor: 44000,
        payments: [
          { operationId: cash.request.body.operationId, method: 0, amountMinor: 40000, remainingMinor: 84000 },
          { operationId: upi.request.body.operationId, method: 1, amountMinor: 40000, remainingMinor: 44000 },
        ],
      }));
      await settle();
      expect(fixture.componentInstance.dueMinor()).toBe(44000);
      el<HTMLButtonElement>('[data-method="card"]')!.click(); await settle();
      el<HTMLButtonElement>('[data-card="debit_card"]')!.click(); await settle();
      expect(el<HTMLInputElement>('[data-amount]')!.value).toBe('440');
      action('record-payment')!.click(); await settle();
      const card = http.expectOne(isPost('/bills/b9/payments'));
      expect(card.request.body).toEqual(jasmine.objectContaining({ method: 'debit_card', amountMinor: 44000 }));
      card.flush({}); await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({
        status: 'paid', version: 4, paidMinor: 124000, remainingMinor: 0,
        payments: [
          { operationId: cash.request.body.operationId, method: 0, amountMinor: 40000, remainingMinor: 84000 },
          { operationId: upi.request.body.operationId, method: 1, amountMinor: 40000, remainingMinor: 44000 },
          { operationId: card.request.body.operationId, method: 2, amountMinor: 44000, remainingMinor: 0 },
        ],
      }));
      await settle();
      http.expectOne(isPost('/sessions/s1/settle')).flush({});
      await settle();
      expect(fixture.componentInstance.stage()).toBe('paid');
    });

    it('splits the remaining balance into equal shares that add up to the total, including paise', async () => {
      await openIssued();
      const split = el<HTMLSelectElement>('[data-split]')!;
      split.value = '3'; split.dispatchEvent(new Event('change')); await settle();
      expect(text()).toContain('Share 1');
      expect(text()).toContain('Share 2');
      expect(text()).toContain('Share 3');
      expect(fixture.componentInstance.shares()).toEqual([41334, 41333, 41333]);
      expect(fixture.componentInstance.shares().reduce((a, b) => a + b, 0)).toBe(124000);
      expect(el<HTMLInputElement>('[data-cash-amount]')!.value).toBe('413.34');
      await typeIn('[data-tender]', '413.34');
      action('settle')!.click(); await settle();
      const first = http.expectOne(isPost('/bills/b9/payments'));
      expect(first.request.body.amountMinor).toBe(41334);
      first.flush({}); await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({
        status: 'partially_paid', version: 2, paidMinor: 41334, remainingMinor: 82666,
        payments: [{ operationId: first.request.body.operationId, method: 0, amountMinor: 41334, remainingMinor: 82666 }],
      }));
      await settle();
      expect(fixture.componentInstance.splitCount()).toBe(2);
      expect(fixture.componentInstance.shares()).toEqual([41333, 41333]);
      expect(el<HTMLInputElement>('[data-cash-amount]')!.value).toBe('413.33');
    });

    it('records UPI from the keyboard with Enter on the amount', async () => {
      await openIssued();
      el<HTMLButtonElement>('[data-method="upi"]')!.focus();
      el<HTMLButtonElement>('[data-method="upi"]')!.click(); await settle();
      const amount = el<HTMLInputElement>('[data-amount]')!;
      amount.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); await settle();
      expect(http.expectOne(isPost('/bills/b9/payments')).request.body.method).toBe('upi');
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
      await settle();
      http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    });
  });

  describe('discount', () => {
    const totals = (total: number, discount = 0) => ({ totalMinor: total, taxableMinor: total, taxMinor: 0, roundingMinor: 0, subtotalMinor: 100000, discountMinor: discount });
    const lines = [{ orderId: 'a', line: { orderItemId: 'i1', itemName: 'Dal Makhani', quantity: 1, totalMinor: 100000 } }];
    async function toReview(first: Record<string, unknown> = {}) {
      const done = open();
      http.expectOne(url('/bill-request')).flush({ status: 'none', revision: null, billId: null });
      await settle();
      http.expectOne(url('/estimate')).flush({ revision: 'REV', confirmedPayableMinor: 100000, draftSubtotalMinor: 0 });
      await settle();
      http.expectOne(r => r.method === 'POST' && r.url.endsWith('/bill-request')).flush({ requestId: 'rq1', status: 'ready' });
      await settle();
      http.expectOne(url('/preview')).flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp', totals: totals(100000), lines, ...first });
      await done; await settle(); await settle();
    }
    const el = <T extends HTMLElement>(sel: string) => (fixture.nativeElement as HTMLElement).querySelector(sel) as T | null;
    function type(sel: string, value: string) { const i = el<HTMLInputElement>(sel)!; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); }

    const vip = { customerTagId: 'tag1', customerTagName: 'VIP', totals: totals(90000, 10000) };
    async function finishIssue() {
      await settle();
      http.expectOne(url('/bills/b1/payments')).flush({ billId: 'b1', version: 0, status: 'issued', totalMinor: 90000, paidMinor: 0, remainingMinor: 90000, payments: [] });
      await settle();
      http.expectOne(url('/payment-preferences/collection')).flush({ cash: true, upi: true, debitCard: true, creditCard: true });
      await settle();
    }

    it('puts the customer tag discount on the bill by itself and issues with that tag', async () => {
      await toReview(vip);
      expect(text()).toContain('VIP discount applied');
      expect(text()).toContain('900.00');
      action('issue-only')!.click();
      const issue = http.expectOne(url('/issue'));
      expect(issue.request.body).toEqual(jasmine.objectContaining({ previewFingerprint: 'fp', customerTagId: 'tag1' }));
      expect(issue.request.body.discount).toBeUndefined();
      issue.flush({ billId: 'b1', ...vip, lines, requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp' });
      await finishIssue();
      expect(text()).toContain('VIP discount');
    });

    it('lets staff take the tag discount off and put it back', async () => {
      await toReview(vip);
      action('remove-tag')!.click();
      const off = http.expectOne(url('/preview'));
      expect(off.request.body).toEqual({ requestId: 'rq1', expectedRevision: 'REV', discount: null });
      off.flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp2', totals: totals(100000), lines });
      await settle();
      expect(text()).toContain('Use VIP discount');
      expect(fixture.componentInstance.tag()).toBeNull();
      action('apply-tag')!.click();
      const on = http.expectOne(url('/preview'));
      expect(on.request.body.autoTagDiscount).toBeTrue();
      on.flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp3', ...vip, lines });
      await settle();
      expect(text()).toContain('VIP discount applied');
    });

    it('replaces the tag discount with a coupon, never both', async () => {
      await toReview(vip);
      type('[data-coupon="code"]', 'SAVE10');
      action('apply-coupon')!.click();
      await settle();
      http.expectOne(r => r.url.endsWith('/orders/coupons/SAVE10')).flush({ code: 'SAVE10', kind: 'percentage', value: 1000, minSubtotalMinor: 0 });
      await settle();
      const preview = http.expectOne(url('/preview'));
      expect(preview.request.body.autoTagDiscount).toBeUndefined();
      preview.flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp2', couponCode: 'SAVE10', totals: totals(90000, 10000), lines });
      await settle();
      expect(fixture.componentInstance.tag()).toBeNull();
      expect(text()).toContain('Coupon SAVE10 applied');
      expect(text()).toContain('Use VIP discount');
    });

    it('says why and rechecks the bill when the owner changed the tag discount before it was issued', async () => {
      await toReview(vip);
      action('issue-only')!.click();
      http.expectOne(url('/issue')).flush({ code: 'tag_discount_changed' }, { status: 409, statusText: 'Conflict' });
      await settle();
      expect(text()).toContain('The discount for this customer changed');
      expect(button('Check again')).toBeTruthy();
    });

    const offer = { balance: 240, usable: 120, discountMinor: 12000, minRedeemPoints: 50 };
    const used = { pointsUsed: 120, pointsOffer: offer, totals: totals(88000, 12000) };

    it('uses the points the customer has, in place of the tag discount, and issues with them', async () => {
      await toReview({ ...vip, pointsOffer: offer });
      expect(text()).toContain('This customer has 240 points. They replace the discount applied');
      action('use-points')!.click();
      const preview = http.expectOne(url('/preview'));
      expect(preview.request.body).toEqual({ requestId: 'rq1', expectedRevision: 'REV', discount: null, redeemPoints: 120 });
      preview.flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp2', ...used, lines });
      await settle();
      expect(fixture.componentInstance.tag()).toBeNull();
      expect(text()).toContain('120 loyalty points used');
      action('issue-only')!.click();
      const issue = http.expectOne(url('/issue'));
      expect(issue.request.body).toEqual({ requestId: 'rq1', operationId: jasmine.any(String), previewFingerprint: 'fp2', redeemPoints: 120 });
      issue.flush({ billId: 'b1', ...used, lines, requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp2' });
      await finishIssue();
      expect(text()).toContain('Loyalty points (120 used)');
    });

    it('takes points off again and explains a refusal', async () => {
      await toReview(used);
      action('remove-points')!.click();
      const off = http.expectOne(url('/preview'));
      expect(off.request.body.redeemPoints).toBeUndefined();
      off.flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp3', pointsOffer: offer, totals: totals(100000), lines });
      await settle();
      expect(fixture.componentInstance.points()).toBeNull();
      action('use-points')!.click();
      http.expectOne(url('/preview')).flush({ code: 'points_changed' }, { status: 409, statusText: 'Conflict' });
      await settle();
      expect(text()).toContain('The points this customer can use changed');
      expect(fixture.componentInstance.stage()).toBe('review');
    });

    it('says why points cannot be used yet, and shows nothing when points are off', async () => {
      await toReview({ pointsOffer: { balance: 20, usable: 0, discountMinor: 0, minRedeemPoints: 50 } });
      expect(text()).toContain('This customer has 20 points. They can be used from 50 points.');
      expect(action('use-points')).toBeNull();
    });

    it('keeps the points when the bill is split before it is printed', async () => {
      await toReview(used);
      void fixture.componentInstance.splitEqual(2);
      const split = http.expectOne(url('/split'));
      expect(split.request.body.redeemPoints).toBe(120);
      split.flush({}, { status: 409, statusText: 'Conflict' });
      await settle();
    });

    it('lets the owner give a percentage discount, previews it, and issues the bill with the same discount', async () => {
      perms = ['payments:collect', 'billing:settle', 'tenant:manage'];
      rules = { roundToRupee: true, cashierDiscountLimitBps: 0, cashierDiscountCapMinor: null, configured: true };
      await toReview();
      expect(text()).toContain('Add discount');
      expect(text()).not.toContain('Your limit');
      type('[data-discount="amount"]', '10');
      type('[data-discount="reason"]', 'Regular guest');
      action('apply-discount')!.click();
      const preview = http.expectOne(url('/preview'));
      expect(preview.request.body).toEqual({ requestId: 'rq1', expectedRevision: 'REV', discount: { kind: 1, value: 1000, reason: 'Regular guest' } });
      preview.flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp2', totals: totals(90000, 10000), lines });
      await settle();
      expect(text()).toContain('Discount applied');
      expect(text()).toContain('900.00');
      action('issue-only')!.click();
      const issue = http.expectOne(url('/issue'));
      expect(issue.request.body).toEqual(jasmine.objectContaining({ previewFingerprint: 'fp2', discount: { kind: 1, value: 1000, reason: 'Regular guest' } }));
      issue.flush({ billId: 'b1', totals: totals(90000, 10000), lines, requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp2' });
      await settle();
      http.expectOne(url('/bills/b1/payments')).flush({ billId: 'b1', version: 0, status: 'issued', totalMinor: 90000, paidMinor: 0, remainingMinor: 90000, payments: [] });
      await settle();
      http.expectOne(url('/payment-preferences/collection')).flush({ cash: true, upi: true, debitCard: true, creditCard: true });
      await settle();
    });

    it('shows a cashier their limit and says so when the server refuses a larger discount', async () => {
      perms = ['payments:collect', 'billing:settle'];
      rules = { roundToRupee: true, cashierDiscountLimitBps: 500, cashierDiscountCapMinor: 20000, configured: true };
      await toReview();
      expect(text()).toContain('Your limit: up to 5%, at most ₹200 per bill.');
      el<HTMLButtonElement>('[role="radio"][aria-checked="false"]')!.click(); fixture.detectChanges();
      type('[data-discount="amount"]', '300');
      action('apply-discount')!.click();
      const preview = http.expectOne(url('/preview'));
      expect(preview.request.body.discount).toEqual({ kind: 0, value: 30000, reason: null });
      preview.flush({ code: 'discount_over_limit' }, { status: 409, statusText: 'Conflict' });
      await settle();
      expect(text()).toContain('above your limit');
      expect(fixture.componentInstance.stage()).toBe('review');
      expect(fixture.componentInstance.discount()).toBeNull();
      expect(action('print-bill')).toBeTruthy();
    });

    it('hides the discount box from cashiers when the owner allows no manual discounts', async () => {
      perms = ['payments:collect', 'billing:settle'];
      rules = { roundToRupee: true, cashierDiscountLimitBps: 0, cashierDiscountCapMinor: null, configured: true };
      await toReview();
      expect(el('app-bill-discount')).toBeNull();
      expect(text()).toContain('Coupon code');
    });

    it('applies a valid coupon, reduces the total, and issues the bill with the coupon code', async () => {
      perms = ['payments:collect', 'billing:settle', 'billing:checkout'];
      rules = { roundToRupee: true, cashierDiscountLimitBps: 0, cashierDiscountCapMinor: null, configured: true };
      await toReview();
      type('[data-coupon="code"]', 'SAVE10');
      action('apply-coupon')!.click();
      await settle();
      http.expectOne(r => r.method === 'GET' && r.url.endsWith('/orders/coupons/SAVE10'))
        .flush({ code: 'SAVE10', kind: 'percentage', value: 1000, minSubtotalMinor: 0 });
      await settle();
      const preview = http.expectOne(url('/preview'));
      expect(preview.request.body).toEqual({ requestId: 'rq1', expectedRevision: 'REV', discount: { kind: 1, value: 1000 }, couponCode: 'SAVE10' });
      preview.flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp2', couponCode: 'SAVE10', totals: totals(90000, 10000), lines });
      await settle();
      expect(text()).toContain('Coupon SAVE10 applied');
      expect(text()).toContain('Coupon SAVE10');
      expect(text()).toContain('900.00');
      action('issue-only')!.click();
      const issue = http.expectOne(url('/issue'));
      expect(issue.request.body).toEqual(jasmine.objectContaining({ previewFingerprint: 'fp2', couponCode: 'SAVE10', discount: { kind: 1, value: 1000 } }));
      issue.flush({ billId: 'b1', couponCode: 'SAVE10', totals: totals(90000, 10000), lines, requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp2' });
      await settle();
      http.expectOne(url('/bills/b1/payments')).flush({ billId: 'b1', version: 0, status: 'issued', totalMinor: 90000, paidMinor: 0, remainingMinor: 90000, payments: [] });
      await settle();
      http.expectOne(url('/payment-preferences/collection')).flush({ cash: true, upi: true, debitCard: true, creditCard: true });
      await settle();
    });

    it('shows a specific message for an invalid, inactive or below-minimum coupon', async () => {
      perms = ['payments:collect', 'billing:settle', 'billing:checkout'];
      rules = { roundToRupee: true, cashierDiscountLimitBps: 0, cashierDiscountCapMinor: null, configured: true };
      await toReview();
      type('[data-coupon="code"]', 'NOPE');
      action('apply-coupon')!.click(); await settle();
      http.expectOne(r => r.url.endsWith('/orders/coupons/NOPE')).flush({ detail: 'Coupon code was not found for this outlet.' }, { status: 404, statusText: 'Not Found' });
      await settle();
      expect(text()).toContain('Coupon code was not found for this outlet.');
      type('[data-coupon="code"]', 'OLD10');
      action('apply-coupon')!.click(); await settle();
      http.expectOne(r => r.url.endsWith('/orders/coupons/OLD10')).flush({ detail: 'This coupon is no longer active.', code: 'coupon_inactive' }, { status: 409, statusText: 'Conflict' });
      await settle();
      expect(text()).toContain('This coupon is no longer active.');
      type('[data-coupon="code"]', 'BIGMIN');
      action('apply-coupon')!.click(); await settle();
      http.expectOne(r => r.url.endsWith('/orders/coupons/BIGMIN')).flush({ code: 'BIGMIN', kind: 'fixed', value: 5000, minSubtotalMinor: 500000 });
      await settle();
      expect(text()).toContain('This bill is below the coupon minimum.');
      http.expectNone(url('/preview'));
    });

    it('checks the typed discount before asking the server', async () => {
      perms = ['payments:collect', 'billing:settle', 'discounts:apply'];
      await toReview();
      type('[data-discount="amount"]', '150');
      action('apply-discount')!.click(); fixture.detectChanges();
      expect(text()).toContain('between 0.01 and 100');
      http.expectNone(url('/preview'));
    });
  });

  describe('return after settle', () => {
    const ledger = (over: object = {}) => ({ billId: 'b9', currency: 'INR', status: 'issued', version: 1, totalMinor: 124000, paidMinor: 0, remainingMinor: 124000, payments: [] as object[], ...over });
    const isPost = (tail: string) => (r: { method: string; url: string }) => r.method === 'POST' && r.url.endsWith(tail);
    const isGet = (tail: string) => (r: { method: string; url: string }) => r.method === 'GET' && r.url.endsWith(tail);
    const receipt = {
      sellerLegalName: 'Spice Route Pvt Ltd', sellerAddress: 'MG Road, Jaipur', gstin: '08ABCDE1234F1Z5', paperWidth: 80, footer: '', showPayment: true,
      paidMinor: 124000, remainingMinor: 0, payments: [{ id: 'p1', method: 0, amountMinor: 124000, cashTenderedMinor: 130000, changeMinor: 6000 }],
      bill: { id: 'b9', billNumber: 'B-9', issuedAt: '2026-12-24T10:00:00Z', currency: 'INR', status: 'paid',
        totals: { subtotalMinor: 124000, discountMinor: 0, serviceMinor: 0, taxableMinor: 124000, taxMinor: 0, roundingMinor: 0, totalMinor: 124000 },
        lines: [{ itemName: 'Dal Tadka', variantName: null, quantity: 1, unitMinor: 124000, totalMinor: 124000, taxableMinor: 124000, taxMinor: 0, modifiers: [], taxComponents: [] }] },
    };

    async function openIssued(inputs: { tableId?: string; takeaway?: boolean } = {}) {
      const done = open(0, inputs);
      http.expectOne(isGet('/bill-request')).flush({ status: 'issued', revision: 'R', billId: 'b9' });
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger());
      await done; await settle();
      http.expectOne(isGet('/bills/b9/receipt')).flush(null, { status: 503, statusText: 'x' });
      http.expectOne(isGet('/payment-preferences/collection')).flush({ cash: true, upi: true, debitCard: true, creditCard: true });
      await settle();
    }

    async function payCash(amount = '1300') {
      const input = (fixture.nativeElement as HTMLElement).querySelector('[data-tender]') as HTMLInputElement;
      input.value = amount; input.dispatchEvent(new Event('input')); await settle();
      action('settle')!.click();
      await settle();
      const pay = http.expectOne(isPost('/sessions/s1/settle-cash'));
      pay.flush({});
      await settle();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ status: 'paid', version: 2, paidMinor: 124000, remainingMinor: 0, payments: [{ operationId: pay.request.body.paymentOperationId }] }));
      await settle();
    }

    it('shows paid, change, table freed and Done, and leaves when Done is tapped', async () => {
      await openIssued({ tableId: 't1' });
      fixture.componentInstance.setPrintOnSettle(false);
      let left = 0;
      fixture.componentInstance.leave.subscribe(() => left++);
      await payCash();
      expect(fixture.componentInstance.stage()).toBe('paid');
      expect(text()).toContain('Paid');
      expect(text()).toContain('Change ₹60.00');
      expect(action('reprint')).toBeTruthy();
      http.expectOne(isGet('/live-tables/t1')).flush({ tableId: 't1', status: 'occupied', sessionId: 's1', version: 7 });
      await settle();
      http.expectOne(isPost('/live-tables/t1/close')).flush(null);
      await settle();
      expect(text()).toContain('Table freed');
      // Printing it again is reported once the paper is on its way.
      action('reprint')!.click();
      await settle();
      http.expectOne(isGet('/bills/b9/receipt')).flush(receipt);
      await settle();
      http.expectOne(isPost('/bills/b9/reprints')).flush(null);
      expect(printer.print).toHaveBeenCalledTimes(1);
      expect(action('leave')).toBeTruthy();
      action('leave')!.click();
      expect(left).toBe(1);
    });

    it('waits until receipt printing has started before Done can leave', async () => {
      await openIssued({ tableId: 't1' });
      let left = 0;
      fixture.componentInstance.leave.subscribe(() => left++);
      await payCash();
      expect(printer.open).toHaveBeenCalled();
      action('leave')!.click();
      expect(left).toBe(0);
      http.expectOne(isGet('/bills/b9/receipt')).flush(receipt);
      await settle();
      expect(printer.print).toHaveBeenCalled();
      http.expectOne(isGet('/live-tables/t1')).flush({ tableId: 't1', status: 'occupied', sessionId: 's1', version: 7 });
      await settle();
      http.expectOne(isPost('/live-tables/t1/close')).flush(null);
      await settle();
      expect(left).toBe(1);
    });

    it('shows the free-table failure before leaving', async () => {
      await openIssued({ tableId: 't1' });
      fixture.componentInstance.setPrintOnSettle(false);
      let left = 0;
      fixture.componentInstance.leave.subscribe(() => left++);
      await payCash('1240');
      http.expectOne(isGet('/live-tables/t1')).flush({ tableId: 't1', status: 'occupied', sessionId: 's1', version: 7 });
      await settle();
      http.expectOne(isPost('/live-tables/t1/close')).flush(null, { status: 500, statusText: 'x' });
      await settle();
      expect(text()).toContain('Bill closed. Free the table from the floor.');
      expect(left).toBe(0);
      action('leave')!.click();
      expect(left).toBe(1);
    });

    it('closes a takeaway token and says so on the confirmation', async () => {
      await openIssued({ takeaway: true });
      fixture.componentInstance.setPrintOnSettle(false);
      await payCash('1240');
      expect(text()).toContain('Returning to takeaway orders');
      http.expectOne(isPost('/live-tables/takeaways/s1/close')).flush(null);
      await settle();
      expect(text()).toContain('Token closed');
    });

    it('leaves on Enter after the confirmation is ready', async () => {
      await openIssued();
      fixture.componentInstance.setPrintOnSettle(false);
      let left = 0;
      fixture.componentInstance.leave.subscribe(() => left++);
      await payCash('1240');
      await settle();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(left).toBe(1);
    });

    it('offers Split bill separately from payment shares and lists the new bills', async () => {
      const done = open();
      http.expectOne(isGet('/bill-request')).flush({ status: 'none', revision: null, billId: null });
      await settle();
      http.expectOne(isGet('/estimate')).flush({ revision: 'REV', confirmedPayableMinor: 108150, draftSubtotalMinor: 0 });
      await settle();
      http.expectOne(r => r.method === 'POST' && r.url.endsWith('/bill-request')).flush({ requestId: 'rq1', status: 'ready' });
      await settle();
      http.expectOne(url('/preview')).flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp',
        totals: { totalMinor: 108150, taxableMinor: 103000, taxMinor: 5150, roundingMinor: 0 },
        lines: [{ orderId: 'a', line: { orderItemId: 'i1', itemName: 'Dal Makhani', quantity: 1, totalMinor: 24000 } }] });
      await done; await settle();
      expect(text()).toContain('Split bill');
      expect(text()).not.toContain('Split into equal parts');
      action('split-bill')!.click();
      fixture.detectChanges();
      expect(text()).toContain('Equal portions');
      expect(text()).toContain('Split by item');
      expect(text()).toContain('Split into equal parts on the payment step');
    });

    it('does not auto-leave when a bill that was already settled is reopened', async () => {
      const done = open();
      http.expectOne(isGet('/bill-request')).flush({ status: 'settled', revision: 'R', billId: 'b9' });
      await done; await settle();
      http.expectOne(isGet('/bills/b9/receipt')).flush(null, { status: 503, statusText: 'x' });
      await settle();
      expect(fixture.componentInstance.stage()).toBe('paid');
      expect(fixture.componentInstance.justSettled()).toBeFalse();
      expect(action('leave')).toBeNull();
    });

    it('returns automatically a few seconds after the table is freed', fakeAsync(() => {
      void openIssued({ tableId: 't1' });
      tick();
      fixture.componentInstance.setPrintOnSettle(false);
      let left = 0;
      fixture.componentInstance.leave.subscribe(() => left++);
      const input = (fixture.nativeElement as HTMLElement).querySelector('[data-tender]') as HTMLInputElement;
      input.value = '1240'; input.dispatchEvent(new Event('input')); fixture.detectChanges();
      action('settle')!.click();
      tick();
      const pay = http.expectOne(isPost('/sessions/s1/settle-cash'));
      pay.flush({});
      tick();
      http.expectOne(isGet('/bills/b9/payments')).flush(ledger({ status: 'paid', version: 2, paidMinor: 124000, remainingMinor: 0, payments: [{ operationId: pay.request.body.paymentOperationId }] }));
      tick();
      fixture.detectChanges();
      http.expectOne(isGet('/live-tables/t1')).flush({ tableId: 't1', status: 'occupied', sessionId: 's1', version: 7 });
      tick();
      http.expectOne(isPost('/live-tables/t1/close')).flush(null);
      tick();
      fixture.detectChanges();
      expect(text()).toContain('Table freed');
      expect(left).toBe(0);
      tick(RETURN_AFTER_SETTLE_MS - 1);
      expect(left).toBe(0);
      tick(1);
      expect(left).toBe(1);
    }));
  });

  describe('one tap from the order screen', () => {
    const isPost = (tail: string) => (r: { method: string; url: string }) => r.method === 'POST' && r.url.endsWith(tail);
    const totals = { totalMinor: 12600, taxableMinor: 12000, taxMinor: 600, roundingMinor: 0 };
    const el = (sel: string) => (fixture.nativeElement as HTMLElement).querySelector(sel);

    async function review(shownMinor: number | null, status: object = {}) {
      const done = open(0, { takeaway: true });
      fixture.componentRef.setInput('quick', true);
      fixture.componentInstance.settling.set(true);
      fixture.componentRef.setInput('payStart', { method: 'upi', received: '' });
      if (shownMinor !== null) fixture.componentRef.setInput('autoPay', { choice: { method: 'upi', received: '' }, shownMinor });
      http.expectOne(url('/bill-request')).flush({ status: 'none', revision: null, billId: null, ...status });
      await settle();
      http.expectOne(url('/estimate')).flush({ revision: 'REV', confirmedPayableMinor: 12600, draftSubtotalMinor: 0 });
      await settle();
      http.expectOne(isPost('/bill-request')).flush({ requestId: 'rq1', status: 'ready' });
      await settle();
      http.expectOne(url('/payment-preferences/collection')).flush({ cash: true, upi: true, debitCard: true, creditCard: true });
      http.expectOne(url('/preview')).flush({ requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp', totals, lines: [] });
      await done; await settle();
    }

    it('makes the bill at once when the total is the one staff saw', async () => {
      await review(12600);
      const issue = http.expectOne(url('/issue'));
      expect(printer.open).toHaveBeenCalled();
      issue.flush(null, { status: 500, statusText: 'x' });
      await settle();
      http.expectNone(url('/payments'));
    });

    it('takes no money when the total is not the one staff saw', async () => {
      await review(12000);
      http.expectNone(url('/issue'));
      expect(text()).toContain('Check the total');
      expect(el('[data-pay="upi"]')).not.toBeNull();
    });

    it('offers only printing for a table whose food is not served yet', async () => {
      await review(null, { serveFirst: true });
      expect(text()).toContain('take the payment after serving');
      expect(el('[data-pay="upi"]')).toBeNull();
      expect(action('print-bill')).not.toBeNull();
      expect(action('settle-now')).toBeNull();
    });

    it('opens the discount inside the panel, keeping the total in view', async () => {
      await review(null);
      expect(el('.tb-option[aria-label="Discount"]')).toBeNull();
      fixture.componentRef.setInput('option', 'discount'); fixture.detectChanges();
      expect(el('.tb-option[aria-label="Discount"]')).not.toBeNull();
      expect(el('.tb-quick .tb-due')).not.toBeNull();
    });

    it('offers split in the panel in place of the payment buttons', async () => {
      await review(null);
      fixture.componentRef.setInput('option', 'split'); fixture.detectChanges();
      expect(el('app-bill-split')).not.toBeNull();
      expect(action('settle-now')).toBeNull();
    });

    it('makes the bill first when part of it is to be taken', async () => {
      await review(null);
      fixture.componentRef.setInput('option', 'part'); fixture.detectChanges();
      expect(action('take-part')).not.toBeNull();
      expect(action('settle-now')).toBeNull();
      expect(fixture.componentInstance.compact()).toBeTrue();
      fixture.componentInstance.stage.set('pay');
      expect(fixture.componentInstance.compact()).toBeFalse();
    });

    const freeTotals = { subtotalMinor: 12000, discountMinor: 12000, serviceMinor: 0, taxableMinor: 0, taxMinor: 0, roundingMinor: 0, totalMinor: 0 };
    const freeAnswer = { bill: { billId: 'f1', billNumber: 'FREE/1', totals: freeTotals, lines: [], complimentary: 'long_wait' }, settlement: {} };
    const openFree = async (status: object = {}) => {
      await review(null, { freeBills: true, ...status });
      fixture.componentRef.setInput('option', 'free'); fixture.detectChanges();
    };
    const sendFree = () => {
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-reason="long_wait"]')!.click(); fixture.detectChanges();
      action('make-free')!.click();
      return http.expectOne(isPost('/sessions/s1/complimentary'));
    };

    it('makes the bill free in one call, in place of the payment buttons', async () => {
      perms = ['payments:collect', 'billing:settle', 'orders:cancel'];
      await openFree();
      fixture.componentInstance.cash.setPrintOnSettle(false);
      expect(el('[data-pay="upi"]')).toBeNull();
      const call = sendFree();
      expect(call.request.body).toEqual({ operationId: jasmine.any(String), reasonCode: 'long_wait', note: null, requestId: 'rq1', expectedRevision: 'REV' });
      call.flush(freeAnswer);
      await settle();
      expect(fixture.componentInstance.stage()).toBe('paid');
      expect(text()).toContain('Free bill');
      expect(text()).toContain('Nothing to collect');
      http.expectOne(r => r.url.includes('/takeaways/')).flush(null);
      await settle();
    });

    it('keeps the same free bill when there is no answer, and starts a new one after a refusal', async () => {
      perms = ['payments:collect', 'billing:settle', 'orders:cancel'];
      await openFree();
      const first = sendFree();
      const op = first.request.body.operationId;
      first.error(new ProgressEvent('error'));
      await settle();
      expect(text()).toContain('it will not make two bills');
      action('make-free')!.click();
      const second = http.expectOne(isPost('/sessions/s1/complimentary'));
      expect(second.request.body.operationId).toBe(op);
      second.flush({ code: 'approval_invalid' }, { status: 403, statusText: 'No' });
      await settle();
      expect(text()).toContain('ID or PIN is not right');
      action('make-free')!.click();
      const third = http.expectOne(isPost('/sessions/s1/complimentary'));
      expect(third.request.body.operationId).not.toBe(op);
      third.flush({ code: 'unserved' }, { status: 409, statusText: 'Conflict' });
      await settle();
      expect(text()).toContain('Serve it, then make the bill free');
      expect(printer.close).toHaveBeenCalledTimes(3);
    });

    it('asks a cashier for a manager, and says so when the database update is missing', async () => {
      perms = ['payments:collect', 'billing:settle'];
      await openFree();
      expect(el('[data-approver-pin]')).not.toBeNull();
      fixture.componentInstance.freeBills.set(false); fixture.detectChanges();
      expect(el('app-free-bill')).toBeNull();
      expect(text()).toContain('Free bills need a database update first');
      expect(el('[data-pay="upi"]')).toBeNull();
    });

    it('replaces a printed bill, but not one with a payment on it', async () => {
      perms = ['payments:collect', 'billing:settle', 'orders:cancel'];
      await openFree();
      const bill = fixture.componentInstance, ledger = { billId: 'b1', version: 0, status: 'issued', totalMinor: 12600, paidMinor: 0, remainingMinor: 12600, payments: [] };
      bill.billId.set('b1'); bill.ledger.set(ledger); bill.stage.set('pay'); fixture.detectChanges();
      const call = sendFree();
      expect(call.request.body).toEqual({ operationId: jasmine.any(String), reasonCode: 'long_wait', note: null, billId: 'b1' });
      call.flush({ code: 'free_after_points' }, { status: 409, statusText: 'Conflict' });
      await settle();
      expect(text()).toContain('used loyalty points');
      bill.ledger.set({ ...ledger, status: 'partially_paid', version: 1, paidMinor: 5000, remainingMinor: 7600 }); fixture.detectChanges();
      expect(el('app-free-bill')).toBeNull();
      expect(text()).toContain('already has a payment');
    });
  });
});
