import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../environments/environment';
import { CustomersService, customerEditError, customerQuery, customerTagName, validCustomerBillPage, validCustomerPage, validCustomerTags } from './customers.service';

describe('Customer rules', () => {
  it('searches digits as a phone and other text as a name, like the server', () => {
    expect(customerQuery('  ')).toBe('');
    expect(customerQuery('98765 43210')).toBe('9876543210');
    expect(customerQuery('+91 (987)')).toBe('91987');
    expect(customerQuery('98')).toBeNull();
    expect(customerQuery(' Asha ')).toBe('Asha');
    expect(customerQuery('x'.repeat(61))).toBeNull();
  });

  it('checks edits before they reach the server', () => {
    const ok = { name: 'Asha', email: 'asha@example.com', birthday: '1990-02-28', anniversary: '', notes: '', allergyNote: '' };
    expect(customerEditError(ok)).toBe('');
    expect(customerEditError({ ...ok, name: 'a'.repeat(121) })).toContain('120');
    expect(customerEditError({ ...ok, email: 'not an email' })).toContain('email');
    expect(customerEditError({ ...ok, birthday: '1990-02-30' })).toContain('Birthday');
    expect(customerEditError({ ...ok, anniversary: '1899-12-31' })).toContain('Anniversary');
    const now = Date.parse('2026-12-20T12:00:00Z');
    expect(customerEditError({ ...ok, birthday: '2026-12-21' }, now)).toContain('Birthday');
    expect(customerEditError({ ...ok, notes: 'a'.repeat(1001) })).toContain('Notes');
    expect(customerEditError({ ...ok, allergyNote: 'Peanuts\nShellfish' })).toContain('allergy');
    expect(customerEditError({ ...ok, notes: 'Line one\nLine two', allergyNote: 'Peanuts' })).toBe('');
  });

  it('cleans tag names and checks the tag list', () => {
    expect(customerTagName('  Window   seat ')).toBe('Window seat');
    expect(customerTagName('   ')).toBeNull();
    expect(customerTagName('x'.repeat(41))).toBeNull();
    const id = '11111111-1111-4111-8111-111111111111';
    expect(validCustomerTags([{ id, name: 'VIP', kind: 'vip', customers: 2 }])).toBeTrue();
    expect(validCustomerTags([{ id, name: 'VIP', kind: 'gold' as never, customers: 2 }])).toBeFalse();
  });

  it('rejects malformed pages', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(validCustomerPage({ customers: [], offset: 0, limit: 25, hasMore: false }, 0, 25)).toBeTrue();
    expect(validCustomerPage({ customers: [], offset: 0, limit: 25, hasMore: true }, 0, 25)).toBeFalse();
    expect(validCustomerPage({ customers: [{ id: 'x', name: null, phone: '••••3210', visits: 1, spendMinor: 0, lastVisitAt: null }], offset: 0, limit: 25, hasMore: false }, 0, 25)).toBeFalse();
    expect(validCustomerBillPage({ bills: [{ billId: id, outletId: id, outletName: 'Main', billNumber: 'A/1', issuedAt: '2026-12-20T10:00:00Z', totalMinor: -1, status: 'paid' }], offset: 0, limit: 20, hasMore: false }, 0, 20)).toBeFalse();
  });
});

describe('CustomersService', () => {
  const scope = { tenantId: 'tenant-1', outletId: 'outlet-1' };
  const base = environment.apiBaseUrl + '/tenants/current/customers';
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] }));
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('sends the tenant and outlet headers and the search', () => {
    void TestBed.inject(CustomersService).list(scope, '98765', 25, 25);
    const req = TestBed.inject(HttpTestingController).expectOne(r => r.url === base);
    expect(req.request.params.get('q')).toBe('98765');
    expect(req.request.params.get('offset')).toBe('25');
    expect(req.request.headers.get('X-Tenant-Id')).toBe('tenant-1');
    expect(req.request.headers.get('X-Outlet-Id')).toBe('outlet-1');
    req.flush({ customers: [], offset: 25, limit: 25, hasMore: false });
  });

  it('sends blank fields as null with the version', () => {
    void TestBed.inject(CustomersService).update(scope, 'c1', { name: ' Asha ', email: '', birthday: '', anniversary: '2020-01-01', notes: ' Window ', allergyNote: '' }, 3);
    const req = TestBed.inject(HttpTestingController).expectOne(base + '/c1');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ name: 'Asha', email: null, birthday: null, anniversary: '2020-01-01', version: 3, notes: 'Window', allergyNote: null });
    req.flush({});
  });

  it('records consent, erases with the version, and names the export by IST date', async () => {
    const svc = TestBed.inject(CustomersService), http = TestBed.inject(HttpTestingController);
    void svc.setConsent(scope, 'c1', true, 2);
    const put = http.expectOne(base + '/c1/consent');
    expect(put.request.body).toEqual({ consent: true, version: 2 });
    put.flush({});
    void svc.erase(scope, 'c1', 3);
    const post = http.expectOne(base + '/c1/erase');
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual({ version: 3 });
    post.flush({});
    const file = svc.exportCsv(scope, true, Date.parse('2026-12-20T20:00:00Z'));
    const get = http.expectOne(r => r.url === base + '/export.csv');
    expect(get.request.params.get('consented')).toBe('true');
    get.flush(new Blob(['a,b']));
    expect((await file).name).toBe('customers-2026-12-21-opted-in.csv');
  });

  it('filters by tag and replaces tags with the version', () => {
    const svc = TestBed.inject(CustomersService), http = TestBed.inject(HttpTestingController);
    void svc.list(scope, '', 0, 25, 'tag-1');
    const list = http.expectOne(r => r.url === base);
    expect(list.request.params.get('tag')).toBe('tag-1');
    list.flush({ customers: [], offset: 0, limit: 25, hasMore: false });
    void svc.setTags(scope, 'c1', ['a', 'b'], 4);
    const put = http.expectOne(base + '/c1/tags');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual({ tagIds: ['a', 'b'], version: 4 });
    put.flush({});
    void svc.createTag(scope, 'VIP', 'vip');
    const post = http.expectOne(environment.apiBaseUrl + '/tenants/current/customer-tags');
    expect(post.request.body).toEqual({ name: 'VIP', kind: 'vip' });
    post.flush({});
  });
});
