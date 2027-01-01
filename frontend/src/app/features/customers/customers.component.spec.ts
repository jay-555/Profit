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
import { CustomerTagsComponent, readTagDiscount, tagDiscountText } from './customer-tags.component';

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
      { provide: CustomersService, useValue: { points: async () => ({ ready: false, enabled: false, balance: 0, entries: [], offset: 0, limit: 10, hasMore: false }), ...service } }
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
    expect(list).toHaveBeenCalledWith({ tenantId: 'tenant-1', outletId: outletA }, '', 0, 25, '');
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

describe('Customer tags and notes', () => {
  afterEach(() => TestBed.resetTestingModule());
  const vip = { id: '66666666-6666-4666-8666-666666666666', name: 'VIP', kind: 'vip' as const };
  const nuts = { id: '77777777-7777-4777-8777-777777777777', name: 'Nuts', kind: 'allergy' as const };
  const noBills = () => jasmine.createSpy('bills').and.resolveTo({ bills: [], offset: 0, limit: 20, hasMore: false });

  it('shows tags, notes and the allergy note on the profile', async () => {
    setup(['customers:read'], {
      profile: jasmine.createSpy('profile').and.resolveTo(profile({ tags: [vip], notes: 'Window table', allergyNote: 'Peanuts' })),
      bills: noBills()
    });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Allergy: Peanuts');
    expect(text).toContain('Window table');
    expect(fixture.nativeElement.querySelector('.ctag[data-kind="vip"]')?.textContent).toContain('VIP');
    expect(text).not.toContain('Edit tags');
  });

  it('saves the chosen tags with the version and caps the count', async () => {
    const setTags = jasmine.createSpy('setTags').and.resolveTo(profile({ version: 2, tags: [vip, nuts] }));
    setup(['customers:read', 'customers:manage'], {
      profile: jasmine.createSpy('profile').and.resolveTo(profile({ tags: [vip] })), bills: noBills(), setTags,
      tags: jasmine.createSpy('tags').and.resolveTo([{ ...vip, customers: 1 }, { ...nuts, customers: 0 }])
    });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    const c = fixture.componentInstance;
    c.startTags();
    expect(c.picked()).toEqual([vip.id]);
    c.toggleTag(nuts.id, true);
    await c.saveTags();
    expect(setTags).toHaveBeenCalledWith({ tenantId: 'tenant-1', outletId: outletA }, id, [vip.id, nuts.id], 1);
    expect(c.profile()?.tags?.length).toBe(2);
    expect(c.pickingTags()).toBeFalse();
    c.startTags();
    c.picked.set(Array.from({ length: 10 }, (_, i) => String(i)));
    c.toggleTag('extra', true);
    expect(c.picked().length).toBe(10);
    expect(c.tagError()).toContain('10');
  });

  it('sends notes and the allergy note with an edit', async () => {
    const update = jasmine.createSpy('update').and.resolveTo(profile({ version: 2, allergyNote: 'Peanuts' }));
    setup(['customers:read', 'customers:manage'], { profile: jasmine.createSpy('profile').and.resolveTo(profile()), bills: noBills(), update, tags: jasmine.createSpy('tags').and.resolveTo([]) });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    const c = fixture.componentInstance;
    c.startEdit();
    c.edit('allergyNote', 'Peanuts');
    c.edit('notes', 'Window table');
    await c.save();
    expect(update.calls.mostRecent().args[2]).toEqual(jasmine.objectContaining({ allergyNote: 'Peanuts', notes: 'Window table' }));
  });

  it('saves GST details from the profile, and hides them until the server supports them', async () => {
    const business = { gstin: '27AAPFU0939F1ZV', name: 'Asha Traders', address: '12 MG Road, Pune' };
    const setBusiness = jasmine.createSpy('setBusiness').and.resolveTo(profile({ version: 2, business }));
    const read = jasmine.createSpy('profile').and.resolveTo(profile({ business: { gstin: null, name: null, address: null } }));
    setup(['customers:read', 'customers:manage'], { profile: read, bills: noBills(), setBusiness, tags: jasmine.createSpy('tags').and.resolveTo([]) });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    const c = fixture.componentInstance;
    expect(fixture.nativeElement.textContent).toContain('Add GST details');
    c.startBusiness();
    await c.saveBusiness(business);
    expect(setBusiness).toHaveBeenCalledWith({ tenantId: 'tenant-1', outletId: outletA }, id, business, 1);
    await settle(fixture);
    expect(c.editingBusiness()).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('GSTIN 27AAPFU0939F1ZV');
    c.profile.set(profile());
    await settle(fixture);
    expect(fixture.nativeElement.textContent).not.toContain('GST details for bills');
  });

  it('reloads the customer when someone else changed it while GST details were typed', async () => {
    const read = jasmine.createSpy('profile').and.resolveTo(profile({ business: { gstin: null, name: null, address: null } }));
    const setBusiness = jasmine.createSpy('setBusiness').and.rejectWith(new HttpErrorResponse({ status: 409 }));
    setup(['customers:read', 'customers:manage'], { profile: read, bills: noBills(), setBusiness, tags: jasmine.createSpy('tags').and.resolveTo([]) });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    await fixture.componentInstance.saveBusiness({ gstin: '27AAPFU0939F1ZV', name: 'Asha Traders', address: '12 MG Road' });
    expect(fixture.componentInstance.businessError()).toContain('Someone else changed');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('lets the owner set a tag discount and explains a wrong one', async () => {
    const tag = { ...vip, customers: 2, discount: null, discountsReady: true };
    const setTagDiscount = jasmine.createSpy('setTagDiscount').and.resolveTo(tag);
    const tags = jasmine.createSpy('tags').and.resolveTo([tag]);
    setup(['customers:manage', 'tenant:manage'], { tags, setTagDiscount });
    const fixture = TestBed.createComponent(CustomerTagsComponent);
    await settle(fixture);
    const c = fixture.componentInstance;
    c.startDiscount(tag);
    c.editDiscount({ kind: 'percentage', amount: '120' });
    await c.saveDiscount();
    expect(setTagDiscount).not.toHaveBeenCalled();
    expect(c.discountError()).toContain('between');
    tags.and.resolveTo([{ ...tag, discount: { kind: 'percentage', value: 1000, minSubtotalMinor: 50000 } }]);
    c.editDiscount({ amount: '10', minimum: '500' });
    await c.saveDiscount();
    await settle(fixture);
    expect(setTagDiscount).toHaveBeenCalledWith({ tenantId: 'tenant-1', outletId: outletA }, vip.id, { kind: 'percentage', value: 1000, minSubtotalMinor: 50000 });
    expect(c.discount()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('10% off bills from ₹500');
  });

  it('hides tag discounts from managers and on servers without them', async () => {
    for (const [granted, discountsReady] of [[['customers:manage'], true], [['customers:manage', 'tenant:manage'], false]] as [string[], boolean][]) {
      setup(granted, { tags: jasmine.createSpy('tags').and.resolveTo([{ ...vip, customers: 0, discountsReady }]) });
      const fixture = TestBed.createComponent(CustomerTagsComponent);
      await settle(fixture);
      expect(fixture.nativeElement.querySelector('[aria-label="Discount for VIP"]')).toBeNull();
      TestBed.resetTestingModule();
    }
  });

  it('reads and describes tag discounts', () => {
    expect(readTagDiscount('', '', '')).toBeNull();
    expect(readTagDiscount('fixed', '50', '')).toEqual({ kind: 'fixed', value: 5000, minSubtotalMinor: 0 });
    expect(readTagDiscount('fixed', '50', 'abc')).toContain('minimum bill');
    expect(tagDiscountText({ kind: 'fixed', value: 5000, minSubtotalMinor: 0 })).toBe('₹50 off every bill');
  });

  it('filters the list by tag', async () => {
    const list = jasmine.createSpy('list').and.resolveTo({ customers: [], offset: 0, limit: 25, hasMore: false });
    setup(['customers:read'], { list, tags: jasmine.createSpy('tags').and.resolveTo([{ ...vip, customers: 3 }]) });
    const fixture = TestBed.createComponent(CustomersComponent);
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('VIP (3)');
    fixture.componentInstance.filterTag(vip.id);
    expect(list.calls.mostRecent().args).toEqual([{ tenantId: 'tenant-1', outletId: outletA }, '', 0, 25, vip.id]);
    fixture.componentInstance.filterTag('not-a-tag');
    expect(list.calls.mostRecent().args[4]).toBe('');
  });

  it('adds the suggested tags and asks before deleting one', async () => {
    let rows: unknown[] = [];
    const tags = jasmine.createSpy('tags').and.callFake(() => Promise.resolve(rows));
    const createTag = jasmine.createSpy('createTag').and.callFake((_: unknown, name: string, kind: string) => {
      rows = [...rows, { id: `00000000-0000-4000-8000-00000000000${rows.length}`, name, kind, customers: 0 }];
      return Promise.resolve(rows[rows.length - 1]);
    });
    const deleteTag = jasmine.createSpy('deleteTag').and.resolveTo(null);
    setup(['customers:read', 'customers:manage'], { tags, createTag, deleteTag });
    const fixture = TestBed.createComponent(CustomerTagsComponent);
    await settle(fixture);
    await fixture.componentInstance.addSuggested();
    expect(createTag.calls.allArgs().map(a => a[1])).toEqual(['VIP', 'Regular', 'Corporate', 'Allergy']);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.tag-row').length).toBe(4);
    const del = [...fixture.nativeElement.querySelectorAll('button')].find((b: HTMLButtonElement) => b.textContent?.trim() === 'Delete') as HTMLButtonElement;
    del.click(); fixture.detectChanges();
    expect(deleteTag).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Confirm delete');
  });
});

describe('Customer consent, export and erasure', () => {
  afterEach(() => TestBed.resetTestingModule());
  const noBills = () => jasmine.createSpy('bills').and.resolveTo({ bills: [], offset: 0, limit: 20, hasMore: false });

  it('records consent with the version', async () => {
    const setConsent = jasmine.createSpy('setConsent').and.resolveTo(profile({ version: 2, marketingConsent: true, consentAt: '2026-12-20T10:00:00Z', consentSource: 'profile' }));
    setup(['customers:read', 'customers:manage'], { profile: jasmine.createSpy('profile').and.resolveTo(profile()), bills: noBills(), setConsent, tags: jasmine.createSpy('tags').and.resolveTo([]) });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Has not agreed to offers');
    await fixture.componentInstance.setConsent(true);
    fixture.detectChanges();
    expect(setConsent).toHaveBeenCalledWith({ tenantId: 'tenant-1', outletId: outletA }, id, true, 1);
    expect(fixture.nativeElement.textContent).toContain('Agreed to receive offers');
  });

  it('erases only after the confirmation word, then shows the erased state', async () => {
    const erase = jasmine.createSpy('erase').and.resolveTo(profile({ version: 2, phone: null, name: null, erasedAt: '2026-12-20T10:00:00Z' }));
    setup(['customers:read', 'customers:manage', 'customers:erase'], { profile: jasmine.createSpy('profile').and.resolveTo(profile()), bills: noBills(), erase, tags: jasmine.createSpy('tags').and.resolveTo([]) });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    const c = fixture.componentInstance;
    c.startErase();
    c.eraseText.set('erase');
    await c.erase();
    expect(erase).not.toHaveBeenCalled();
    c.eraseText.set('ERASE');
    await c.erase();
    fixture.detectChanges();
    expect(erase).toHaveBeenCalledWith({ tenantId: 'tenant-1', outletId: outletA }, id, 1);
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Erased customer');
    expect(text).not.toContain('Edit details');
    expect(text).not.toContain('Erase this customer');
    expect(c.canManage()).toBeFalse();
  });

  it('shows the points balance and history, and pages through it', async () => {
    const entry = (points: number, kind: string, billNumber: string | null) => ({ kind, points, at: '2026-12-20T08:00:00Z', billNumber, outletName: billNumber ? 'Main' : null });
    const points = jasmine.createSpy('points').and.returnValues(
      Promise.resolve({ ready: true, enabled: true, balance: 6, entries: [entry(-2, 'taken_back', 'INV-7'), ...Array.from({ length: 9 }, () => entry(1, 'earned', 'INV-7'))], offset: 0, limit: 10, hasMore: true }),
      Promise.resolve({ ready: true, enabled: true, balance: 6, entries: [entry(8, 'earned', 'INV-6')], offset: 10, limit: 10, hasMore: false }));
    setup(['customers:read'], { profile: jasmine.createSpy('profile').and.resolveTo(profile()), bills: noBills(), points });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    const section = () => (fixture.nativeElement as HTMLElement).querySelector('[aria-label="Loyalty points"]')!.textContent!;
    expect(section()).toContain('6 points');
    expect(section()).toContain('Taken back after a void, comp or refund');
    expect(section()).toContain('INV-7 · Main');
    fixture.componentInstance.movePoints(1);
    await settle(fixture);
    expect(points).toHaveBeenCalledWith({ tenantId: 'tenant-1', outletId: outletA }, id, 10, 10);
    expect(section()).toContain('+8');
  });

  it('explains a balance below zero and points that are turned off', async () => {
    setup(['customers:read'], { profile: jasmine.createSpy('profile').and.resolveTo(profile()), bills: noBills(),
      points: jasmine.createSpy('points').and.resolveTo({ ready: true, enabled: false, balance: -20, entries: [], offset: 0, limit: 10, hasMore: false }) });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('-20 points');
    expect(text).toContain('A bill was refunded after its points were used');
    expect(text).toContain('Points are turned off');
  });

  it('hides points until the restaurant uses them, and reports a failed load without hiding the profile', async () => {
    setup(['customers:read'], { profile: jasmine.createSpy('profile').and.resolveTo(profile()), bills: noBills(),
      points: jasmine.createSpy('points').and.resolveTo({ ready: true, enabled: false, balance: 0, entries: [], offset: 0, limit: 10, hasMore: false }) });
    const hidden = TestBed.createComponent(CustomerProfileComponent);
    await settle(hidden);
    expect(hidden.nativeElement.querySelector('[aria-label="Loyalty points"]')).toBeNull();
    TestBed.resetTestingModule();
    setup(['customers:read'], { profile: jasmine.createSpy('profile').and.resolveTo(profile()), bills: noBills(),
      points: jasmine.createSpy('points').and.rejectWith(new HttpErrorResponse({ status: 500 })) });
    const failed = TestBed.createComponent(CustomerProfileComponent);
    await settle(failed);
    expect(failed.nativeElement.querySelector('[aria-label="Loyalty points"] [role="alert"]')).not.toBeNull();
    expect(failed.nativeElement.textContent).toContain('Customer since');
  });

  it('hides erase and export without the owner permissions', async () => {
    setup(['customers:read', 'customers:manage'], { profile: jasmine.createSpy('profile').and.resolveTo(profile()), bills: noBills(), tags: jasmine.createSpy('tags').and.resolveTo([]),
      list: jasmine.createSpy('list').and.resolveTo({ customers: [], offset: 0, limit: 25, hasMore: false }) });
    const fixture = TestBed.createComponent(CustomerProfileComponent);
    await settle(fixture);
    expect(fixture.nativeElement.textContent).not.toContain('Erase customer');
    const list = TestBed.createComponent(CustomersComponent);
    await settle(list);
    expect(list.nativeElement.textContent).not.toContain('Export CSV');
  });

  it('exports the CSV for owners', async () => {
    const exportCsv = jasmine.createSpy('exportCsv').and.resolveTo({ blob: new Blob(['x']), name: 'customers-2026-12-20-opted-in.csv' });
    setup(['customers:read', 'customers:export'], { exportCsv, list: jasmine.createSpy('list').and.resolveTo({ customers: [], offset: 0, limit: 25, hasMore: false }) });
    const fixture = TestBed.createComponent(CustomersComponent);
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Export CSV');
    spyOn(HTMLAnchorElement.prototype, 'click');
    fixture.componentInstance.exportOptedIn.set(true);
    await fixture.componentInstance.exportList();
    expect(exportCsv).toHaveBeenCalledWith({ tenantId: 'tenant-1', outletId: outletA }, true);
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled();
    expect(fixture.componentInstance.exportNote()).toContain('customers-2026-12-20-opted-in.csv');
  });
});
