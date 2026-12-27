import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { AuditLogComponent } from './audit-log.component';
import { AuditEntry, facts, needsAttention, whatHappened, whoDidIt } from './audit-entry';

function entry(over: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: 7, at: '2026-12-26T20:00:05Z', category: 'team', action: 'member.updated', tenantId: 't1', tenantName: 'Spice Court',
    outletId: 'o1', outletName: 'Main', actorKind: 'member', actorId: 'u1', actorName: 'Omar', actorRole: 'owner',
    subjectId: 'u2', subjectName: 'Asha', details: { previousRole: 'waiter', role: 'cashier', isActive: true },
    reason: null, device: null, imported: false, ...over
  };
}

describe('AuditLogComponent', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<AuditLogComponent>;
  const settle = async () => { await new Promise(resolve => setTimeout(resolve)); fixture.detectChanges(); };
  const page = () => fixture.nativeElement as HTMLElement;
  const text = () => page().textContent!.replace(/\s+/g, ' ');
  const options = { restaurants: [], outlets: [{ id: 'o1', name: 'Main' }], people: [{ id: 'u2', name: 'Asha' }] };

  function open(platform = false, query: Record<string, string> = {}, can = ['customers:read']) {
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { data: { platform }, queryParamMap: convertToParamMap(query) } } },
      { provide: PermissionService, useValue: { hasPermission: (key: string) => can.includes(key) } }
    ] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AuditLogComponent);
    fixture.detectChanges();
  }
  const list = () => http.expectOne(r => /audit-log$/.test(r.url));
  const filters = () => http.expectOne(r => r.url.endsWith('/audit-log/filters'));

  it('shows who did what to whom, where and when in India time', async () => {
    open();
    filters().flush(options);
    const request = list();
    expect(request.request.url).toBe('/api/tenants/current/audit-log');
    expect(request.request.params.get('from')).toMatch(/^\d{4}-\d\d-\d\d$/);
    request.flush({ entries: [entry(), entry({ id: 6, imported: true, outletId: null, outletName: null })], next: null });
    await settle();

    expect(text()).toContain('Team member updated: Asha');
    expect(text()).toContain('Omar (Owner)');
    // 8 pm UTC is already the next day in India.
    expect(text()).toContain('27 Dec 2026');
    expect(text()).toContain('1:30:05 AM');
    expect(text()).toContain('Waiter before, Cashier now');
    expect(text()).toContain('Whole restaurant');
    expect(text()).toContain('Imported');
    expect(page().querySelector('select[name=restaurant]')).toBeNull();
    expect(text()).not.toContain('Show older entries');
  });

  it('narrows by outlet, person, type and words, and clears them all', async () => {
    open();
    filters().flush(options);
    list().flush({ entries: [entry()], next: null });
    await settle();
    const component = fixture.componentInstance;

    component.search.set('  asha role ');
    component.set(component.outlet, 'o1');
    list().flush({ entries: [], next: null });
    component.set(component.person, 'u2');
    list().flush({ entries: [], next: null });
    component.set(component.category, 'team');
    const last = list();
    const sent = last.request.params;
    expect(['outletId', 'personId', 'category', 'search'].map(key => sent.get(key))).toEqual(['o1', 'u2', 'team', 'asha role']);
    last.flush({ entries: [], next: null });
    await settle();
    expect(text()).toContain('Nothing recorded for these dates and filters.');

    component.clear();
    const cleared = list();
    expect(cleared.request.params.keys().sort()).toEqual(['from', 'to']);
    cleared.flush({ entries: [entry()], next: null });
    filters().flush(options);
    await settle();
    expect(component.filtered()).toBeFalse();

    // An emptied date box waits for the new date.
    component.set(component.from, '');
    http.expectNone(r => /audit-log$/.test(r.url));
  });

  it('adds older entries below, and ignores an answer to filters that changed meanwhile', async () => {
    open();
    filters().flush(options);
    list().flush({ entries: [entry({ id: 9 })], next: '100-9' });
    await settle();
    const older = [...page().querySelectorAll('button')].find(b => b.textContent!.includes('Show older entries'))!;
    older.click();
    const request = list();
    expect(request.request.params.get('cursor')).toBe('100-9');
    request.flush({ entries: [entry({ id: 8 })], next: null });
    await settle();
    expect(fixture.componentInstance.entries().map(e => e.id)).toEqual([9, 8]);

    const component = fixture.componentInstance;
    component.set(component.category, 'team');
    const slow = list();
    component.set(component.category, 'sign_in');
    list().flush({ entries: [entry({ id: 3 })], next: null });
    slow.flush({ entries: [entry({ id: 1 })], next: null });
    await settle();
    expect(component.entries().map(e => e.id)).toEqual([3]);
  });

  it('lets the Super Admin pick any restaurant, starting from a link to one admin', async () => {
    open(true, { restaurant: 't1', person: 'u1' });
    const first = filters();
    expect(first.request.urlWithParams).toBe('/api/admin/audit-log/filters?tenantId=t1');
    first.flush({ ...options, restaurants: [{ id: 't1', name: 'Spice Court' }, { id: 't2', name: 'Amber' }] });
    const request = list();
    expect([request.request.params.get('tenantId'), request.request.params.get('personId')]).toEqual(['t1', 'u1']);
    request.flush({ entries: [entry({ category: 'platform', action: 'restaurant.disabled', actorKind: 'platform', actorName: 'Sam',
      actorRole: null, subjectId: null, subjectName: 'Spice Court', details: {} })], next: null });
    await settle();
    expect(text()).toContain('Restaurant disabled: Spice Court');
    expect(text()).toContain('Sam');

    // Another restaurant has other outlets and people.
    fixture.componentInstance.chooseRestaurant('');
    expect(list().request.params.has('personId')).toBeFalse();
    expect(filters().request.params.keys()).toEqual([]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page().querySelector<HTMLSelectElement>('select[name=outlet]')!.disabled).toBeTrue();
  });

  it('says what is wrong when the log cannot be read, and shows no stale entries', async () => {
    open();
    filters().flush(null, { status: 500, statusText: 'Error' });
    list().flush({ entries: [entry()], next: null });
    await settle();
    void fixture.componentInstance.load();
    list().flush({ detail: 'Run the activity log database script first, then try again.' }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(page().querySelector('[role=alert]')!.textContent).toContain('Run the activity log database script first');
    expect(page().querySelectorAll('li').length).toBe(0);
  });

  it('links a customer to their profile only for people who may open it', async () => {
    const viewed = entry({ category: 'customers', action: 'customer.viewed', subjectId: null, subjectName: null, details: { customerId: 'c0ffee00-1' } });
    open();
    filters().flush(options);
    list().flush({ entries: [viewed], next: null });
    await settle();
    expect(page().querySelector('dd a')!.getAttribute('href')).toBe('/customers/c0ffee00-1');

    TestBed.resetTestingModule();
    open(false, {}, []);
    filters().flush(options);
    list().flush({ entries: [viewed], next: null });
    await settle();
    expect(page().querySelector('dd a')).toBeNull();
    expect(text()).toContain('Record c0ffee00');
  });
});

describe('audit entry wording', () => {
  const values = (over: Partial<AuditEntry>) => facts(entry(over)).map(fact => `${fact.name}: ${fact.value}`);

  it('names who acted, even when nobody can be named', () => {
    expect(whoDidIt(entry({ actorKind: 'database', actorName: null }))).toBe('Direct database change');
    expect(whoDidIt(entry({ actorKind: 'platform', actorName: null }))).toBe('Platform team');
    expect(whoDidIt(entry({ actorName: null }))).toBe('Someone no longer on record');
    expect(needsAttention(entry({ actorKind: 'database' }))).toBeTrue();
    expect(needsAttention(entry({ action: 'sign_in.wrong_password' }))).toBeTrue();
    expect(needsAttention(entry())).toBeFalse();
  });

  it('shows what was turned on and off', () => {
    expect(values({ action: 'role.updated', details: { key: 'cashier', label: 'Cashier', previous: ['menu:read', 'orders:read'], permissions: ['menu:read', 'menu:manage'] } }))
      .toEqual(['Turned on: Manage menu', 'Turned off: View orders', 'Label: Cashier']);
    expect(values({ action: 'platform.access_changed', details: { on: [], off: ['audit:read'] } })).toEqual(['Turned off: View the activity log']);
    expect(values({ action: 'member.permission_updated', details: { permission: 'menu:manage', allowed: false } })).toEqual(['Permission: Manage menu: blocked']);
  });

  it('says when a wrong password was only reported by the page', () => {
    expect(values({ action: 'sign_in.wrong_password', details: { method: 'password', reportedByApp: true } })[1]).toContain('cannot confirm');
  });

  it('still shows actions and details it does not know yet', () => {
    expect(whatHappened(entry({ action: 'member.badge_printed' }))).toBe('Member badge printed');
    expect(values({ details: { Label: 'Night team', rowCount: 12, userId: 'hidden' } })).toEqual(['Label: Night team', 'Row count: 12']);
  });
});
