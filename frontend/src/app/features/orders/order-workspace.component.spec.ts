import { signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { Permission, ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { LiveTablesService } from '../../core/tenant/live-tables.service';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { OrderWorkspaceComponent } from './order-workspace.component';
import { OrderWorkspaceStore } from './order-workspace.store';

describe('OrderWorkspaceComponent checkout gate', () => {
  const permissions = signal<readonly Permission[]>(['billing:read', 'orders:read', 'menu:read', 'tables:read', 'tenant:read']);
  const tenant = signal({ tenantId: 'tenant-1', role: 'cashier', permissions: permissions() });

  const routeData:{pos:boolean;waiter?:boolean}={pos:false};
  beforeEach(async () => {
    routeData.waiter=false;
    routeData.pos=false;
    const paramMap = convertToParamMap({ sessionId: 'session-1' });
    const queryParamMap = convertToParamMap({ outlet: 'outlet-1' });
    const order = { id: 'order-1', sessionId: 'session-1', status: 'confirmed' as const, currency: 'INR', version: 1 };
    const api = jasmine.createSpyObj<OrdersService>('OrdersService', ['list', 'details', 'events', 'sessionSummaries','create']);
    api.list.and.returnValue(of({ orders: [order], offset: 0, limit: 50, hasMore: false }));
    api.details.and.returnValue(of({ order, items: [], subtotal: 0 }));
    api.events.and.returnValue(of({ events: [], offset: 0, limit: 50, hasMore: false }));
    api.sessionSummaries.and.returnValue(of([]));
    const http = jasmine.createSpyObj<HttpClient>('HttpClient', ['get']);
    (http.get as unknown as jasmine.Spy).and.callFake((url: string) => of(String(url).includes('effective-prices') ? { variants: [], options: [] } : []));

    TestBed.overrideComponent(OrderWorkspaceComponent, {
      set: { providers: [OrderWorkspaceStore, { provide: LiveTablesRealtimeService, useValue: { state: () => 'subscribed', connect: () => () => undefined } }] }
    });
    await TestBed.configureTestingModule({
      imports: [OrderWorkspaceComponent],
      providers: [
        provideRouter([]),
        PermissionService,
        { provide: OrdersService, useValue: api },
        { provide: HttpClient, useValue: http },
        { provide: LiveTablesService, useValue: { readTakeaways: () => of([]), get: () => of([{ tableId: 'table-1', areaId: 'area-1', areaName: 'Floor', label: '1', seats: 4, status: 'occupied', version: 1, sessionId: 'session-1', guestCount: 2 }]) } },
        { provide: AuthService, useValue: { user: () => ({ id: 'user-1' }) } },
        { provide: TenantService, useValue: { activeTenant: tenant, activeTenantId: () => tenant().tenantId } },
        { provide: OutletSelectionService, useValue: { selected: () => ({ id: 'outlet-1', tenantId: 'tenant-1', isActive: true }), registerBlocker: () => () => undefined } },
        { provide: ActivatedRoute, useValue: { paramMap: of(paramMap), queryParamMap: of(queryParamMap), snapshot: { paramMap, queryParamMap, data: routeData } } }
      ]
    }).compileComponents();
  });

  it('filters the menu by dish name and restores the full list', fakeAsync(() => {
    const http = TestBed.inject(HttpClient);
    const dish = {
      tenantId: 'tenant-1', categoryId: 'mains', basePrice: 280, isAvailable: true,
      variants: [], modifierGroups: [], outletOverrides: []
    };
    (http.get as unknown as jasmine.Spy).and.callFake((url: string) => {
      if (url.endsWith('/categories')) return of([{ id: 'mains', tenantId: 'tenant-1', isActive: true }]);
      if (url.endsWith('/items')) return of([
        { ...dish, id: 'a', name: 'Paneer tikka' },
        { ...dish, id: 'b', name: 'Paneer masala', outletOverrides: [
          { tenantId: 'tenant-1', outletId: 'outlet-1', menuItemId: 'b', isAvailable: false }
        ] },
        { ...dish, id: 'c', name: 'Dal' }
      ]);
      return of({ variants: [], options: [] });
    });
    const fixture = TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    const component = fixture.componentInstance;
    component.search.set(' PANEER ');
    expect(component.visible().map(item => item.id)).toEqual(['a', 'b']);
    component.search.set('');
    expect(component.visible().length).toBe(3);
    fixture.destroy();
    discardPeriodicTasks();
  }));

  function openConfirmedOrder(): ComponentFixture<OrderWorkspaceComponent> {
    tenant.set({ tenantId: 'tenant-1', role: 'cashier', permissions: permissions() });
    const fixture = TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    fixture.componentInstance.selectOrder('order-1');
    tick();
    fixture.detectChanges();
    return fixture;
  }

  it('keeps the menu and checkout mounted when a live update echoes the same order version', fakeAsync(()=>{
    permissions.set(ROLE_PERMISSIONS.cashier);
    const fixture=openConfirmedOrder();
    const component=fixture.componentInstance;
    const find=(selector:string)=>fixture.nativeElement.querySelector(selector);
    const menu=find('#pos-menu-search'), checkout=find('app-checkout');
    expect(menu).toBeTruthy();
    expect(checkout).toBeTruthy();
    const requests=TestBed.inject(HttpClient).get as jasmine.Spy;
    const prior=requests.calls.count();
    component.search.set('Paneer');
    component.remoteDirty.set(true);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    expect(component.remoteDirty()).toBeFalse();
    expect(find('#pos-menu-search')).toBe(menu);
    expect(find('app-checkout')).toBe(checkout);
    expect(component.search()).toBe('Paneer');
    expect(requests.calls.count()).toBe(prior + 3);
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('shows read-only checkout without granting financial mutations', fakeAsync(() => {
    permissions.set(['billing:read', 'orders:read', 'menu:read', 'tables:read', 'tenant:read']);
    const fixture = openConfirmedOrder();
    const checkout = fixture.debugElement.query(By.css('app-checkout'));
    expect(checkout).not.toBeNull();
    expect(checkout.componentInstance.canCheckout()).toBeFalse();
    expect(checkout.componentInstance.canCollect()).toBeFalse();
    discardPeriodicTasks();
  }));

  it('does not expose checkout or empty-order dispatch in waiter presentation even with broader grants', fakeAsync(() => {
    routeData.waiter=true;
    permissions.set([...ROLE_PERMISSIONS.cashier,'kot:create','guests:read','guests:manage']);
    const fixture=openConfirmedOrder();
    expect(fixture.componentInstance.isWaiter).toBeTrue();
    expect(fixture.debugElement.query(By.css('app-waiter-payable'))).toBeNull();
    expect(fixture.debugElement.query(By.css('app-checkout'))).toBeNull();
    expect(fixture.debugElement.query(By.css('app-kot-dispatch'))).toBeNull();
    expect(fixture.debugElement.query(By.css('app-dining-customer'))).toBeNull();
    expect(fixture.componentInstance.canCancel()).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('Back to waiter tables');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('starts a separate empty waiter cart only after kitchen verification', fakeAsync(() => {
    routeData.waiter=true;
    permissions.set([...ROLE_PERMISSIONS.waiter]);
    const api=TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    api.sessionSummaries.and.returnValue(of([{sessionId:'session-1',currency:'INR',draftCount:0,
      confirmedCount:1,completedCount:0,cancelledCount:0,draftSubtotal:0,confirmedSubtotal:100}]));
    const fixture=openConfirmedOrder();
    const component=fixture.componentInstance;
    const start=fixture.nativeElement.querySelector('.order-panel .book-primary') as HTMLButtonElement;
    expect(start.textContent).toContain('Add another round');
    expect(fixture.nativeElement.textContent).toContain('Read-only round');
    component.kitchenChecked.set(true);
    component.kitchenRecorded.set(false);
    fixture.detectChanges();
    expect(start.disabled).toBeTrue();
    void component.createDraft();
    expect(api.create).not.toHaveBeenCalled();
    component.kitchenRecorded.set(true);
    fixture.detectChanges();
    expect(start.disabled).toBeFalse();
    api.create.and.callFake((_,id,sessionId)=>{
      const order={id,sessionId,status:'draft' as const,currency:'INR',version:0};
      api.details.and.returnValue(of({order,items:[],subtotal:0}));
      return of(order);
    });
    start.click();tick();fixture.detectChanges();tick(20);
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.create.calls.mostRecent().args[3]).toBeTrue();
    expect(component.details()?.order.id).not.toBe('order-1');
    expect(component.details()?.order.status).toBe('draft');
    expect(component.cartCount()).toBe(0);
    expect(component.orders().some(o=>o.id==='order-1'&&o.status==='confirmed')).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Editing this cart only');
    fixture.destroy();discardPeriodicTasks();
  }));

  it('keeps a later POS round off the ticket that was already sent', fakeAsync(() => {
    routeData.pos = true;
    routeData.waiter = false;
    permissions.set([...ROLE_PERMISSIONS.waiter]);
    const api = TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    api.sessionSummaries.and.returnValue(of([{ sessionId: 'session-1', currency: 'INR', draftCount: 0,
      confirmedCount: 1, completedCount: 0, cancelledCount: 0, draftSubtotal: 0, confirmedSubtotal: 200 }]));
    const fixture = openConfirmedOrder();
    permissions.set([...ROLE_PERMISSIONS.waiter]);
    fixture.detectChanges();
    const start = fixture.nativeElement.querySelector('.order-panel .book-primary') as HTMLButtonElement;
    expect(start.textContent).toContain('Add another round');
    expect(fixture.nativeElement.textContent).toContain('Running bill');
    expect(fixture.nativeElement.textContent).toContain('Round 1');
    fixture.componentInstance.kitchenChecked.set(true);
    fixture.componentInstance.kitchenRecorded.set(true);
    fixture.detectChanges();
    api.create.and.callFake((_, id, sessionId) => {
      const order = { id, sessionId, status: 'draft' as const, currency: 'INR', version: 0 };
      api.details.and.returnValue(of({ order, items: [], subtotal: 0 }));
      return of(order);
    });
    start.click();
    tick();
    fixture.detectChanges();
    expect(api.create.calls.mostRecent().args[3]).toBeTrue();
    expect(fixture.componentInstance.orders().some(order => order.id === 'order-1' && order.status === 'confirmed')).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('not dispatched again');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('enables checkout for a caller with financial permissions', fakeAsync(() => {
    permissions.set(ROLE_PERMISSIONS.cashier);
    const fixture = openConfirmedOrder();
    const checkout = fixture.debugElement.query(By.css('app-checkout'));
    expect(checkout).not.toBeNull();
    expect(checkout.componentInstance.canCheckout()).toBeTrue();
    expect(checkout.componentInstance.canCollect()).toBeTrue();
    discardPeriodicTasks();
  }));
});
