import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';
import { PermissionService } from '../../core/auth/permission.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { reportCsv, SalesReportsComponent, salesReportFailure, validRange, validSalesReport, type SalesReport } from './sales-reports.component';

const sample = (): SalesReport => ({
  from: '2026-12-22', to: '2026-12-22', outletId: 'o',
  settledBillCount: 1, settledBillTotalMinor: 36500, settledLineTotalMinor: 36540, settledRoundingMinor: -40,
  issuedBillCount: 3, issuedTaxableMinor: 54800, issuedTaxMinor: 2740, issuedRoundingMinor: -40, issuedTotalMinor: 57500,
  discountMinor: 1200, discountedBillCount: 1,
  items: [
    { name: 'Dal Makhani', variantName: null, quantity: 1, taxableMinor: 24000, taxMinor: 1200, amountMinor: 25200 },
    { name: 'Butter Naan', variantName: null, quantity: 2, taxableMinor: 10800, taxMinor: 540, amountMinor: 11340 }
  ],
  categories: [{ name: 'Mains', quantity: 3, amountMinor: 36540 }],
  gst: [{ rateBps: 500, taxableMinor: 54800, cgstMinor: 1370, sgstMinor: 1370, igstMinor: 0, taxMinor: 2740 }],
  gstCgstMinor: 1370, gstSgstMinor: 1370, gstIgstMinor: 0,
  payments: [{ method: 'cash', count: 1, amountMinor: 20000 }, { method: 'upi', count: 1, amountMinor: 16500 }],
  paymentTotalMinor: 36500, dueCollectedMinor: 0, dueCollectedCount: 0,
  corrections: [{ kind: 'void', count: 1, amountMinor: 500 }], correctionsReady: true, duesReady: true,
  waiters: [{ name: 'Unassigned', count: 1, amountMinor: 36500 }],
  channels: [{ name: 'In-house', count: 1, amountMinor: 36500 }],
  tagDiscounts: [{ name: 'VIP', count: 1, amountMinor: 700 }]
});

describe('Sales report helpers', () => {
  it('rejects an inverted date range and accepts a single IST day', () => {
    expect(validRange('2026-12-22', '2026-12-21')).toContain('end date');
    expect(validRange('2026-12-22', '2026-12-22')).toBeNull();
  });

  it('accepts a report whose item, category, GST and payment totals reconcile', () => {
    expect(validSalesReport(sample())).toBeTrue();
    expect(validSalesReport({ ...sample(), settledBillTotalMinor: 1 })).toBeFalse();
  });

  it('builds CSV for each report, including Due Amount labels', () => {
    const report = sample();
    expect(reportCsv('items', report)).toContain('Butter Naan');
    expect(reportCsv('categories', report)).toContain('Mains');
    expect(reportCsv('gst', report)).toContain('CGST');
    expect(reportCsv('payments', report)).toContain('Due Amount collected');
    expect(reportCsv('adjustments', report)).toContain('void');
    expect(reportCsv('adjustments', report)).toContain('Of which VIP customers');
    expect(reportCsv('adjustments', { ...report, tagDiscounts: undefined })).not.toContain('Of which');
    expect(reportCsv('adjustments', { ...report, pointsDiscountCount: 2, pointsDiscountMinor: 18000 })).toContain('Of which loyalty points');
    const returned = { ...report, returns: { count: 2, taxableMinor: 12000, taxMinor: 600, roundingMinor: 0, totalMinor: 12600, gst: [{ rateBps: 500, taxableMinor: 12000, cgstMinor: 300, sgstMinor: 300, igstMinor: 0, taxMinor: 600 }] } };
    expect(reportCsv('adjustments', returned)).toContain('"Sales return","2","126.00"');
    expect(reportCsv('gst', returned)).toContain('"Credit notes 5%","-120.00","-3.00","-3.00","0.00","-6.00"');
    expect(reportCsv('gst', report)).not.toContain('Credit notes');
    expect(reportCsv('adjustments', { ...report, freeBills: [{ reason: 'owner_guest', count: 2, worthMinor: 24000 }] })).toContain('"Free bill: Owner\'s guest","2","240.00"');
    expect(reportCsv('adjustments', report)).not.toContain('Free bill');
    expect(reportCsv('waiters', report)).toContain('Unassigned');
    expect(reportCsv('channels', report)).toContain('In-house');
  });

  it('explains access and schema failures in plain words', () => {
    expect(salesReportFailure(new HttpErrorResponse({ status: 403 })).message).toBe("You don't have access to this outlet's reports.");
    expect(salesReportFailure(new HttpErrorResponse({
      status: 503, error: { errorCode: 'schema_unavailable', detail: 'Reports need a database update.' }
    })).message).toBe('Reports need a database update.');
  });
});

describe('Sales reports screen', () => {
  let fixture: ComponentFixture<SalesReportsComponent>;
  let http: HttpTestingController;
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const settle = async () => { await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); };

  async function open(permissions = ['tenant:read', 'reports:read', 'billing:read']) {
    TestBed.configureTestingModule({
      imports: [SalesReportsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: TenantService, useValue: { activeTenantId: signal('t'), activeTenant: signal({ role: 'admin' }) } },
        { provide: OutletSelectionService, useValue: { selected: signal({ id: 'o', tenantId: 't', name: 'Main hall', isActive: true }) } },
        { provide: PermissionService, useValue: { hasAllPermissions: (needed: string[]) => needed.every(p => permissions.includes(p)) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SalesReportsComponent);
    fixture.detectChanges();
    await settle();
  }

  afterEach(() => http.verify());

  it('loads the outlet range and shows item, category, GST, payment and correction totals', async () => {
    await open();
    const first = http.expectOne(r => r.method === 'GET' && r.url.endsWith('/tenants/current/reports/sales'));
    expect(first.request.headers.get('X-Outlet-Id')).toBe('o');
    expect(first.request.context.get(SKIP_UNAUTHORIZED_REDIRECT)).toBeTrue();
    first.flush({ report: sample() });
    await settle();
    expect(text()).toContain('Dal Makhani');
    expect(text()).toContain('Settled sales');

    const click = (label: string) => [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(b => b.textContent?.trim() === label)!.click();
    click('Category-wise'); fixture.detectChanges();
    expect(text()).toContain('Mains');
    click('GST summary'); fixture.detectChanges();
    expect(text()).toContain('CGST');
    click('Payments'); fixture.detectChanges();
    expect(text()).toContain('UPI');
    expect(text()).toContain('Due Amount collected');
    click('Discounts, voids and refunds'); fixture.detectChanges();
    expect(text()).toContain('void');
    expect(text()).toContain('Discount');
    expect(text()).toContain('Of which VIP customers');
    click('Channel sales'); fixture.detectChanges();
    expect(text()).toContain('In-house');
  });

  it('does not request reports without reporting access', async () => {
    await open(['tenant:read', 'billing:read']);
    http.expectNone(r => r.url.endsWith('/tenants/current/reports/sales'));
    expect(text()).toContain('Reports need reporting and billing access.');
  });
});
