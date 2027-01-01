import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { SessionOrderSummary } from '../../core/models/order.models';
import { environment } from '../../../environments/environment';
import { canGroupChange, canChange } from './live-table-actions';
import { aggregateSummaries, uniqueSessions } from './session-summary';

describe('Dining session business workflow', () => {
  let tables: LiveTablesService;
  let orders: OrdersService;
  let http: HttpTestingController;
  const scope = { tenantId: 'tenant', outletId: 'outlet' };
  const root = environment.apiBaseUrl + '/tenants/current';
  const a: LiveTable = { tableId: 'a', areaId: 'floor', areaName: 'Floor', label: 'A',
    seats: 4, status: 'occupied', version: 1, sessionId: 'session', guestCount: 3 };
  const b: LiveTable = { ...a, tableId: 'b', label: 'B', status: 'available',
    version: 2, sessionId: null, guestCount: null };
  const c: LiveTable = { ...b, tableId: 'c', label: 'C', version: 0 };
  const summary: SessionOrderSummary = { sessionId: 'session', currency: 'INR',
    draftCount: 1, confirmedCount: 2, cancelledCount: 1, completedCount: 1,
    draftSubtotal: 240, confirmedSubtotal: 510 };
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    tables = TestBed.inject(LiveTablesService);
    orders = TestBed.inject(OrdersService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  function post(path: string, body: object) {
    const req = http.expectOne(root + path);
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('X-Tenant-Id')).toBe(scope.tenantId);
    expect(req.request.headers.get('X-Outlet-Id')).toBe(scope.outletId);
    expect(req.request.body).toEqual(body);
    return req;
  }
  function checkTotals(rows: LiveTable[]) {
    const ids = uniqueSessions(rows);
    expect(ids).toEqual(['session']);
    const received: ReturnType<typeof aggregateSummaries>[] = [];
    orders.sessionSummaries(scope, ids).subscribe(result => { received.push(aggregateSummaries(ids, result)); });
    post('/orders/session-summaries', { sessionIds: ['session'] }).flush([summary]);
    expect(received).toEqual([{ orders: 3, subtotal: 750 }]);
  }

  it('preserves one session total through transfer, merge and release', () => {
    checkTotals([a, b, c]);
    expect(canGroupChange([a, b, c], a, 'transfer', b)).toBeTrue();
    tables.groupChange(scope.tenantId, scope.outletId, a, 'transfer', b).subscribe();
    post('/live-tables/a/transfer', { sourceVersion: 1, destinationTableId: 'b', destinationVersion: 2 }).flush(null, { status: 204, statusText: 'No Content' });
    const releasedA: LiveTable = { ...a, status: 'available', version: 2, sessionId: null, guestCount: null };
    const movedB: LiveTable = { ...b, status: 'occupied', version: 3, sessionId: 'session', guestCount: 3 };
    checkTotals([releasedA, movedB, c]);
    expect(canGroupChange([releasedA, movedB, c], movedB, 'merge', c)).toBeTrue();
    tables.groupChange(scope.tenantId, scope.outletId, movedB, 'merge', c).subscribe();
    post('/live-tables/b/merge', { sourceVersion: 3, destinationTableId: 'c', destinationVersion: 0 }).flush(null, { status: 204, statusText: 'No Content' });
    const linkedC: LiveTable = { ...c, status: 'occupied', version: 1, sessionId: 'session', guestCount: 3 };
    const linkedB: LiveTable = { ...movedB, version: 4 };
    checkTotals([releasedA, linkedB, linkedC]);
    expect(canGroupChange([releasedA, linkedB, linkedC], linkedC, 'release')).toBeTrue();
    tables.groupChange(scope.tenantId, scope.outletId, linkedC, 'release').subscribe();
    post('/live-tables/c/release', { version: 1 }).flush(null, { status: 204, statusText: 'No Content' });
    const releasedC: LiveTable = { ...linkedC, status: 'available', version: 2, sessionId: null, guestCount: null };
    checkTotals([releasedA, linkedB, releasedC]);
    expect(canGroupChange([releasedA, linkedB, releasedC], linkedB, 'release')).toBeFalse();
  });

  it('preserves active totals after a rejected close and clears them after successful close', () => {
    expect(canChange(a, 'close', 1)).toBeTrue();
    let status = 0;
    tables.change(scope.tenantId, scope.outletId, a.tableId, 'close', a.version).subscribe({
      error: error => { status = error.status; }
    });
    post('/live-tables/a/close', { version: 1 }).flush({}, { status: 409, statusText: 'Conflict' });
    expect(status).toBe(409);
    checkTotals([a, b]);
    const refreshed: LiveTable = { ...a, version: 2 };
    tables.change(scope.tenantId, scope.outletId, refreshed.tableId, 'close', refreshed.version).subscribe();
    post('/live-tables/a/close', { version: 2 }).flush(null, { status: 204, statusText: 'No Content' });
    const closed: LiveTable = { ...refreshed, status: 'available', sessionId: null, guestCount: null };
    expect(aggregateSummaries(uniqueSessions([closed, b]), [])).toEqual({ orders: 0, subtotal: 0 });
  });
});
