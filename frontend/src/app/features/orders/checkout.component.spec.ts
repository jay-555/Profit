import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { HttpClient } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { CheckoutComponent } from './checkout.component';
import { BillReceiptComponent, validReceipt } from './bill-receipt.component';
import { equalShares, Ledger, Payment, PaymentRecordingComponent, validLedger } from './payment-recording.component';

describe('Checkout and split payments', () => {
  const id = crypto.randomUUID();
  const scope = { tenantId: 'brand', outletId: 'garden', userId: crypto.randomUUID() };
  const total = 10000;
  const totals = {
    subtotalMinor: total, taxMinor: 0, taxableMinor: total, discountMinor: 0,
    serviceMinor: 0, roundingMinor: 0, totalMinor: total
  };
  const bill = {
    id, orderId: crypto.randomUUID(), orderVersion: 1, currency: 'INR', billNumber: 'G-17',
    status: 'issued', issuedAt: '2026-12-14T10:00:00Z', totals,
    lines: [{ orderItemId: crypto.randomUUID(), itemName: 'Lassi', variantName: null, quantity: 1,
      unitMinor: total, grossMinor: total, itemDiscountMinor: 0, billDiscountMinor: 0, modifierMinor: 0,
      serviceMinor: 0, taxableMinor: total, taxMinor: 0, totalMinor: total, taxComponents: [],
      modifiers: [], policy: { priceMode: 0, treatment: 0 } }]
  };
  const storageKey = ['hos_payment_v1', scope.userId, scope.tenantId, scope.outletId, id].join(':');
  let fixture: ComponentFixture<CheckoutComponent>;
  let panel: PaymentRecordingComponent;
  let ledger: Ledger;
  let post: jasmine.Spy;
  let lostResponse: boolean;

  function receipt() {
    return { bill: { ...bill, status: ledger.status }, sellerLegalName: 'Garden', sellerAddress: 'Main Road',
      gstin: 'sample', paperWidth: 80, footer: 'Thank you', showPayment: true, payments: ledger.payments,
      paidMinor: ledger.paidMinor, remainingMinor: ledger.remainingMinor };
  }

  beforeEach(async () => {
    lostResponse = false;
    ledger = { billId: id, currency: 'INR', status: 'issued', version: 1,
      totalMinor: total, paidMinor: 0, remainingMinor: total, payments: [] };
    const get = (url: string) => {
      if (url.endsWith('/payments')) return of(ledger);
      if (url.endsWith('/bill')) return of(bill);
      if (url.endsWith('/receipt')) return of(receipt());
      if (url.endsWith('/collection')) return of({ cash: true, upi: true, debitCard: true, creditCard: false });
      if (url.endsWith('/corrections')) return of([]);
      throw Error('Unexpected request ' + url);
    };
    post = jasmine.createSpy('post').and.callFake((url, body, options) => {
      expect(url).toContain('/bills/' + id + '/payments');
      expect(options.headers['X-Outlet-Id']).toBe(scope.outletId);
      expect(body.expectedVersion).toBe(ledger.version);
      const remaining = ledger.remainingMinor - body.amountMinor;
      const payment: Payment = {
        billId: id, id: crypto.randomUUID(), operationId: body.operationId,
        amountMinor: body.amountMinor, method: ['cash','upi','debit_card'].indexOf(body.method),
        resultingBillVersion: ledger.version + 1, remainingMinor: remaining,
        cashTenderedMinor: body.cashTenderedMinor,
        changeMinor: body.method === 'cash' ? body.cashTenderedMinor - body.amountMinor : 0,
        recordedBy: scope.userId, recordedAt: '2026-12-14T10:30:00Z'
      };
      ledger = { ...ledger, version: ledger.version + 1, paidMinor: total - remaining,
        remainingMinor: remaining, status: remaining ? 'partially_paid' : 'paid',
        payments: [...ledger.payments, payment] };
      return lostResponse ? throwError(() => new Error('Lost response')) : of(payment);
    });
    TestBed.configureTestingModule({
      imports: [CheckoutComponent], providers: [{ provide: HttpClient, useValue: { get, post } }]
    });
    fixture = TestBed.createComponent(CheckoutComponent);
    for (const [key,value] of Object.entries({ scope, orderId:bill.orderId, version:1,
      canCheckout:true, canCollect:true, posMode:true, canComplete:true, kitchenReady:true })) {
      fixture.componentRef.setInput(key,value);
    }
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    // Discovery mounts the payment panel, which then fetches the ledger and methods.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    fixture.detectChanges();
    panel = fixture.debugElement.query(By.directive(PaymentRecordingComponent)).componentInstance;
    expect(panel.eligible()).toBeTrue();
  });

  const issuanceKey = ['hos_bill_v1', scope.userId, scope.tenantId, scope.outletId, bill.orderId].join(':');
  afterEach(() => {
    localStorage.removeItem(storageKey);
    localStorage.removeItem(issuanceKey);
  });

  it('restores an issued invoice after completion without sending another issuance', async () => {
    localStorage.setItem(issuanceKey, JSON.stringify({
      operationId: crypto.randomUUID(), billId: id, previewFingerprint:'a'.repeat(64),
      preview: {orderId:bill.orderId, expectedOrderVersion:1, itemDiscounts:[], billDiscount:null}
    }));
    fixture.destroy();
    fixture = TestBed.createComponent(CheckoutComponent);
    for (const [name, value] of Object.entries({
      scope, orderId:bill.orderId, version:2, completed:true, posMode:true,
      canCheckout:false, canCollect:false, canComplete:false, kitchenReady:true
    })) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.bill()?.id).toBe(id);
    expect(fixture.nativeElement.textContent).toContain('Preview receipt');
    expect(fixture.nativeElement.textContent).not.toContain('Recover issued bill');
    expect(post).not.toHaveBeenCalled();
  });

  it('allocates every paise, even for small balances', () => {
    expect(equalShares(10000, 3)).toEqual([3334,3333,3333]);
    expect(equalShares(2, 3)).toEqual([]);
    for (let count = 2; count <= 12; count++) {
      const amounts = equalShares(1234567, count);
      expect(amounts.reduce((a,b) => a+b,0)).toBe(1234567);
      expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1);
    }
  });

  it('records cash, UPI and debit card individually and unlocks completion only after full payment', async () => {
    panel.selectShares(3);
    panel.choose('cash');
    panel.tender.set('50');
    expect(panel.change()).toBe(1666);
    for (const method of ['cash','upi','debit_card'] as const) {
      panel.choose(method);
      expect(panel.valid()).toBeTrue();
      expect(fixture.nativeElement.textContent).not.toContain('Review order completion');
      panel.beginReview();
      await panel.submit();
      fixture.detectChanges();
    }
    expect(post).toHaveBeenCalledTimes(3);
    expect(ledger.payments.map(p => p.amountMinor)).toEqual([3334,3333,3333]);
    expect(fixture.nativeElement.textContent).toContain('Paid in full');
    expect(fixture.nativeElement.textContent).toContain('Review order completion');
  });

  it('blocks overpayment, short cash and unreviewed requests', async () => {
    panel.choose('cash');
    panel.editAmount('100.01');
    expect(panel.valid()).toBeFalse();
    panel.editAmount('30');
    panel.tender.set('29.99');
    expect(panel.valid()).toBeFalse();
    panel.exactCash();
    await panel.submit();
    expect(post).not.toHaveBeenCalled();
  });

  it('pauses background workspace reloads while a split or review is active', () => {
    panel.selectShares(3);
    expect(fixture.componentInstance.pauseRefresh()).toBeTrue();
    panel.choose('upi');
    panel.beginReview();
    expect(fixture.componentInstance.pauseRefresh()).toBeTrue();
  });

  it('prints both paper widths from the verified snapshot without creating payments', async () => {
    const preview: BillReceiptComponent = fixture.debugElement.query(By.directive(BillReceiptComponent)).componentInstance;
    await preview.load();
    const open = spyOn(window, 'open');
    for (const width of [58, 80]) {
      const document = window.document.implementation.createHTMLDocument();
      const print = jasmine.createSpy('print');
      open.and.returnValue({document, focus: () => {}, print} as unknown as Window);
      preview.width.set(width);
      preview.print();
      expect(print).toHaveBeenCalledTimes(1);
      expect(document.body.textContent).toContain('G-17');
      expect(document.body.textContent).toContain('₹100.00');
      expect(document.head.textContent).toContain('@page{size:' + width + 'mm ');
      expect(document.querySelector<HTMLElement>('.bill')!.style.width).toBe(width === 58 ? '48mm' : '72mm');
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('recovers from an interrupted response without taking the payment twice', async () => {
    lostResponse = true;
    panel.choose('upi');
    panel.beginReview();
    await Promise.all([panel.submit(),panel.submit()]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(panel.attempt()).toBeNull();
    expect(panel.ledger()?.remainingMinor).toBe(0);
  });

  it('invalidates a receipt when a second payment leaves a partial balance', async () => {
    panel.selectShares(3);
    panel.choose('upi');
    panel.beginReview();
    await panel.submit();
    fixture.detectChanges();
    const preview: BillReceiptComponent = fixture.debugElement.query(By.directive(BillReceiptComponent)).componentInstance;
    await preview.load();
    expect(preview.receipt()?.paidMinor).toBe(3334);
    panel.choose('upi');
    panel.beginReview();
    await panel.submit();
    fixture.detectChanges();
    expect(ledger.status).toBe('partially_paid');
    expect(preview.receipt()).toBeNull();
    expect(validReceipt(receipt(), id, total)).toBeTrue();
    expect(validReceipt({ ...receipt(), paperWidth: 58 }, id, total)).toBeTrue();
    expect(validReceipt({ ...receipt(), paidMinor: total }, id, total)).toBeFalse();
    const invalid = ledger.payments.map(p => ({...p, remainingMinor: 0}));
    expect(validLedger({...ledger, payments: invalid}, id, total)).toBeFalse();
  });

  it('requires accepting a new total when the pay sheet version changed elsewhere', async () => {
    panel.selectShares(3);
    panel.choose('upi');
    panel.beginReview();
    await panel.submit();
    fixture.detectChanges();
    ledger = { ...ledger, version: ledger.version + 1 };
    await panel.refresh();
    fixture.detectChanges();
    expect(panel.staleTotal()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Accept new total');
    panel.acceptNewTotal();
    fixture.detectChanges();
    expect(panel.staleTotal()).toBeFalse();
  });
});

describe('Checkout stale preview', () => {
  it('asks to accept the new total when the order version changes after preview', async () => {
    const orderId = crypto.randomUUID();
    const scope = { tenantId: 'brand', outletId: 'garden', userId: crypto.randomUUID() };
    const totals = {
      subtotalMinor: 10000, taxMinor: 0, taxableMinor: 10000, discountMinor: 0,
      serviceMinor: 0, roundingMinor: 0, totalMinor: 10000
    };
    const lines = [{
      orderItemId: crypto.randomUUID(), itemName: 'Lassi', variantName: null, quantity: 1,
      unitMinor: 10000, grossMinor: 10000, itemDiscountMinor: 0, billDiscountMinor: 0, modifierMinor: 0,
      serviceMinor: 0, taxableMinor: 10000, taxMinor: 0, totalMinor: 10000, taxComponents: [],
      modifiers: [], policy: { priceMode: 0, treatment: 0 }
    }];
    const get = (url: string) => {
      if (url.endsWith('/bill')) return throwError(() => new HttpErrorResponse({ status: 404 }));
      throw Error('Unexpected request ' + url);
    };
    const post = jasmine.createSpy('post').and.callFake((url: string) => {
      expect(url).toContain('/preview');
      return of({ orderId, orderVersion: 1, currency: 'INR', previewFingerprint: 'a'.repeat(64), totals, lines });
    });
    TestBed.configureTestingModule({
      imports: [CheckoutComponent], providers: [{ provide: HttpClient, useValue: { get, post } }]
    });
    const fixture = TestBed.createComponent(CheckoutComponent);
    for (const [key, value] of Object.entries({
      scope, orderId, version: 1, canCheckout: true, canCollect: true, posMode: true, canComplete: true, kitchenReady: true
    })) fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    fixture.detectChanges();
    await fixture.componentInstance.loadPreview();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Review bill issuance');
    fixture.componentRef.setInput('version', 2);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Accept new total');
    expect(fixture.nativeElement.textContent).not.toContain('Confirm bill issuance');
  });
});
