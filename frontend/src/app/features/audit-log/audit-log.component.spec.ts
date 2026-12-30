import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { AuditLogComponent } from './audit-log.component';
import { auditCsv } from './audit-csv';
import { AuditEntry, facts, firstChange, needsAttention, whatHappened, whoDidIt } from './audit-entry';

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

  it('shows both prices of a dish without opening the entry, and the rest inside it', async () => {
    open();
    filters().flush(options);
    list().flush({ entries: [entry({ category: 'menu', action: 'dish.changed', subjectId: 'dish-1', subjectName: 'Paneer Tikka',
      details: { changes: { base_price: [180, 200], is_available: [true, false] } } })], next: null });
    await settle();
    expect(page().querySelector('summary')!.textContent).toContain('Dish changed: Paneer Tikka');
    expect(page().querySelector('summary .change')!.textContent).toBe('Price: ₹180 before, ₹200 now (and 1 more)');
    expect(page().querySelector('dl')!.textContent).toContain('Availableyes before, no now');
  });

  it('counts repeats for each person, and one press shows what that person did', async () => {
    const counts = () => http.expectOne(r => r.url.endsWith('/audit-log/people'));
    open();
    filters().flush(options);
    list().flush({ entries: [entry()], next: null });
    counts().flush([{ id: 'u9', name: 'Chitra', cancelled: 4, discounts: 2, discountMinor: 7550, corrections: 0, correctionMinor: 0, reprints: 1 }]);
    await settle();
    expect([...page().querySelectorAll('tbody td')].map(cell => cell.textContent!.trim())).toEqual(['Chitra', '4', '2₹75.50', '0', '1']);

    const component = fixture.componentInstance;
    component.set(component.outlet, 'o1');
    list().flush({ entries: [], next: null });
    counts().flush([{ id: 'u9', name: 'Chitra', cancelled: 1, discounts: 0, discountMinor: 0, corrections: 0, correctionMinor: 0, reprints: 0 }]);
    await settle();
    page().querySelector<HTMLButtonElement>('tbody button')!.click();
    expect(list().request.params.get('personId')).toBe('u9');
    // The counts stay for everyone, so there is something to compare with.
    const everyone = counts();
    expect(everyone.request.params.keys().sort()).toEqual(['from', 'outletId', 'to']);
    everyone.flush(null, { status: 500, statusText: 'Error' });
    await settle();
    // Chitra has left, so the list of people does not have them.
    expect(component.peopleOptions().map(o => o.name)).toEqual(['Asha', 'Chitra']);
    expect(page().querySelector('table')).toBeNull();
  });

  const button = (label: string) => [...page().querySelectorAll('button')].find(b => b.textContent!.trim() === label);
  const clean = { entries: 1234, seals: 9, problemCount: 0, problems: [], copiesOn: true, copiesRead: true, newestCopy: '2026-12-27' };

  it('checks the log and names the entry that was altered', async () => {
    open();
    filters().flush(options);
    list().flush({ entries: [entry()], next: null });
    await settle();
    button('Check log')!.click();
    http.expectOne(r => r.method === 'POST' && r.url === '/api/tenants/current/audit-log/check').flush(clean);
    await settle();
    expect(page().querySelector('.check')!.getAttribute('role')).toBe('status');
    expect(text()).toContain('Nothing was altered. 1,234 entries match their seals.');
    expect(text()).toContain('match the copies kept outside the database, up to 27 Dec 2026');

    button('Check log')!.click();
    http.expectOne(r => r.url.endsWith('/check')).flush({ ...clean, problemCount: 60, copiesOn: false, newestCopy: null, problems: [
      { kind: 'entry_changed', entryId: 41, seal: 3, at: '2026-12-26T20:00:00Z', action: 'refund.approved', tenantName: 'Spice Court' },
      { kind: 'entry_removed', entryId: 42, seal: 3, at: null, action: null, tenantName: null }
    ] });
    await settle();
    expect(page().querySelector('.check')!.getAttribute('role')).toBe('alert');
    expect(text()).toContain('60 problems found.');
    expect(text()).toContain('Entry 41, sealed 27 Dec 2026, 1:30 AM, was changed after it was saved. It now says “Refund approved”.');
    expect(text()).toContain('Entry 42 was deleted.');
    expect(text()).toContain('These are the first 2.');
    expect(text()).toContain('tell the platform’s support team');
    expect(text()).not.toContain('database password');

    button('Check log')!.click();
    http.expectOne(r => r.url.endsWith('/check')).flush({ detail: 'Run the latest script.' }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(page().querySelector('.check')).toBeNull();
    expect(page().querySelector('[role=alert]')!.textContent).toContain('Run the latest script.');
  });

  it('checks the restaurant the Super Admin chose, and forgets the result when they choose another', async () => {
    open(true, { restaurant: 't1' });
    button('Check log')!.click();
    const request = http.expectOne(r => r.url.endsWith('/check'));
    expect(request.request.urlWithParams).toBe('/api/admin/audit-log/check?tenantId=t1');
    request.flush({ ...clean, copiesOn: false, newestCopy: null });
    await settle();
    expect(text()).toContain('No copy of the seals is kept outside the database yet');
    fixture.componentInstance.chooseRestaurant('');
    expect(fixture.componentInstance.checked()).toBeNull();
  });

  it('exports what the filters match, for people who may', async () => {
    open();
    expect(button('Export')).toBeUndefined();

    TestBed.resetTestingModule();
    open(false, {}, ['audit:export']);
    const component = fixture.componentInstance;
    component.set(component.category, 'team');
    const saved: Blob[] = [];
    spyOn(URL, 'createObjectURL').and.callFake(blob => { saved.push(blob as Blob); return 'blob:log'; });
    const click = spyOn(HTMLAnchorElement.prototype, 'click');
    button('Export')!.click();
    const request = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/audit-log/export'));
    expect(request.request.params.get('category')).toBe('team');
    request.flush([entry()]);
    await settle();
    expect(await saved[0].text()).toContain('Team member updated');
    expect(click).toHaveBeenCalledTimes(1);
    expect(text()).toContain('with one entry. This export is in the log too.');

    button('Export')!.click();
    http.expectOne(r => r.url.endsWith('/export')).flush({ detail: 'More than 20,000 entries match.' }, { status: 413, statusText: 'Too large' });
    await settle();
    expect(page().querySelector('[role=alert]')!.textContent).toContain('More than 20,000 entries match.');
    expect(saved.length).toBe(1);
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

describe('menu and settings entries', () => {
  const change = (action: string, changes: Record<string, unknown>) => entry({ category: 'settings', action, details: { changes } });
  const lines = (over: AuditEntry) => facts(over).map(fact => `${fact.name}: ${fact.value}`);

  it('writes rates, amounts and choices the way the settings pages do', () => {
    expect(lines(change('tax.changed', { cgst_bps: [250, 900], treatment: ['exempt', 'intra_state'] })))
      .toEqual(['CGST: 2.5% before, 9% now', 'GST treatment: exempt before, intra state now']);
    expect(lines(change('bill_rules.changed', { cashier_discount_cap_minor: [null, 20050] }))).toEqual(['Largest cashier discount amount: none before, ₹200.50 now']);
    expect(lines(change('coupon.added', { code: [null, 'TEN'], discount_bps: [null, 1000], active: [null, true] })))
      .toEqual(['Code: TEN', 'Discount: 10%', 'Active: yes']);
    expect(lines(change('dish.removed', { base_price: [180, null], description: [null, null], photo: ['abc', null] }))).toEqual(['Price: ₹180', 'Photo: removed']);
    expect(lines(change('online_payment.changed', { DebitCard: [false, true] }))).toEqual(['Debit card: no before, yes now']);
  });

  it('shows one line when the whole week has the same hours, and days in order otherwise', () => {
    const both = ['10:00 to 22:00', '11:00 to 22:00'];
    const week = Object.fromEntries(['friday', 'monday', 'saturday', 'sunday', 'thursday', 'tuesday', 'wednesday'].map(day => [day, both]));
    expect(lines(change('opening_hours.changed', week))).toEqual(['Every day: 10:00 to 22:00 before, 11:00 to 22:00 now']);
    expect(lines(change('opening_hours.changed', { friday: both, monday: both })).map(line => line.split(':')[0])).toEqual(['Monday', 'Friday']);
  });

  it('names each kind of change, and the app when it acts on its own', () => {
    expect(whatHappened(change('outlet_size.removed', {}))).toBe('Size price at one outlet removed');
    expect(whatHappened(change('dish.archived', {}))).toBe('Dish archived');
    expect(whoDidIt(entry({ actorKind: 'system', actorName: null }))).toBe('Done automatically by the app');
    expect(firstChange(change('dish.added', { base_price: [null, 180] }))).toBe('');
  });
});

describe('money and order entries', () => {
  const money = (action: string, details: Record<string, unknown>) => entry({ category: 'money', action, details });
  const lines = (over: AuditEntry) => facts(over).map(fact => `${fact.name}: ${fact.value}`);

  it('shows the amount and the second person without opening the entry', () => {
    expect(firstChange(money('bill.discounted', { discountMinor: 5000, subtotalMinor: 50000, totalMinor: 45000 }))).toBe('₹50 off ₹500');
    expect(firstChange(money('refund.approved', { amountMinor: 9050, requestedBy: 'Chitra' }))).toBe('₹90.50, asked for by Chitra');
    expect(firstChange(money('item.cancelled', { quantity: 1, quantityBefore: 3, valueMinor: 18000, approvedBy: 'Mira' }))).toBe('1 of 3, worth ₹180, approved by Mira');
    const free = money('bill.complimentary', { valueMinor: 12000, approvedBy: 'Mira', replacedBill: 'POS/7' });
    expect([whatHappened(free), firstChange(free)]).toEqual(['Bill given free', 'Worth ₹120, approved by Mira']);
    expect(lines(free)).toContain('In place of bill: POS/7');
  });

  it('writes amounts, rates and codes in plain words', () => {
    expect(lines(money('bill.discounted', { discountMinor: 5000, discountBps: 1000, coupon: 'TEN' }))).toEqual(['Discount: ₹50', 'Discount rate: 10%', 'Coupon: TEN']);
    expect(lines(money('item.cancelled', { quantity: 1, quantityBefore: 3, kitchen: 'preparing', stillCharged: false, place: 'Table 4' })))
      .toEqual(['Cancelled: 1 of 3', 'Kitchen: Being cooked', 'Guest still pays: No', 'Where: Table 4']);
    expect(lines(money('due.collected', { amountMinor: 20000, paymentMethod: 'cash', customerId: 'c1' }))).toEqual(['Amount: ₹200', 'Paid by: Cash']);
  });

  it('marks a saved bill edited later as worth a look, with both amounts', () => {
    const edited = money('bill.edited', { changes: { total_minor: [45000, 35000] } });
    expect([whatHappened(edited), firstChange(edited)]).toEqual(['Bill edited', 'Total: ₹450 before, ₹350 now']);
    expect(needsAttention(edited)).toBeTrue();
    expect(whatHappened(money('due_collection.removed', { count: 2, amountMinor: 100 }))).toBe('Due collection removed');
  });
});

describe('audit log file', () => {
  it('uses the words of the page, India time, and cells a spreadsheet cannot run', () => {
    const file = auditCsv([entry({ subjectName: '=HYPERLINK("x")', reason: 'Late,\nagain', outletId: null, outletName: null })], false);
    const [head, ...rest] = file.split('\r\n');
    expect(head.startsWith('\uFEFFEntry number,Date and time (India),Type,What happened,About,Who,Role,Outlet,Details')).toBeTrue();
    expect(rest.join('')).toBe('7,2026-12-27 01:30:05,Team and roles,Team member updated,"\'=HYPERLINK(""x"")",Omar,Owner,Whole restaurant,'
      + '"Role: Waiter before, Cashier now; Account: Active","Late,\nagain",,,');
  });

  it('adds the restaurant for the Super Admin, and prices as on the page', () => {
    const file = auditCsv([entry({ action: 'dish.changed', category: 'menu', details: { changes: { base_price: [180, 200] } } })], true);
    expect(file).toContain(',Role,Restaurant,Outlet,');
    expect(file).toContain(',Owner,Spice Court,Main,"Price: ₹180 before, ₹200 now",');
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
