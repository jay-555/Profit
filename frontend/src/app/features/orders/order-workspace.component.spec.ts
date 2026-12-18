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

  beforeEach(async () => {
    const paramMap = convertToParamMap({ sessionId: 'session-1' });
    const queryParamMap = convertToParamMap({ outlet: 'outlet-1' });
    const order = { id: 'order-1', sessionId: 'session-1', status: 'confirmed' as const, currency: 'INR', version: 1 };
    const api = jasmine.createSpyObj<OrdersService>('OrdersService', ['list', 'details', 'events', 'sessionSummaries']);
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
        { provide: LiveTablesService, useValue: { get: () => of([{ tableId: 'table-1', areaId: 'area-1', areaName: 'Floor', label: '1', seats: 4, status: 'occupied', version: 1, sessionId: 'session-1', guestCount: 2 }]) } },
        { provide: AuthService, useValue: { user: () => ({ id: 'user-1' }) } },
        { provide: TenantService, useValue: { activeTenant: tenant, activeTenantId: () => tenant().tenantId } },
        { provide: OutletSelectionService, useValue: { selected: () => ({ id: 'outlet-1', tenantId: 'tenant-1', isActive: true }), registerBlocker: () => () => undefined } },
        { provide: ActivatedRoute, useValue: { paramMap: of(paramMap), queryParamMap: of(queryParamMap), snapshot: { paramMap, queryParamMap, data: { pos: false } } } }
      ]
    }).compileComponents();
  });

  it('combines dish search with outlet availability and clears both filters', fakeAsync(() => {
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
    component.availableOnly.set(true);
    expect(component.visible().map(item => item.id)).toEqual(['a']);
    component.clearMenuFilters();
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
    expect(requests.calls.count()).toBe(prior);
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
