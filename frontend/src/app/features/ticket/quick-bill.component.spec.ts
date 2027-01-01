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
  let grants: string[];
  const everything = ['billing:read', 'billing:checkout', 'payments:collect', 'billing:settle', 'tables:manage'];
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

  async function open(orderLink = true, order: object = {}) {
    events = [];
    printer = { open: jasmine.createSpy('open').and.returnValue({ window: {} }), print: jasmine.createSpy('print'), close: jasmine.createSpy('close') };
    TestBed.configureTestingModule({ imports: [QuickBillComponent], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
      { provide: GuestOrdersService, useValue: guests }, { provide: ReceiptPrinter, useValue: printer },
      { provide: AuthService, useValue: { user: () => ({ id: 'u' }) } },
      { provide: BillRulesService, useValue: { get: () => dues ? Promise.resolve({ cashierDiscountLimitBps: 0, cashierDiscountCapMinor: null, configured: true, roundToRupee: false, duesEnabled: true }) : Promise.reject(new Error('off')) } },
      { provide: PermissionService, useValue: { hasPermission: (p: string) => grants.includes(p), hasAllPermissions: (ps: string[]) => ps.every(p => grants.includes(p)), permissions: () => grants } }] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(QuickBillComponent);
    fixture.componentRef.setInput('scope', { tenantId: 't', outletId: 'o', userId: 'u' });
    fixture.componentRef.setInput('order', { sessionId: 's1', label: 'Table T2', tableId: 't2', type: 'dine-in', ...order });
    fixture.componentRef.setInput('orderLink', orderLink);
    fixture.componentInstance.printed.subscribe(() => events.push('printed'));
    fixture.componentInstance.closed.subscribe(() => events.push('closed'));
    fixture.detectChanges();
    await settle();
  }
  let dues: boolean;
  async function toReview(order: object = {}) {
    await open(true, order);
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

  beforeEach(() => { localStorage.clear(); grants = everything; dues = false; });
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

  it('offers Print again and the full screen to someone who cannot close bills, when the bill is already printed', async () => {
    grants = ['billing:read', 'billing:checkout', 'payments:collect'];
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

  describe('settling', () => {
    const allTypes = { cash: true, upi: true, debitCard: true, creditCard: true };
    const paid = (id: string, version = 1) => ({ ...ledger, status: 'paid', version, paidMinor: 81900, remainingMinor: 0, payments: [{ operationId: id, method: 1, amountMinor: 81900 }] });
    const pay = (type: string) => el().querySelector(`[data-pay="${type}"]`) as HTMLButtonElement | null;
    const table = { tableId: 't2', status: 'occupied', sessionId: 's1', version: 7 };

    async function openPrinted(prefs: object = allTypes, order: object = {}) {
      await open(true, { settle: true, ...order });
      get('/bill-request').flush({ status: 'issued', revision: 'R', billId: 'b1' }); await settle();
      get('/bills/b1/payments').flush(ledger); await settle();
      get('/bills/b1/receipt').flush(receipt);
      get('/payment-preferences/collection').flush(prefs); await settle();
    }
    /** Answers everything after the money is recorded: receipt, then the table. */
    async function finishes() {
      expect(text()).toContain('Paid');
      get('/bills/b1/receipt').flush(receipt); await settle();
      get('/live-tables/t2').flush(table); await settle();
      post('/live-tables/t2/close').flush(null); await settle();
    }

    it('takes exact cash in one tap, prints the receipt and frees the table', async () => {
      await openPrinted();
      expect(text()).toContain('₹819.00');
      pay('cash')!.click();
      expect(printer.open).toHaveBeenCalledTimes(1); // in the tap itself, or the browser blocks the print
      await settle();
      const sent = post('/settle-cash');
      expect(sent.request.body).toEqual(jasmine.objectContaining({ billId: 'b1', expectedBillVersion: 0, amountMinor: 81900, cashTenderedMinor: 81900, tipMinor: 0, dueMinor: 0 }));
      sent.flush({}); await settle();
      get('/bills/b1/payments').flush(paid(sent.request.body.paymentOperationId)); await settle();
      await finishes();
      expect(printer.print).toHaveBeenCalledTimes(1);
      expect(text()).toContain('Table freed');
      let left = 0; fixture.componentInstance.left.subscribe(() => left++);
      action('leave')!.click();
      expect(left).toBe(1);
      expect(events).toEqual([]);
    });

    it('shows the change to return, and says what stays when less is typed', async () => {
      await openPrinted();
      const input = el().querySelector('[data-received]') as HTMLInputElement;
      const type = async (v: string) => { input.value = v; input.dispatchEvent(new Event('input')); await settle(); };
      await type('500');
      expect(text()).toContain('Takes ₹500.00 now');
      expect(text()).toContain('₹319.00');
      expect(pay('cash')!.disabled).toBeFalse();
      await type('abc');
      expect(text()).toContain('Enter the amount in rupees');
      expect(pay('upi')!.disabled).toBeTrue();
      (el().querySelector('[data-note="100000"]') as HTMLButtonElement).click(); await settle();
      expect(el().querySelector('[data-return]')!.textContent).toContain('₹181.00');
      pay('cash')!.click(); await settle();
      const sent = post('/settle-cash');
      expect(sent.request.body.cashTenderedMinor).toBe(100000);
      sent.flush({}); await settle();
      get('/bills/b1/payments').flush(paid(sent.request.body.paymentOperationId)); await settle();
      expect(text()).toContain('Cash received ₹1,000.00');
      expect(text()).toContain('Change to return ₹181.00');
    });

    it('takes UPI in one tap and closes the bill', async () => {
      await openPrinted();
      pay('upi')!.click(); await settle();
      const sent = post('/bills/b1/payments');
      expect(sent.request.body).toEqual(jasmine.objectContaining({ method: 'upi', amountMinor: 81900, cashTenderedMinor: null }));
      sent.flush({}); await settle();
      get('/bills/b1/payments').flush(paid(sent.request.body.operationId)); await settle();
      expect(post('/sessions/s1/settle').request.body.expectedBillVersion).toBe(1);
    });

    it('takes an Other payment with its name and a tip on top', async () => {
      await openPrinted({ ...allTypes, other: true });
      const type = async (sel: string, v: string) => { const i = el().querySelector(sel) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); await settle(); };
      await type('[data-tip]', 'x');
      expect(pay('upi')!.disabled).toBeTrue();
      await type('[data-tip]', '50');
      expect(text()).toContain('To take with the tip ₹869.00');
      pay('other')!.click(); await settle();
      http.expectNone(r => r.method === 'POST');
      expect(pay('other-confirm')!.disabled).toBeTrue();
      await type('[data-other-note]', ' Paytm wallet ');
      pay('other-confirm')!.click(); await settle();
      const sent = post('/bills/b1/payments');
      expect(sent.request.body).toEqual(jasmine.objectContaining({ method: 'other', amountMinor: 81900, tipMinor: 5000, note: 'Paytm wallet', cashTenderedMinor: null }));
      sent.flush({}); await settle();
      get('/bills/b1/payments').flush(paid(sent.request.body.operationId)); await settle();
      post('/sessions/s1/settle').flush({}); await settle();
      expect(text()).toContain('Paid');
      expect(text()).toContain('Tip ₹50.00');
    });

    it('keeps a tip out of the cash change', async () => {
      await openPrinted({ ...allTypes, other: true });
      const type = async (sel: string, v: string) => { const i = el().querySelector(sel) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); await settle(); };
      await type('[data-tip]', '50');
      await type('[data-received]', '850');
      expect(text()).toContain('does not cover the bill and the tip');
      expect(pay('cash')!.disabled).toBeTrue();
      await type('[data-received]', '900');
      expect(el().querySelector('[data-return]')!.textContent).toContain('₹31.00');
      pay('cash')!.click(); await settle();
      expect(post('/settle-cash').request.body).toEqual(jasmine.objectContaining({ amountMinor: 81900, cashTenderedMinor: 90000, tipMinor: 5000 }));
    });

    it('says why the server refused an Other payment', async () => {
      await openPrinted({ ...allTypes, other: true });
      pay('other')!.click(); await settle();
      const note = el().querySelector('[data-other-note]') as HTMLInputElement;
      note.value = 'Voucher'; note.dispatchEvent(new Event('input')); await settle();
      pay('other-confirm')!.click(); await settle();
      post('/bills/b1/payments').flush({ code: 'other_payment_disabled' }, { status: 409, statusText: 'x' }); await settle();
      get('/bills/b1/payments').flush(ledger); await settle();
      expect(text()).toContain('switched off for this restaurant');
    });

    it('asks debit or credit only when both are switched on', async () => {
      await openPrinted();
      pay('card')!.click(); await settle();
      http.expectNone(r => r.method === 'POST');
      pay('credit_card')!.click(); await settle();
      expect(post('/bills/b1/payments').request.body.method).toBe('credit_card');
    });

    it('goes back to the other payments from the top of a step', async () => {
      await openPrinted({ ...allTypes, other: true });
      const back = () => Array.from(el().querySelectorAll('button')).find(b => b.textContent!.includes('Other payments')) as HTMLButtonElement;
      for (const type of ['card', 'other']) {
        pay(type)!.click(); await settle();
        expect(pay('cash')).toBeNull();
        expect(el().querySelector('app-quick-settle')!.firstElementChild).toBe(back());
        back().click(); await settle();
        expect(pay('cash')).toBeTruthy();
      }
    });

    it('takes the only card type straight away and shows only the types switched on', async () => {
      await openPrinted({ cash: false, upi: false, debitCard: true, creditCard: false });
      expect(pay('cash')).toBeNull(); expect(pay('upi')).toBeNull(); expect(pay('due')).toBeNull();
      pay('card')!.click(); await settle();
      expect(post('/bills/b1/payments').request.body.method).toBe('debit_card');
    });

    it('sends a double tap only once and cannot be closed part way', async () => {
      await openPrinted();
      const upi = pay('upi')!;
      upi.click(); upi.click(); await settle();
      const sent = post('/bills/b1/payments');
      fixture.componentInstance.dismiss();
      expect(events).toEqual([]);
      sent.flush(null, { status: 400, statusText: 'No' }); await settle();
      expect(printer.close).toHaveBeenCalled();
      expect(text()).toContain('did not record this payment');
    });

    it('finishes the same payment after a lost answer instead of taking it twice', async () => {
      await openPrinted();
      pay('upi')!.click(); await settle();
      const first = post('/bills/b1/payments');
      first.error(new ProgressEvent('lost')); await settle();
      get('/bills/b1/payments').flush(ledger); await settle();
      expect(text()).toContain('Do not collect again');
      expect(pay('cash')).toBeNull();
      action('finish-payment')!.click(); await settle();
      expect(post('/bills/b1/payments').request.body.operationId).toBe(first.request.body.operationId);
    });

    it('closes a bill that was paid but left open', async () => {
      await open(true, { settle: true });
      get('/bill-request').flush({ status: 'issued', revision: 'R', billId: 'b1' }); await settle();
      get('/bills/b1/payments').flush(paid('p1')); await settle();
      expect(text()).toContain('Paid in full');
      action('finish-payment')!.click(); await settle();
      http.expectNone(r => r.method === 'POST' && r.url.endsWith('/payments'));
      post('/sessions/s1/settle');
    });

    it('settles an order that was not printed yet: one bill, then the payment', async () => {
      await toReview({ settle: true });
      get('/payment-preferences/collection').flush(allTypes); await settle();
      expect(action('print-bill')).toBeNull();
      pay('cash')!.click();
      expect(printer.open).toHaveBeenCalledTimes(1);
      await settle();
      post('/issue').flush({ billId: 'b1', totals, lines: [], requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp' }); await settle();
      get('/bills/b1/payments').flush(ledger); await settle();
      http.match(r => r.url.endsWith('/payment-preferences/collection')).forEach(r => r.flush(allTypes));
      const sent = post('/settle-cash');
      sent.flush({}); await settle();
      get('/bills/b1/payments').flush(paid(sent.request.body.paymentOperationId)); await settle();
      await finishes();
      expect(printer.print).toHaveBeenCalledTimes(1);
    });

    it('takes no payment when the bill could not be made', async () => {
      await toReview({ settle: true });
      get('/payment-preferences/collection').flush(allTypes); await settle();
      pay('upi')!.click(); await settle();
      post('/issue').flush({ code: 'stale_preview' }, { status: 409, statusText: 'Conflict' }); await settle();
      expect(text()).toContain('The table changed');
      expect(printer.close).toHaveBeenCalled();
      http.expectNone(r => r.url.endsWith('/payments'));
    });

    it('offers Settle now from the print window, and the way back', async () => {
      await toReview();
      get('/payment-preferences/collection').flush(allTypes); await settle();
      action('settle-now')!.click(); await settle();
      expect(pay('cash')).toBeTruthy();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7' })); await settle();
      http.expectNone(r => r.url.endsWith('/issue'));
      action('print-first')!.click(); await settle();
      expect(action('print-bill')).toBeTruthy();
    });

    it('does not make a bill for Due Amount when the order has no customer', async () => {
      dues = true;
      await toReview({ settle: true });
      get('/payment-preferences/collection').flush(allTypes); await settle();
      pay('due')!.click(); await settle();
      get('/live-tables/sessions/s1/customer').flush({ customer: null }); await settle();
      http.expectNone(r => r.url.endsWith('/issue'));
      // The customer is asked for right here, and then the bill is left as due.
      const type = async (sel: string, v: string) => { const i = el().querySelector(sel) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); await settle(); };
      await type('[data-due-phone]', '98765');
      expect(action('pay-later')!.disabled).toBeTrue();
      await type('[data-due-phone]', '9876543210');
      action('pay-later')!.click(); await settle();
      const saved = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/live-tables/sessions/s1/customer'));
      expect(saved.request.body).toEqual({ phone: '+919876543210', name: null });
      saved.flush(null); await settle();
      get('/live-tables/sessions/s1/customer').flush({ customer: { phone: '+919876543210', name: null } }); await settle();
      post('/issue').flush({ billId: 'b1', totals, lines: [], requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp' }); await settle();
      get('/bills/b1/payments').flush(ledger); await settle();
      expect(post('/settle-cash').request.body).toEqual(jasmine.objectContaining({ amountMinor: 0, dueMinor: 81900 }));
    });

    it('bills nothing when the customer who pays later cannot be saved', async () => {
      dues = true;
      await toReview({ settle: true });
      get('/payment-preferences/collection').flush(allTypes); await settle();
      pay('due')!.click(); await settle();
      get('/live-tables/sessions/s1/customer').flush({ customer: null }); await settle();
      const input = el().querySelector('[data-due-phone]') as HTMLInputElement;
      input.value = '9876543210'; input.dispatchEvent(new Event('input')); await settle();
      action('pay-later')!.click(); await settle();
      http.expectOne(r => r.method === 'PUT').flush(null, { status: 403, statusText: 'x' }); await settle();
      expect(text()).toContain('do not have permission to add customers');
      http.expectNone(r => r.url.endsWith('/issue'));
    });

    it('leaves the whole bill as Due Amount in one tap', async () => {
      dues = true;
      await openPrinted();
      pay('due')!.click(); await settle();
      expect(post('/settle-cash').request.body).toEqual(jasmine.objectContaining({ amountMinor: 0, cashTenderedMinor: 0, dueMinor: 81900 }));
    });

    const typeIn = async (sel: string, v: string) => { const i = el().querySelector(sel) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); await settle(); };
    const part = (id: string, amountMinor: number, version = 1) => ({ ...ledger, status: 'partially_paid', version, paidMinor: amountMinor, remainingMinor: 81900 - amountMinor, payments: [{ operationId: id, method: 0, amountMinor }] });

    it('takes part in cash and the rest by UPI', async () => {
      await openPrinted();
      await typeIn('[data-received]', '200');
      pay('cash')!.click(); await settle();
      expect(printer.open).not.toHaveBeenCalled(); // nothing to print until it is all paid
      const cash = post('/bills/b1/payments');
      expect(cash.request.body).toEqual(jasmine.objectContaining({ method: 'cash', amountMinor: 20000, cashTenderedMinor: 20000 }));
      cash.flush({}); await settle();
      get('/bills/b1/payments').flush(part(cash.request.body.operationId, 20000)); await settle();
      expect(el().querySelector('.tb-due')!.textContent).toContain('₹619.00');
      expect(el().querySelector('.tb-taken')!.textContent).toContain('₹200.00');
      expect((el().querySelector('[data-received]') as HTMLInputElement).value).toBe('');
      pay('upi')!.click(); await settle();
      expect(post('/bills/b1/payments').request.body).toEqual(jasmine.objectContaining({ method: 'upi', amountMinor: 61900, expectedVersion: 1 }));
    });

    it('keeps the tip for the last payment', async () => {
      await openPrinted({ ...allTypes, other: true });
      await typeIn('[data-received]', '200'); await typeIn('[data-tip]', '20');
      expect(text()).toContain('Add the tip with the last payment');
      expect(pay('cash')!.disabled).toBeTrue();
    });

    describe('where the outlet has payment checks', () => {
      const checked = { ...allTypes, available: true, policy: { bankTransfer: false, online: false, payee: '', terminal: '' } };

      it('takes UPI in one tap, with no reference and without claiming a merchant check', async () => {
        await openPrinted(checked);
        pay('upi')!.click(); await settle();
        const held = post('/bills/b1/payment-attempts');
        expect(held.request.body).toEqual({ operationId: jasmine.any(String), expectedVersion: 0, amountMinor: 81900, method: 'upi' });
        held.flush({ id: 'a1' }); await settle();
        const confirm = post('/payment-attempts/a1/confirm');
        expect(confirm.request.body).toEqual({ reference: null, merchantConfirmed: false });
        confirm.flush({}); await settle();
        get('/bills/b1/payments').flush(paid('x')); await settle();
        post('/sessions/s1/settle').flush({}); await settle();
        expect(text()).toContain('Paid');
      });

      it('takes part of a card payment', async () => {
        await openPrinted({ ...checked, creditCard: false });
        await typeIn('[data-received]', '300');
        pay('card')!.click(); await settle();
        const held = post('/bills/b1/payment-attempts');
        expect(held.request.body).toEqual(jasmine.objectContaining({ amountMinor: 30000, method: 'debit_card' }));
        held.flush({ id: 'a1' }); await settle();
        post('/payment-attempts/a1/confirm').flush({}); await settle();
        get('/bills/b1/payments').flush(part('x', 30000)); await settle();
        expect(el().querySelector('.tb-due')!.textContent).toContain('₹519.00');
        http.expectNone(r => r.url.endsWith('/settle'));
      });

      it('keeps the money on hold when the last step is refused, and does not offer to collect it again', async () => {
        await openPrinted(checked);
        pay('upi')!.click(); await settle();
        post('/bills/b1/payment-attempts').flush({ id: 'a1' }); await settle();
        post('/payment-attempts/a1/confirm').flush(null, { status: 409, statusText: 'x' }); await settle();
        get('/bills/b1/payments').flush({ ...ledger, reservedMinor: 81900 }); await settle();
        expect(text()).toContain('Do not collect it again');
        expect(text()).toContain('waiting to be checked');
        expect(pay('cash')).toBeNull();
        expect(action('other-pay')).toBeTruthy();
      });

      it('holds the money only once when the answer is lost', async () => {
        await openPrinted(checked);
        const send = async () => { pay('upi')!.click(); await settle(); return post('/bills/b1/payment-attempts'); };
        const first = await send();
        first.error(new ProgressEvent('lost')); await settle();
        get('/bills/b1/payments').flush(ledger); await settle();
        expect(text()).toContain('No answer from the server');
        expect((await send()).request.body.operationId).toBe(first.request.body.operationId);
      });

      it('leaves Other out and offers a bank transfer only where it is switched on', async () => {
        await openPrinted({ ...checked, other: true, policy: { ...checked.policy, bankTransfer: true } });
        expect(pay('other')).toBeNull();
        action('other-pay')!.click(); await settle();
        expect(el().querySelector('app-payment-recording')).toBeTruthy();
      });
    });

    it('closes a takeaway token instead of a table', async () => {
      await openPrinted(allTypes, { type: 'takeaway', tableId: null });
      (el().querySelector('[data-print]') as HTMLInputElement).click(); await settle();
      pay('cash')!.click(); await settle();
      const sent = post('/settle-cash'); sent.flush({}); await settle();
      get('/bills/b1/payments').flush(paid(sent.request.body.paymentOperationId)); await settle();
      expect(printer.open).not.toHaveBeenCalled();
      http.expectOne(r => r.method === 'POST' && r.url.includes('takeaway')).flush(null); await settle();
      expect(text()).toContain('Token closed');
    });

    it('gives someone who cannot close bills the print view instead', async () => {
      grants = ['billing:read', 'billing:checkout', 'payments:collect'];
      await toReview({ settle: true });
      expect(action('print-bill')).toBeTruthy();
      expect(action('settle-now')).toBeNull();
      expect(pay('cash')).toBeNull();
    });
  });
});
