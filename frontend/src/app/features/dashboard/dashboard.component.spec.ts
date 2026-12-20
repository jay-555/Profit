import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DashboardComponent } from './dashboard.component';

describe('DashboardComponent', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  const selected = signal<{ tenantId: string; name: string } | null>(null);
  const tenantId = signal('tenant-1');

  beforeEach(async () => {
    tenantId.set('tenant-1');
    selected.set({ tenantId: 'tenant-1', name: 'Main hall' });
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideRouter([]),
        { provide: TenantService, useValue: { activeTenant: () => null, activeTenantId: tenantId } },
        { provide: OutletSelectionService, useValue: { selected } },
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('names the outlet and does not invent revenue or ticket counts', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Main hall');
    expect(text).toContain('requires reporting and billing access');
    expect(text).not.toContain('No open orders');
    expect(text).not.toContain('₹');
    expect(text).not.toMatch(/\d/);
  });

  it('updates the outlet name when selection changes', () => {
    selected.set({ tenantId: 'tenant-1', name: 'Terrace' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Terrace');
    expect(fixture.nativeElement.textContent).not.toContain('Main hall');
  });

  it('does not display an outlet belonging to another tenant', () => {
    tenantId.set('tenant-2');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('This restaurant');
    expect(fixture.nativeElement.textContent).not.toContain('Main hall');
  });

  it('uses the fallback when no outlet is selected', () => {
    selected.set(null);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('This restaurant');
  });
});

describe('Dashboard outlet isolation', () => {
  const selected = signal<{ id: string; tenantId: string; name: string } | null>(null);
  const activePermissions = signal<string[]>([]);
  let fixture: ComponentFixture<DashboardComponent>;
  let http: HttpTestingController;
  const summaryUrl = (request: { url: string }) => request.url.endsWith('/dashboard/summary');

  beforeEach(() => {
    selected.set({ id: 'a', tenantId: 'restaurant', name: 'Garden' });
    activePermissions.set(['tenant:read', 'billing:read', 'reports:read']);
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: TenantService, useValue: {
          activeTenantId: () => 'restaurant', activeTenant: () => ({ role: 'manager' }), activePermissions
        } },
        { provide: OutletSelectionService, useValue: { selected, loading: signal(false) } }
      ]
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  it('cancels old requests and clears figures on revocation', () => {
    const first = http.expectOne(summaryUrl);
    expect(first.request.headers.get('X-Outlet-Id')).toBe('a');
    selected.set({ id: 'b', tenantId: 'restaurant', name: 'Terrace' });
    fixture.detectChanges();
    expect(first.cancelled).toBeTrue();
    const second = http.expectOne(summaryUrl);
    expect(second.request.headers.get('X-Outlet-Id')).toBe('b');
    second.flush({ outletId: 'b', grossRevenueMinor: 80000, ticketCount: 1, liveTickets: [],
      hourlyPace: [], tenderMix: [{ method: 'cash', amountMinor: 25000, paymentCount: 1 }] });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('800.00');
    expect(fixture.nativeElement.textContent).toContain('250.00');
    activePermissions.set(['tenant:read']);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('800.00');
    http.expectNone(summaryUrl);
  });

  it('does not request a consolidated report after losing selection', () => {
    const pending = http.expectOne(summaryUrl);
    selected.set(null);
    fixture.detectChanges();
    expect(pending.cancelled).toBeTrue();
    fixture.componentInstance.refresh();
    fixture.detectChanges();
    http.expectNone(summaryUrl);
  });

  it('does not request a summary before an outlet is selected', () => {
    http.expectOne(summaryUrl).flush({ outletId: 'a' });
    selected.set(null);
    fixture.detectChanges();
    const empty = TestBed.createComponent(DashboardComponent);
    empty.detectChanges();
    http.expectNone(summaryUrl);
    expect(empty.componentInstance.summary()).toBeNull();
  });

  it('rejects mismatched outlet responses', () => {
    http.expectOne(summaryUrl).flush({ outletId: 'other' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('The outlet changed');
    expect(fixture.nativeElement.textContent).not.toContain('No bills issued');
  });
});
