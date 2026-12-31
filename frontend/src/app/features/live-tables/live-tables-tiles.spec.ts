import { signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, discardPeriodicTasks } from '@angular/core/testing';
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
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { GuestOrdersService } from '../../core/tenant/guest-orders.service';
import { ReceiptPrinter } from '../ticket/bill-settle';

describe('Floor tiles open the ticket', () => {
  const tenant = '10000000-0000-0000-0000-000000000001', outlet = '30000000-0000-0000-0000-000000000001';
  const row = (over: Partial<LiveTable>): LiveTable => ({ tableId: 't-free', areaId: 'a1', areaName: 'Ground', label: 'T1', seats: 4, status: 'available', version: 1, sessionId: null, guestCount: null, ...over } as LiveTable);
  let printer: { open: jasmine.Spy; print: jasmine.Spy; close: jasmine.Spy };
  let mounted: ComponentFixture<LiveTablesComponent>;
  function mount(rows: LiveTable[], grants: string[], billIssued = false, partiallyPaid = false) {
    printer = { open: jasmine.createSpy('open').and.returnValue({ window: {} }), print: jasmine.createSpy('print'), close: jasmine.createSpy('close') };
    const api = jasmine.createSpyObj('LiveTablesService', ['get', 'getOne', 'listWaiters']);
    api.get.and.returnValue(of(rows));
    api.listWaiters.and.returnValue(of([]));
    const orders = jasmine.createSpyObj('OrdersService', ['list', 'sessionSummaries']);
    orders.sessionSummaries.and.returnValue(of(rows.filter(r => r.sessionId).map(r => ({ sessionId: r.sessionId, currency: 'INR', draftCount: 0, confirmedCount: 1, cancelledCount: 0, completedCount: 0, draftSubtotal: 0, confirmedSubtotal: 100, billIssued, partiallyPaid }))));
    TestBed.configureTestingModule({ imports: [LiveTablesComponent], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: ReceiptPrinter, useValue: printer },
      { provide: GuestOrdersService, useValue: { enabled: () => false, canDecide: () => false, orders: () => [], refresh: () => {} } },
      { provide: ActivatedRoute, useValue: { snapshot: { data: {} } } },
      { provide: TenantService, useValue: { activeTenant: signal({ tenantId: tenant }), accessRevision: signal(0) } },
      { provide: OutletSelectionService, useValue: { selected: signal({ id: outlet, tenantId: tenant, name: 'Outlet', isActive: true }), selectionRevision: signal(0), registerBlocker: () => () => {} } },
      { provide: AuthService, useValue: { user: signal({ id: 'user' }) } },
      { provide: PermissionService, useValue: { hasPermission: (p: string) => grants.includes(p), hasAllPermissions: (ps: string[]) => ps.every(p => grants.includes(p)), permissions: () => grants } },
      { provide: LiveTablesService, useValue: api }, { provide: OrdersService, useValue: orders }] });
    TestBed.overrideComponent(LiveTablesComponent, { set: { providers: [{ provide: LiveTablesRealtimeService, useValue: { state: signal('subscribed'), connect: () => () => {} } }, WaiterSessionOpening, WaiterSessionRetrieval] } });
    const fixture = TestBed.createComponent(LiveTablesComponent);
    mounted = fixture;
    for (let i = 0; i < 8; i++) { fixture.detectChanges(); flushMicrotasks(); }
    return fixture.nativeElement as HTMLElement;
  }
  const all = ['tables:read', 'menu:read', 'orders:read', 'orders:create', 'kot:create', 'kot:read', 'tables:manage'];

  it('opens the Point of Sale with a free table already chosen', fakeAsync(() => {
    const root = mount([row({})], all);
    const link = root.querySelector('a.live-open') as HTMLAnchorElement;
    expect(link?.getAttribute('href')).toBe('/pos?table=t-free');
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
  const cashier = [...all, 'billing:read', 'billing:checkout'];
  const billed = row({ tableId: 't-bill', label: 'T7', status: 'occupied', sessionId: 's-7', guestCount: 2 });

  it('opens a "Bill printed" table straight on the bill for a cashier, with Reprint on the tile', fakeAsync(() => {
    const root = mount([billed], cashier, true);
    const link = root.querySelector('a.live-open') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toContain('/ticket/session/s-7');
    expect(link.getAttribute('href')).toContain('bill=1');
    expect(link.getAttribute('aria-label')).toBe('Collect payment for table T7');
    expect(root.querySelector('[data-action="reprint"]')).toBeTruthy();
    discardPeriodicTasks();
  }));

  it('keeps the plain ticket link for running tables and for staff without billing access', fakeAsync(() => {
    let root = mount([billed], cashier, false);
    expect((root.querySelector('a.live-open') as HTMLAnchorElement).getAttribute('href')).not.toContain('bill=1');
    expect(root.querySelector('[data-action="reprint"]')).toBeNull();
    TestBed.resetTestingModule();
    root = mount([billed], all, true);
    expect((root.querySelector('a.live-open') as HTMLAnchorElement).getAttribute('href')).not.toContain('bill=1');
    expect(root.querySelector('[data-action="reprint"]')).toBeNull();
    discardPeriodicTasks();
  }));

  it('puts View bill on every occupied table and opens the bill beside the floor', fakeAsync(() => {
    const root = mount([billed], ['tables:read', 'orders:read']);
    const eye = root.querySelector('[data-action="view-bill"]') as HTMLButtonElement;
    expect(eye.getAttribute('aria-label')).toBe('View bill for table T7');
    expect(root.querySelector('app-table-bill-view')).toBeNull();
    eye.click(); flushMicrotasks();
    mounted.detectChanges();
    expect(root.querySelector('app-table-bill-view')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('labels a part-paid table as Partially paid', fakeAsync(() => {
    const root = mount([billed], cashier, true, true);
    expect(root.textContent).toContain('Partially paid');
    expect((root.querySelector('a.live-open') as HTMLAnchorElement).getAttribute('href')).toContain('bill=1');
    discardPeriodicTasks();
  }));

  it('keeps Running, Food ready and Bill printed distinct in the legend', fakeAsync(() => {
    const root = mount([
      row({ tableId: 't-run', label: 'T2', status: 'occupied', sessionId: 's-run', guestCount: 2 }),
    ], all);
    const legend = root.querySelector('.floor-legend') as HTMLElement;
    expect(legend.textContent).toContain('Running');
    expect(legend.textContent).toContain('Food ready');
    expect(legend.textContent).toContain('Bill printed');
    expect(legend.querySelector('[data-key="running"]')).toBeTruthy();
    expect(legend.querySelector('[data-key="food_ready"]')).toBeTruthy();
    expect(legend.querySelector('[data-key="bill_printed"]')).toBeTruthy();
    discardPeriodicTasks();
  }));

  it('counts two merged occupied tables as two open tables', fakeAsync(() => {
    const root = mount([
      row({ tableId: 't-a', label: 'T1', status: 'occupied', sessionId: 's-merged', guestCount: 4 }),
      row({ tableId: 't-b', label: 'T2', status: 'occupied', sessionId: 's-merged', guestCount: 4 }),
    ], all);
    expect(root.querySelector('.floor-stats')?.textContent).toContain('2 open tables');
    expect(root.querySelector('.floor-stats')?.textContent).not.toContain('1 open table');
    discardPeriodicTasks();
  }));

  it('reprints the issued bill from the floor and says when there is none', fakeAsync(() => {
    const root = mount([billed], cashier, true);
    const http = TestBed.inject(HttpTestingController);
    (root.querySelector('[data-action="reprint"]') as HTMLButtonElement).click();
    expect(printer.open).toHaveBeenCalled();
    http.expectOne(r => r.url.endsWith('/billing/sessions/s-7/bill-request')).flush({ status: 'ready', revision: 'R', billId: null });
    flushMicrotasks();
    expect(printer.close).toHaveBeenCalled();
    expect(printer.print).not.toHaveBeenCalled();
    TestBed.inject(HttpTestingController).verify();
    discardPeriodicTasks();
  }));

  const running = row({ tableId: 't-run', label: 'T2', status: 'occupied', sessionId: 's-2', guestCount: 2 });

  it('puts Print bill on a running table and opens the bill over the floor', fakeAsync(() => {
    const root = mount([running], cashier);
    const icon = root.querySelector('[data-action="print-bill"]') as HTMLButtonElement;
    expect(icon.getAttribute('aria-label')).toBe('Print bill for table T2');
    icon.click(); flushMicrotasks(); mounted.detectChanges();
    expect(root.querySelector('app-quick-bill')?.textContent).toContain('Bill · Table T2');
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/billing/sessions/s-2/bill-request'));
    discardPeriodicTasks();
  }));

  it('closes the bill window and says so on the floor once it is printed', fakeAsync(() => {
    const root = mount([running], cashier);
    (root.querySelector('[data-action="print-bill"]') as HTMLButtonElement).click(); flushMicrotasks(); mounted.detectChanges();
    mounted.componentInstance.billPrinted(mounted.componentInstance.printOrder()!); flushMicrotasks(); mounted.detectChanges();
    expect(root.querySelector('app-quick-bill')).toBeNull();
    expect(root.textContent).toContain('Table T2: bill sent to the printer.');
    discardPeriodicTasks();
  }));

  it('hides Print bill from staff who cannot make bills, and once the bill is printed', fakeAsync(() => {
    expect(mount([running], all).querySelector('[data-action="print-bill"]')).toBeNull();
    TestBed.resetTestingModule();
    expect(mount([billed], cashier, true).querySelector('[data-action="print-bill"]')).toBeNull();
    discardPeriodicTasks();
  }));

  const settler = [...cashier, 'payments:collect', 'billing:settle'];

  it('puts Settle on a Bill printed table, opens the bill over the floor and says when it is settled', fakeAsync(() => {
    const root = mount([billed], settler, true);
    const button = root.querySelector('[data-action="quick-settle"]') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Settle bill for table T7');
    button.click(); flushMicrotasks(); mounted.detectChanges();
    const order = mounted.componentInstance.printOrder()!;
    expect(order).toEqual(jasmine.objectContaining({ sessionId: 's-7', tableId: 't-bill', settle: true }));
    mounted.componentInstance.billPaid(order); flushMicrotasks(); mounted.detectChanges();
    expect(root.querySelector('app-quick-bill')).toBeNull();
    expect(root.textContent).toContain('Table T7: bill settled.');
    discardPeriodicTasks();
  }));

  it('hides Settle on running tables and from staff who cannot close bills', fakeAsync(() => {
    expect(mount([running], settler).querySelector('[data-action="quick-settle"]')).toBeNull();
    TestBed.resetTestingModule();
    expect(mount([billed], [...cashier, 'payments:collect'], true).querySelector('[data-action="quick-settle"]')).toBeNull();
    discardPeriodicTasks();
  }));

  it('filters the floor from the status summary and the area tabs', fakeAsync(() => {
    const root = mount([
      row({}),
      row({ tableId: 't-run', label: 'T2', areaId: 'a2', areaName: 'Roof', status: 'occupied', sessionId: 's-run', guestCount: 2 }),
    ], all);
    const press = (selector: string) => { (root.querySelector(selector) as HTMLButtonElement).click(); mounted.detectChanges(); };
    const labels = () => [...root.querySelectorAll('.live-table .name')].map(e => e.textContent);
    expect(root.querySelector('[data-view="all"] strong')?.textContent).toBe('2');
    press('[data-view="occupied"]');
    expect(labels()).toEqual(['T2']);
    press('[data-view="occupied"]');
    expect(labels()).toEqual(['T1', 'T2']);
    press('.area-tabs button:nth-child(3)');
    expect(labels()).toEqual(['T2']);
    expect(root.querySelector('[data-view="available"] strong')?.textContent).toBe('0');
    press('[data-view="available"]');
    expect(root.textContent).toContain('No matching tables');
    discardPeriodicTasks();
  }));

  it('offers Print bill once every KOT is served', fakeAsync(() => {
    mount([running], cashier);
    const served = { sessionId: 's-2', currency: 'INR', draftCount: 0, confirmedCount: 1, cancelledCount: 0, completedCount: 0, draftSubtotal: 0, confirmedSubtotal: 100, sentCount: 1, servedCount: 1 };
    expect(mounted.componentInstance.canPrint(served as never)).toBeTrue();
    discardPeriodicTasks();
  }));
});
