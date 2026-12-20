import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../environments/environment';
import { CustomersService, customerEditError, customerQuery, validCustomerBillPage, validCustomerPage } from './customers.service';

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
    const ok = { name: 'Asha', email: 'asha@example.com', birthday: '1990-02-28', anniversary: '' };
    expect(customerEditError(ok)).toBe('');
    expect(customerEditError({ ...ok, name: 'a'.repeat(121) })).toContain('120');
    expect(customerEditError({ ...ok, email: 'not an email' })).toContain('email');
    expect(customerEditError({ ...ok, birthday: '1990-02-30' })).toContain('Birthday');
    expect(customerEditError({ ...ok, anniversary: '1899-12-31' })).toContain('Anniversary');
    const now = Date.parse('2026-12-20T12:00:00Z');
    expect(customerEditError({ ...ok, birthday: '2026-12-21' }, now)).toContain('Birthday');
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
    void TestBed.inject(CustomersService).update(scope, 'c1', { name: ' Asha ', email: '', birthday: '', anniversary: '2020-01-01' }, 3);
    const req = TestBed.inject(HttpTestingController).expectOne(base + '/c1');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ name: 'Asha', email: null, birthday: null, anniversary: '2020-01-01', version: 3 });
    req.flush({});
  });
});
