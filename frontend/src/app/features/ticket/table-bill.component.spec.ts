import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { TableBillComponent } from './table-bill.component';

const scope = { tenantId: 't', outletId: 'o', userId: 'u' };
const url = (tail: string) => (r: { url: string }) => r.url.endsWith(tail);

describe('Table bill step', () => {
  let fixture: ComponentFixture<TableBillComponent>;
  let http: HttpTestingController;
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const button = (label: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button, a')).find(b => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const settle = async () => { await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); };

  async function open(pending = 0) {
    TestBed.configureTestingModule({
      imports: [TableBillComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: PermissionService, useValue: { hasPermission: () => true, permissions: () => ['payments:collect', 'billing:settle'] } }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TableBillComponent);
    fixture.componentRef.setInput('scope', scope);
    fixture.componentRef.setInput('session', 's1');
    fixture.componentRef.setInput('pendingItems', pending);
    fixture.detectChanges();
    await Promise.resolve();
    return fixture.componentInstance.ready;
  }
  afterEach(() => http.verify());

  it('starts checking the table as soon as it is shown, and shows an error instead of waiting forever', async () => {
    const done = open();
    http.expectOne(url('/billing/sessions/s1/bill-request')).flush(null, { status: 503, statusText: 'Unavailable' });
    await done; await settle();
    expect(fixture.componentInstance.stage()).toBe('error');
    expect(text()).toContain('not switched on');
    expect(text()).not.toContain('Checking the table');
    expect(button('Try again')).toBeTruthy();
  });

  it('sends a table opened the old way to the classic checkout', async () => {
    const done = open();
    http.expectOne(url('/billing/sessions/s1/bill-request')).flush(null, { status: 404, statusText: 'Not Found' });
    await done; await settle();
    expect(text()).toContain('one KOT at a time');
    expect(text()).toContain('Open classic checkout');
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
    expect(text()).toContain('1 × Dal Makhani');
    expect(text()).toContain('can no longer be added or cancelled');
    button('Issue bill')!.click();
    await settle();
    const issue = http.expectOne(url('/issue'));
    expect(issue.request.body).toEqual(jasmine.objectContaining({ requestId: 'rq1', previewFingerprint: 'fp' }));
    issue.flush({ billId: 'b1', totals: { totalMinor: 108150, taxableMinor: 103000, taxMinor: 5150, roundingMinor: 0 }, lines: [], requestId: 'rq1', revision: 'REV', previewFingerprint: 'fp' });
    await settle();
    expect(fixture.componentInstance.stage()).toBe('pay');
    expect(fixture.componentInstance.billId()).toBe('b1');
    http.match(r => r.url.includes('/bills/b1/')).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
    http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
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
    http.match(() => true).forEach(r => r.flush({}, { status: 500, statusText: 'x' }));
  });
});
