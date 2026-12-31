import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../auth/auth.service';
import { PermissionService } from '../auth/permission.service';
import { NotificationService } from '../notifications/notification.service';
import { GuestOrdersService, WaitingGuestOrder } from './guest-orders.service';
import { RealtimeAccess } from './live-tables-realtime.service';
import { OutletSelectionService } from './outlet-selection.service';
import { TenantService } from './tenant.service';

const order = (id: string): WaitingGuestOrder => ({ id, tableId: 't7', tableLabel: '7', sessionId: null, subtotal: 100,
  createdAt: '2026-12-25T10:00:00Z', expiresAt: '2026-12-25T10:30:00Z', problem: null, lines: [] });

describe('GuestOrdersService', () => {
  const outlet = signal<{ id: string; tenantId: string; isActive: boolean }>({ id: 'o1', tenantId: 't', isActive: true });
  let perms: string[];
  let http: HttpTestingController;
  let service: GuestOrdersService;
  let sounds: jasmine.Spy;
  const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); TestBed.tick(); };
  const list = () => http.expectOne(r => r.method === 'GET' && r.url.endsWith('/tenants/current/guest-orders'));

  beforeEach(() => {
    jasmine.clock().install();
    outlet.set({ id: 'o1', tenantId: 't', isActive: true });
    perms = ['orders:read', 'orders:create', 'kot:create'];
    sounds = spyOn(window, 'AudioContext').and.throwError('no sound in tests');
  });
  afterEach(() => { jasmine.clock().uninstall(); TestBed.resetTestingModule(); http.verify(); });

  function start() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(),
      { provide: AuthService, useValue: { user: () => ({ id: 'u' }) } },
      { provide: NotificationService, useValue: { available: () => false } },
      { provide: TenantService, useValue: { activeTenantId: signal('t') } },
      { provide: OutletSelectionService, useValue: { selected: outlet } },
      { provide: PermissionService, useValue: { hasPermission: (p: string) => perms.includes(p) } }] });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(GuestOrdersService);
    TestBed.tick();
  }

  it('does one follow-up for a burst while a guest list is in flight', async () => {
    start();
    const first = list();
    const done = service.refresh();
    void service.refresh();
    http.expectNone(r => r.url.endsWith('/guest-orders'));
    first.flush({ enabled: true, orders: [] });
    await settle();
    list().flush({ enabled: true, orders: [order('latest')] });
    await done;
    expect(service.orders()[0].id).toBe('latest');
  });

  it('checks every 15 seconds and sounds only for orders that arrive while staff are working', async () => {
    start();
    const first = list();
    expect(first.request.headers.get('X-Outlet-Id')).toBe('o1');
    first.flush({ enabled: true, orders: [order('a')] }); await settle();
    expect(service.orders().map(row => row.id)).toEqual(['a']);
    expect(sounds).not.toHaveBeenCalled();
    jasmine.clock().tick(15_000);
    list().flush({ enabled: true, orders: [order('a'), order('b')] }); await settle();
    expect(sounds).toHaveBeenCalledTimes(1);
    jasmine.clock().tick(15_000);
    list().flush({ enabled: true, orders: [order('b')] }); await settle();
    expect(sounds).toHaveBeenCalledTimes(1);
  });

  it('checks rarely while QR ordering is off, and never without the right to see orders', async () => {
    start();
    list().flush({ enabled: false, orders: [] }); await settle();
    TestBed.inject(RealtimeAccess).kitchenEvents.set(5); TestBed.tick();
    jasmine.clock().tick(60_000);
    http.expectNone(() => true);
    jasmine.clock().tick(60_000);
    list().flush({ enabled: true, orders: [] }); await settle();
    TestBed.inject(RealtimeAccess).kitchenEvents.set(6); TestBed.tick();
    list().flush({ enabled: true, orders: [] }); await settle();
    expect(service.enabled()).toBeTrue();

    TestBed.resetTestingModule();
    perms = [];
    start();
    http.expectNone(() => true);
  });

  it('keeps the last list when a check fails and drops it when the outlet changes', async () => {
    start();
    list().flush({ enabled: true, orders: [order('a')] }); await settle();
    jasmine.clock().tick(15_000);
    list().flush(null, { status: 502, statusText: 'x' }); await settle();
    expect(service.failed()).toBeTrue();
    expect(service.orders().length).toBe(1);
    jasmine.clock().tick(15_000);
    const slow = list();
    outlet.set({ id: 'o2', tenantId: 't', isActive: true }); TestBed.tick();
    expect(service.orders()).toEqual([]);
    slow.flush({ enabled: true, orders: [order('a')] }); await settle();
    expect(service.orders()).toEqual([]);
    const next = list();
    expect(next.request.headers.get('X-Outlet-Id')).toBe('o2');
    next.flush({ enabled: true, orders: [] }); await settle();
  });

  it('sends the decision and takes the order off the list', async () => {
    start();
    list().flush({ enabled: true, orders: [order('a'), order('b')] }); await settle();
    const accepted = service.accept('a', true);
    const post = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/guest-orders/a/accept'));
    expect(post.request.body).toEqual({ print: true });
    post.flush({ sessionId: 's1' }); await accepted;
    const declined = service.decline('b', 'Sold out');
    const other = http.expectOne(r => r.url.endsWith('/guest-orders/b/decline'));
    expect(other.request.body).toEqual({ reason: 'Sold out' });
    other.flush({ sessionId: null }); await declined;
    expect(service.orders()).toEqual([]);
  });
});
