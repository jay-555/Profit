import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { CustomerProfile, CustomersService } from '../../core/tenant/customers.service';
import { CustomersComponent } from './customers.component';
import { CustomerProfileComponent } from './customer-profile.component';

const id = '11111111-1111-4111-8111-111111111111';
const outletA = '22222222-2222-4222-8222-222222222222';
const outletB = '33333333-3333-4333-8333-333333333333';
const billA = '44444444-4444-4444-8444-444444444444';
const billB = '55555555-5555-4555-8555-555555555555';
const profile = (over: Partial<CustomerProfile> = {}): CustomerProfile => ({
  id, phone: '+919876543210', name: 'Asha', email: null, birthday: null, anniversary: null, createdAt: '2026-01-01T00:00:00Z',
  version: 1, visits: 3, bills: 2, spendMinor: 120000, averageBillMinor: 60000, firstVisitAt: '2026-01-01T10:00:00Z',
  lastVisitAt: '2026-12-01T10:00:00Z', topDishes: [{ name: 'Paneer tikka', quantity: 4 }], ...over
});

function setup(granted: string[], service: Partial<Record<keyof CustomersService, jasmine.Spy>>) {
  const perms = new Set(granted);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ customerId: id })) } },
      { provide: PermissionService, useValue: { hasPermission: (p: string) => perms.has(p) } },
      { provide: TenantService, useValue: { activeTenantId: () => 'tenant-1' } },
      { provide: AuthService, useValue: { user: () => ({ id: 'user-1' }) } },
      { provide: OutletSelectionService, useValue: { selected: signal({ id: outletA, tenantId: 'tenant-1', isActive: true, name: 'Main' }) } },
      { provide: CustomersService, useValue: service }
    ]
  });
}
async function settle(fixture: { whenStable(): Promise<unknown>; detectChanges(): void }) {
  fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
}

describe('CustomersComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('lists customers with masked phones and links to the profile', async () => {
    const list = jasmine.createSpy('list').and.resolveTo({ customers: [{ id, name: 'Asha', phone: '••••3210', visits: 3, spendMinor: 120000, lastVisitAt: null }], offset: 0, limit: 25, hasMore: false });
    setup(['customers:read'], { list });
    const fixture = TestBed.createComponent(CustomersComponent);
    await settle(fixture);
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Asha');
    expect(text).toContain('••••3210');
    expect(fixture.nativeElement.querySelector('a[href="/customers/' + id + '"]')).toBeTruthy();
    expect(list).toHaveBeenCalledWith({ tenantId: 'tenant-1', outletId: outletA }, '', 0, 25);
  });

  it('refuses a two digit search without calling the server', async () => {
    const list = jasmine.createSpy('list').and.resolveTo({ customers: [], offset: 0, limit: 25, hasMore: false });
    setup(['customers:read'], { list });
    const fixture = TestBed.createComponent(CustomersComponent);
    await settle(fixture);
    list.calls.reset();
    fixture.componentInstance.draft.set('98');
    fixture.componentInstance.search();
    expect(list).not.toHaveBeenCalled();
    expect(fixture.componentInstance.queryError()).toContain('3 digits');
  });

  it('explains when the database update is missing', async () => {
    setup(['customers:read'], { list: jasmine.createSpy('list').and.rejectWith(new HttpErrorResponse({ status: 503 })) });
    const fixture = TestBed.createComponent(CustomersComponent);
    await settle(fixture);
    expect(fixture.componentInstance.error()).toContain('database update');
  });
});

describe('CustomerProfileComponent', () => {
  afterEach(() => TestBed.resetTestingModule());
  const bills = () => jasmine.createSpy('bills').and.resolveTo({ bills: [
    { billId: billA, billNumber: 'MAIN/1', outletId: outletA, outletName: 'Main', issuedAt: '2026-12-01T10:00:00Z', totalMinor: 60000, status: 'paid' },
    { billId: billB, billNumber: 'MALL/1', outletId: outletB, outletName: 'Mall', issuedAt: '2026-11-01T10:00:00Z', totalMinor: 60000, status: 'issued' }
  ], offset: 0, limit: 20, hasMore: false });

  it('shows stats and top dishes, and opens only bills of the selected outlet', async () => {
    setup(['customers:read', 'billing:read'], { profile: jasmine.createSpy('profile').and.resolveTo(profile()), bills: bills() });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Paneer tikka');
    expect(el.textContent).toContain('1,200.00');
    expect(el.querySelector(`a[href="/billing/history/${billA}?outlet=${outletA}"]`)).toBeTruthy();
    expect(el.querySelector(`a[href*="${billB}"]`)).toBeNull();
    expect(el.textContent).toContain('switch outlet to open');
    expect([...el.querySelectorAll('button')].some(b => b.textContent?.includes('Edit details'))).toBeFalse();
  });

  it('saves edits with the version and reloads after a conflict', async () => {
    const profileSpy = jasmine.createSpy('profile').and.returnValues(Promise.resolve(profile()), Promise.resolve(profile({ version: 2, name: 'Asha K' })));
    const update = jasmine.createSpy('update').and.rejectWith(new HttpErrorResponse({ status: 409 }));
    setup(['customers:read', 'customers:manage'], { profile: profileSpy, bills: bills(), update });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    const c = fixture.componentInstance;
    c.startEdit();
    c.edit('email', 'asha@example.com');
    await c.save();
    expect(update).toHaveBeenCalledWith({ tenantId: 'tenant-1', outletId: outletA }, id, jasmine.objectContaining({ email: 'asha@example.com' }), 1);
    expect(c.saveError()).toContain('Someone else changed');
    expect(c.profile()?.version).toBe(2);
    expect(c.form().name).toBe('Asha K');
    expect(c.saving()).toBeFalse();
    update.and.resolveTo(profile({ version: 3, name: 'Asha K' }));
    await c.save();
    expect(update.calls.mostRecent().args[3]).toBe(2);
    expect(c.editing()).toBeFalse();
    expect(c.saved()).toBeTrue();
  });
});
