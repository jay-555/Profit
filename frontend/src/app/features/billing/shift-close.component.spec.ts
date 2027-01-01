import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { countedMinor, ShiftCloseComponent, shiftCloseFailure } from './shift-close.component';

describe('Shift close cash count', () => {
  it('converts a counted drawer to paise and rejects incomplete amounts', () => {
    expect(countedMinor('98.00')).toBe(9800);
    expect(countedMinor('0')).toBe(0);
    expect(countedMinor('98.001')).toBeNull();
    expect(countedMinor('-1')).toBeNull();
  });
});

describe('Shift close failure messages', () => {
  it('keeps a support reference out of the main 500 message', () => {
    const failure = shiftCloseFailure(new HttpErrorResponse({
      status: 500,
      error: { errorCode: 'unexpected_error', detail: 'Something went wrong on our end. Please try again.', traceId: '00-abc' }
    }));
    expect(failure.message).toBe('Shift close could not be loaded. Tap Retry.');
    expect(failure.message).not.toContain('00-abc');
    expect(failure.supportRef).toBe('00-abc');
  });

  it('explains missing schema, access, and offline failures in plain words', () => {
    expect(shiftCloseFailure(new HttpErrorResponse({
      status: 503, error: { errorCode: 'schema_unavailable', detail: 'Shift close needs a database update.', traceId: 't-schema' }
    })).message).toBe('Shift close needs a database update.');
    expect(shiftCloseFailure(new HttpErrorResponse({
      status: 403, error: { detail: 'You do not have permission to perform this action.' }
    })).message).toBe("You don't have access to this outlet's close.");
    expect(shiftCloseFailure(new HttpErrorResponse({ status: 0 })).message)
      .toBe('Shift close is offline. Check the connection, then tap Retry.');
  });
});

describe('Shift close screen', () => {
  let fixture: ComponentFixture<ShiftCloseComponent>;
  let http: HttpTestingController;
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const el = <T extends HTMLElement>(sel: string) => (fixture.nativeElement as HTMLElement).querySelector(sel) as T | null;
  const settle = async () => { await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); };

  const main = { id: 'o', tenantId: 't', name: 'Main', isActive: true };
  const selected = signal(main);

  async function open() {
    selected.set(main);
    TestBed.configureTestingModule({
      imports: [ShiftCloseComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: TenantService, useValue: { activeTenantId: signal('t') } },
        { provide: OutletSelectionService, useValue: { selected } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ShiftCloseComponent);
    fixture.detectChanges();
    await settle();
  }

  afterEach(() => http.verify());

  it('resets cash on outlet change and ignores the previous outlet response', async () => {
    await open();
    const old = http.expectOne(r => r.headers.get('X-Outlet-Id') === 'o');
    const page = fixture.componentInstance;
    page.counted.set('500');
    selected.set({ ...main, id: 'roof', name: 'Rooftop' });
    fixture.detectChanges();
    const next = http.expectOne(r => r.headers.get('X-Outlet-Id') === 'roof');
    expect(next.request.params.has('cashCountedMinor')).toBeFalse();
    expect(page.counted()).toBe('');
    const report = { tenders: [], exceptions: [], items: [], cashExpectedMinor: 99900 };
    next.flush({ report });
    await settle();
    old.flush({ report: { ...report, cashExpectedMinor: 123400 } });
    await settle();
    expect(page.report()?.cashExpectedMinor).toBe(99900);
    selected.set({ ...main, isActive: false });
    fixture.detectChanges();
    expect(page.report()).toBeNull();
  });

  it('loads the outlet day and shows cash expected and variance after a count', async () => {
    await open();
    const first = http.expectOne(r => r.method === 'GET' && r.url.endsWith('/tenants/current/reports/shift-close'));
    expect(first.request.headers.get('X-Outlet-Id')).toBe('o');
    expect(first.request.context.get(SKIP_UNAUTHORIZED_REDIRECT)).toBeTrue();
    first.flush({
      report: {
        tenderTotalMinor: 12500, tenders: [{ method: 'cash', amountMinor: 12500, count: 1 }],
        cashExpectedMinor: 12500, cashCountedMinor: null, cashVarianceMinor: null, openChecks: 0,
        exceptions: [], items: [{ name: 'Tea', quantity: 1, totalMinor: 12500 }], correctionsReady: true
      }
    });
    await settle();
    expect(text()).toContain('Cash expected');
    expect(text()).toContain('Tea');

    const counted = el<HTMLInputElement>('label:nth-of-type(2) input')!;
    counted.value = '98.00';
    counted.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    el<HTMLButtonElement>('button[type="button"]:not([disabled])')!.click();
    await settle();
    const countedReq = http.expectOne(r => r.method === 'GET' && r.url.endsWith('/tenants/current/reports/shift-close'));
    expect(countedReq.request.params.get('cashCountedMinor')).toBe('9800');
    countedReq.flush({
      report: {
        tenderTotalMinor: 12500, tenders: [{ method: 'cash', amountMinor: 12500, count: 1 }],
        cashExpectedMinor: 12500, cashCountedMinor: 9800, cashVarianceMinor: -2700, openChecks: 0,
        exceptions: [], items: [{ name: 'Tea', quantity: 1, totalMinor: 12500 }], correctionsReady: true
      }
    });
    await settle();
    expect(text()).toContain('Cash variance');
  });

  it('names each payment type and shows the tips charged with it', async () => {
    await open();
    http.expectOne(r => r.url.endsWith('/reports/shift-close')).flush({ report: {
      tenderTotalMinor: 60000, cashExpectedMinor: 20000, cashCountedMinor: null, cashVarianceMinor: null, openChecks: 0, exceptions: [], items: [], correctionsReady: true,
      tenders: [{ method: 'cash', amountMinor: 20000, count: 1, tipMinor: 0 }, { method: 'credit_card', amountMinor: 30000, count: 1, tipMinor: 1500 }, { method: 'other: Paytm wallet', amountMinor: 10000, count: 2 }],
    } });
    await settle();
    expect(text()).toContain('Cash · 1 · ₹200.00');
    expect(text()).toContain('Credit card · 1 · ₹300.00 · Tips ₹15.00 · Charged in all ₹315.00');
    expect(text()).toContain('Other: Paytm wallet · 2 · ₹100.00');
  });

  it('shows a plain error, a Retry button, and the support reference as secondary text', async () => {
    await open();
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/tenants/current/reports/shift-close'))
      .flush({ errorCode: 'unexpected_error', detail: 'Something went wrong on our end. Please try again.', traceId: '00-shift' },
        { status: 500, statusText: 'Server Error' });
    await settle();
    expect(text()).toContain('Shift close could not be loaded. Tap Retry.');
    expect(text()).not.toContain('The server could not complete this request');
    expect(el('[role="alert"] button')!.textContent).toContain('Retry');
    const note = el('.book-note');
    expect(note?.textContent).toContain('Support reference 00-shift');
    el<HTMLButtonElement>('[role="alert"] button')!.click();
    await settle();
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/tenants/current/reports/shift-close'))
      .flush({
        report: {
          tenderTotalMinor: 0, tenders: [], cashExpectedMinor: 0, cashCountedMinor: null, cashVarianceMinor: null,
          openChecks: 0, exceptions: [], items: [], correctionsReady: true
        }
      });
    await settle();
    expect(text()).toContain('No settled items for this date.');
  });
});
