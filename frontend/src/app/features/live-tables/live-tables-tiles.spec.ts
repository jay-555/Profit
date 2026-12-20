import { signal } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks, discardPeriodicTasks } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { WaiterSessionOpening } from '../waiter/waiter-session-opening';
import { WaiterSessionRetrieval } from '../waiter/waiter-session-retrieval';
import { LiveTablesComponent } from './live-tables.component';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';

describe('Floor tiles open the ticket', () => {
  const tenant = '10000000-0000-0000-0000-000000000001', outlet = '30000000-0000-0000-0000-000000000001';
  const row = (over: Partial<LiveTable>): LiveTable => ({ tableId: 't-free', areaId: 'a1', areaName: 'Ground', label: 'T1', seats: 4, status: 'available', version: 1, sessionId: null, guestCount: null, ...over } as LiveTable);
  function mount(rows: LiveTable[], grants: string[]) {
    const api = jasmine.createSpyObj('LiveTablesService', ['get', 'getOne']);
    api.get.and.returnValue(of(rows));
    const orders = jasmine.createSpyObj('OrdersService', ['list', 'sessionSummaries']);
    orders.sessionSummaries.and.returnValue(of(rows.filter(r => r.sessionId).map(r => ({ sessionId: r.sessionId, currency: 'INR', draftCount: 0, confirmedCount: 1, cancelledCount: 0, completedCount: 0, draftSubtotal: 0, confirmedSubtotal: 100 }))));
    TestBed.configureTestingModule({ imports: [LiveTablesComponent], providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { data: {} } } },
      { provide: TenantService, useValue: { activeTenant: signal({ tenantId: tenant }), accessRevision: signal(0) } },
      { provide: OutletSelectionService, useValue: { selected: signal({ id: outlet, tenantId: tenant, name: 'Outlet', isActive: true }), selectionRevision: signal(0), registerBlocker: () => () => {} } },
      { provide: AuthService, useValue: { user: signal({ id: 'user' }) } },
      { provide: PermissionService, useValue: { hasPermission: (p: string) => grants.includes(p), hasAllPermissions: (ps: string[]) => ps.every(p => grants.includes(p)) } },
      { provide: LiveTablesService, useValue: api }, { provide: OrdersService, useValue: orders }] });
    TestBed.overrideComponent(LiveTablesComponent, { set: { providers: [{ provide: LiveTablesRealtimeService, useValue: { state: signal('subscribed'), connect: () => () => {} } }, WaiterSessionOpening, WaiterSessionRetrieval] } });
    const fixture = TestBed.createComponent(LiveTablesComponent);
    for (let i = 0; i < 8; i++) { fixture.detectChanges(); flushMicrotasks(); }
    return fixture.nativeElement as HTMLElement;
  }
  const all = ['tables:read', 'menu:read', 'orders:read', 'orders:create', 'kot:create', 'kot:read', 'tables:manage'];

  it('sends a free table straight to the ticket', fakeAsync(() => {
    const root = mount([row({})], all);
    const link = root.querySelector('a.live-open') as HTMLAnchorElement;
    expect(link?.getAttribute('href')).toContain('/ticket/table/t-free');
    expect(root.textContent).toContain('Available');
    discardPeriodicTasks();
  }));
  it('sends a running table to its ticket and keeps Manage', fakeAsync(() => {
    const root = mount([row({ tableId: 't-busy', status: 'occupied', sessionId: 's-1', guestCount: 2 })], all);
    expect((root.querySelector('a.live-open') as HTMLAnchorElement)?.getAttribute('href')).toContain('/ticket/session/s-1');
    expect(root.querySelector('.tile-manage')).toBeTruthy();
    discardPeriodicTasks();
  }));
  it('does not offer the quick order link to someone who cannot send KOTs', fakeAsync(() => {
    const root = mount([row({})], ['tables:read', 'menu:read', 'orders:read']);
    expect(root.querySelector('a.live-open')).toBeNull();
    discardPeriodicTasks();
  }));
});
