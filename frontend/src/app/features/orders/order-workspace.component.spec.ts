import { signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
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
  const floor = jasmine.createSpyObj<LiveTablesService>('LiveTablesService', ['get', 'readTakeaways']);

  const routeData:{pos:boolean;waiter?:boolean}={pos:false};
  const realtime={
    state:()=>'subscribed' as const,
    invalidate:()=>{},
    connect:(_tenant:string,_outlet:string,_user:string,changed:()=>void)=>{
      realtime.invalidate=changed;
      return ()=>undefined;
    }
  };
  beforeEach(async () => {
    routeData.waiter=false;
    routeData.pos=false;
    realtime.invalidate=()=>{};
    const paramMap = convertToParamMap({ sessionId: 'session-1' });
    const queryParamMap = convertToParamMap({ outlet: 'outlet-1' });
    const order = { id: 'order-1', sessionId: 'session-1', status: 'confirmed' as const, currency: 'INR', version: 1 };
    const api = jasmine.createSpyObj<OrdersService>('OrdersService', ['list', 'details', 'events', 'sessionSummaries','create','sendRound','addFirstItem','visit','add']);
    api.list.and.returnValue(of({ orders: [order], offset: 0, limit: 50, hasMore: false }));
    api.details.and.returnValue(of({ order, items: [], subtotal: 0 }));
    api.events.and.returnValue(of({ events: [], offset: 0, limit: 50, hasMore: false }));
    api.sessionSummaries.and.returnValue(of([]));
    api.visit.and.returnValue(of({ sessionId: 'session-1', kind: 'dine-in', pickupToken: null, guestCount: 2, tables: [{ areaName: 'Floor', label: '1', guestCount: 2 }] }));
    const http = jasmine.createSpyObj<HttpClient>('HttpClient', ['get']);
    (http.get as unknown as jasmine.Spy).and.callFake((url: string) => of(String(url).includes('effective-prices') ? { variants: [], options: [] } : []));
    floor.readTakeaways.and.returnValue(of([]));
    floor.get.and.returnValue(of([{ tableId: 'table-1', areaId: 'area-1', areaName: 'Floor', label: '1', seats: 4, status: 'occupied', version: 1, sessionId: 'session-1', guestCount: 2 }]));

    TestBed.overrideComponent(OrderWorkspaceComponent, {
      set: { providers: [OrderWorkspaceStore, { provide: LiveTablesRealtimeService, useValue: realtime }] }
    });
    await TestBed.configureTestingModule({
      imports: [OrderWorkspaceComponent],
      providers: [
        provideRouter([]),
        PermissionService,
        { provide: OrdersService, useValue: api },
        { provide: HttpClient, useValue: http },
        { provide: LiveTablesService, useValue: floor },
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

  it('does not reload a subscribed workspace after 30 seconds', fakeAsync(() => {
    permissions.set(ROLE_PERMISSIONS.cashier);
    const fixture=openConfirmedOrder();
    const api=TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    const prior=api.list.calls.count();
    const menu=fixture.nativeElement.querySelector('#pos-menu-search');
    expect(menu).toBeTruthy();
    tick(30000);
    fixture.detectChanges();
    expect(api.list.calls.count()).toBe(prior);
    expect(fixture.nativeElement.querySelector('#pos-menu-search')).toBe(menu);
    expect(fixture.nativeElement.textContent).not.toContain('Loading session and menu');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('refreshes quantities from a live order update without unmounting the menu', fakeAsync(() => {
    permissions.set(ROLE_PERMISSIONS.cashier);
    tenant.set({ tenantId: 'tenant-1', role: 'cashier', permissions: permissions() });
    const api=TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    const order={ id:'order-1', sessionId:'session-1', status:'draft' as const, currency:'INR', version:1 };
    const line={ id:'line-1', menuItemId:'paneer', variantId:null, itemName:'Paneer', variantName:null,
      taxCategory:'standard', unitPrice:125, quantity:1, notes:null, modifiers:[], lineTotal:125 };
    api.list.and.returnValue(of({ orders:[order], offset:0, limit:50, hasMore:false }));
    api.details.and.returnValue(of({ order, items:[line], subtotal:125 }));
    const fixture=TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    fixture.componentInstance.selectOrder(order.id);
    tick();
    fixture.detectChanges();
    const menu=fixture.nativeElement.querySelector('#pos-menu-search');
    expect(menu).toBeTruthy();
    expect(fixture.componentInstance.details()?.items[0].quantity).toBe(1);
    const updated={ ...order, version:2 };
    api.list.and.returnValue(of({ orders:[updated], offset:0, limit:50, hasMore:false }));
    api.details.and.returnValue(of({ order:updated, items:[{ ...line, quantity:2, lineTotal:250 }], subtotal:250 }));
    realtime.invalidate();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#pos-menu-search')).toBe(menu);
    expect(fixture.nativeElement.textContent).not.toContain('Loading session and menu');
    tick();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#pos-menu-search')).toBe(menu);
    expect(fixture.componentInstance.details()?.items[0].quantity).toBe(2);
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('delays a live refresh until unsaved notes are discarded', fakeAsync(() => {
    permissions.set(ROLE_PERMISSIONS.waiter);
    tenant.set({ tenantId: 'tenant-1', role: 'waiter', permissions: permissions() });
    const api=TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    const order={ id:'order-1', sessionId:'session-1', status:'draft' as const, currency:'INR', version:1 };
    const line={ id:'line-1', menuItemId:'paneer', variantId:null, itemName:'Paneer', variantName:null,
      taxCategory:'standard', unitPrice:125, quantity:1, notes:null, modifiers:[], lineTotal:125 };
    api.list.and.returnValue(of({ orders:[order], offset:0, limit:50, hasMore:false }));
    api.details.and.returnValue(of({ order, items:[line], subtotal:125 }));
    const fixture=TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    const component=fixture.componentInstance;
    component.selectOrder(order.id);
    tick();
    fixture.detectChanges();
    component.editNote(component.details()!.items[0],'Hold the chilli');
    fixture.detectChanges();
    const prior=api.list.calls.count();
    realtime.invalidate();
    fixture.detectChanges();
    expect(component.remoteDirty()).toBeTrue();
    expect(component.notesEditing()).toBeTrue();
    expect(api.list.calls.count()).toBe(prior);
    expect(fixture.nativeElement.textContent).toContain('Updates are waiting for the current edit to finish.');
    component.discardEdits();
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    expect(component.remoteDirty()).toBeFalse();
    expect(api.list.calls.count()).toBeGreaterThan(prior);
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('shows the loading state on the first workspace read', fakeAsync(() => {
    permissions.set(ROLE_PERMISSIONS.cashier);
    tenant.set({ tenantId: 'tenant-1', role: 'cashier', permissions: permissions() });
    const http=TestBed.inject(HttpClient);
    (http.get as unknown as jasmine.Spy).and.returnValue(NEVER);
    const api=TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    api.list.and.returnValue(NEVER);
    const fixture=TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Loading session and menu');
    expect(fixture.nativeElement.querySelector('#pos-menu-search')).toBeNull();
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('keeps the last workspace when a background refresh fails', fakeAsync(() => {
    permissions.set(ROLE_PERMISSIONS.cashier);
    const fixture=openConfirmedOrder();
    const menu=fixture.nativeElement.querySelector('#pos-menu-search');
    expect(menu).toBeTruthy();
    const api=TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    api.list.and.returnValue(throwError(() => new HttpErrorResponse({ status:0 })));
    realtime.invalidate();
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#pos-menu-search')).toBe(menu);
    expect(fixture.nativeElement.textContent).toContain('Unable to reach the server');
    expect(fixture.nativeElement.textContent).not.toContain('Loading session and menu');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('reviews a round and retries the same kitchen send after losing the response', fakeAsync(() => {
    routeData.pos = true;
    permissions.set(ROLE_PERMISSIONS.owner);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: permissions() });
    const api = TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    const order = { id: '52a8d40e-93a8-4a5d-9171-acd48abf32f2', sessionId: 'session-1',
      status: 'draft' as const, currency: 'INR', version: 1 };
    const items = [{ id: 'line-1', menuItemId: 'menu-1', variantId: null, itemName: 'Tea',
      variantName: null, taxCategory: 'standard', unitPrice: 100, quantity: 1, notes: null,
      modifiers: [], lineTotal: 100 }];
    api.list.and.returnValue(of({ orders: [order], offset: 0, limit: 50, hasMore: false, unifiedDispatch: true }));
    api.details.and.returnValue(of({ order, items, subtotal: 100 }));
    api.sendRound.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    const fixture = TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    const component = fixture.componentInstance;
    component.selectOrder(order.id);
    tick();
    fixture.detectChanges();
    component.beginReview('confirm');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Send this round to kitchen?');
    void component.submitReview();
    tick();
    const first = api.sendRound.calls.mostRecent().args;
    expect(first[1]).toBe(order.id);
    expect(first[2].expectedSubtotal).toBe(100);
    expect(component.confirmationPending()?.send).toEqual(first[2]);
    const updated = { ...order, status: 'confirmed' as const, version: 2 };
    api.details.and.returnValue(of({ order: updated, items, subtotal: 100 }));
    api.sendRound.and.returnValue(of({ orderId: order.id, version: 2, ticketIds: ['ticket-1'] }));
    void component.retryRoundSend();
    tick();
    expect(api.sendRound.calls.mostRecent().args).toEqual(first);
    expect(component.confirmationPending()).toBeNull();
    expect(component.details()?.order.status).toBe('confirmed');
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
    expect(fixture.nativeElement.textContent).toContain('Send this round to the kitchen before adding another.');
    expect(fixture.nativeElement.textContent).toContain('Round 1');
    expect(fixture.nativeElement.textContent).not.toContain('Add another round');
    fixture.componentInstance.kitchenChecked.set(true);
    fixture.componentInstance.kitchenRecorded.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Add more items');
    expect(fixture.componentInstance.orders().some(order => order.id === 'order-1' && order.status === 'confirmed')).toBeTrue();
    expect(fixture.componentInstance.details()?.order.status).toBe('confirmed');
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

  it('uses session billing on POS for a consolidated dine-in visit', fakeAsync(() => {
    routeData.pos = true;
    permissions.set(ROLE_PERMISSIONS.owner);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: permissions() });
    const api = TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    const order = { id: 'order-1', sessionId: 'session-1', status: 'confirmed' as const, currency: 'INR', version: 2 };
    api.list.and.returnValue(of({ orders: [order], offset: 0, limit: 50, hasMore: false, billingMode: 'session' }));
    api.details.and.returnValue(of({ order, items: [{ id: 'line-1', menuItemId: 'paneer', variantId: null, itemName: 'Paneer', variantName: null, taxCategory: 'standard', unitPrice: 125, quantity: 1, notes: null, modifiers: [], lineTotal: 125 }], subtotal: 125 }));
    const http = TestBed.inject(HttpClient);
    (http.get as unknown as jasmine.Spy).and.callFake((url: string) => {
      if (String(url).includes('bill-requests')) return of({ items: [], offset: 0, limit: 20 });
      if (String(url).includes('/estimate')) return of({ sessionId: 'session-1', revision: 'A'.repeat(64), confirmedPayableMinor: 13126 });
      return of(String(url).includes('effective-prices') ? { variants: [], options: [] } : []);
    });
    const fixture = openConfirmedOrder();
    expect(fixture.debugElement.query(By.css('app-pos-session-billing'))).not.toBeNull();
    expect(fixture.debugElement.query(By.css('app-checkout'))).toBeNull();
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('starts a session cart with the first valid dish and no empty draft', fakeAsync(() => {
    routeData.pos = true;
    permissions.set(ROLE_PERMISSIONS.owner);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: permissions() });
    const api = TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    api.list.and.returnValue(of({ orders: [], offset: 0, limit: 50, hasMore: false, billingMode: 'session', unifiedDispatch: true }));
    api.details.and.returnValue(of({
      order: { id: 'order-new', sessionId: 'session-1', status: 'draft', currency: 'INR', version: 1 },
      items: [{ id: 'line-new', menuItemId: 'paneer', variantId: null, itemName: 'Paneer', variantName: null,
        taxCategory: 'standard', unitPrice: 125, quantity: 1, notes: null, modifiers: [], lineTotal: 125 }],
      subtotal: 125
    }));
    api.addFirstItem.and.callFake((_scope, _session, request) => of({ orderId: 'order-new', itemId: request.itemId, version: 1 }));
    const http = TestBed.inject(HttpClient) as jasmine.SpyObj<HttpClient>;
    (http.get as unknown as jasmine.Spy).and.callFake((url: string) => {
      if (String(url).includes('effective-prices')) return of({ variants: [], options: [] });
      if (String(url).endsWith('/categories')) return of([{ id: 'mains', tenantId: 'tenant-1', name: 'Mains', isActive: true, archivedAt: null, sortOrder: 0 }]);
      if (String(url).includes('/items')) return of([{
        id: 'paneer', tenantId: 'tenant-1', categoryId: 'mains', name: 'Paneer', description: null, dietaryType: 'veg',
        basePrice: 125, isAvailable: true, archivedAt: null, outletOverrides: [], variants: [], modifierGroups: []
      }]);
      return of([]);
    });
    const fixture = TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Choose a dish from the menu to start the cart.');
    expect(api.create).not.toHaveBeenCalled();
    void fixture.componentInstance.addDish('paneer');
    tick();
    fixture.detectChanges();
    expect(api.addFirstItem).toHaveBeenCalled();
    expect(api.create).not.toHaveBeenCalled();
    expect(fixture.componentInstance.details()?.items[0].itemName).toBe('Paneer');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('resumes the single POS draft when an occupied table opens the session', fakeAsync(() => {
    routeData.pos = true;
    permissions.set(ROLE_PERMISSIONS.owner);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: permissions() });
    const api = TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    const draft = { id: 'order-draft', sessionId: 'session-1', status: 'draft' as const, currency: 'INR', version: 1 };
    api.list.and.returnValue(of({ orders: [draft], offset: 0, limit: 50, hasMore: false, billingMode: 'session' }));
    api.details.and.returnValue(of({
      order: draft,
      items: [{ id: 'line-1', menuItemId: 'paneer', variantId: null, itemName: 'Paneer', variantName: null,
        taxCategory: 'standard', unitPrice: 100, quantity: 1, notes: null, modifiers: [], lineTotal: 100 }],
      subtotal: 100
    }));
    const http = TestBed.inject(HttpClient) as jasmine.SpyObj<HttpClient>;
    (http.get as unknown as jasmine.Spy).and.callFake((url: string) => {
      if (String(url).includes('effective-prices')) return of({ variants: [], options: [] });
      if (String(url).endsWith('/categories')) return of([{ id: 'mains', tenantId: 'tenant-1', name: 'Mains', isActive: true, archivedAt: null, sortOrder: 0 }]);
      if (String(url).includes('/items')) return of([{
        id: 'paneer', tenantId: 'tenant-1', categoryId: 'mains', name: 'Paneer', description: null, dietaryType: 'veg',
        basePrice: 100, isAvailable: true, archivedAt: null, outletOverrides: [], variants: [], modifierGroups: []
      }]);
      return of([]);
    });
    const fixture = TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    expect(api.details).toHaveBeenCalledWith(jasmine.objectContaining({ outletId: 'outlet-1' }), 'order-draft');
    expect(fixture.nativeElement.textContent).toContain('1 item in cart');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('keeps POS checkout on the confirmed round chosen from round history', fakeAsync(() => {
    routeData.pos = true;
    permissions.set(ROLE_PERMISSIONS.owner);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: permissions() });
    const api = TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    const newer = { id: 'order-new', sessionId: 'session-1', status: 'confirmed' as const, currency: 'INR', version: 2 };
    const older = { id: 'order-old', sessionId: 'session-1', status: 'confirmed' as const, currency: 'INR', version: 2 };
    const line = { id: 'line-1', menuItemId: 'tea', variantId: null, itemName: 'Tea', variantName: null,
      taxCategory: 'standard', unitPrice: 100, quantity: 1, notes: null, modifiers: [], lineTotal: 100 };
    api.list.and.returnValue(of({ orders: [newer, older], offset: 0, limit: 50, hasMore: false }));
    api.details.and.callFake((_scope, id) => of({ order: id === older.id ? older : newer, items: [line], subtotal: 100 }));
    api.sessionSummaries.and.returnValue(of([{ sessionId: 'session-1', currency: 'INR', draftCount: 0,
      confirmedCount: 2, completedCount: 0, cancelledCount: 0, draftSubtotal: 0, confirmedSubtotal: 200 }]));
    const fixture = TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    expect(api.details).not.toHaveBeenCalled();
    expect(fixture.componentInstance.details()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Round history');
    expect(fixture.nativeElement.textContent).toContain('Open billing');
    fixture.componentInstance.selectOrder(older.id);
    tick();
    fixture.detectChanges();
    void fixture.componentInstance.goToPosSection('billing');
    tick();
    fixture.detectChanges();
    // POS bills on the Bill & Settle screen; the classic checkout stays for the back office.
    expect(fixture.debugElement.query(By.css('app-checkout'))).toBeNull();
    const checkout = fixture.debugElement.query(By.css('app-order-bill'));
    expect(checkout).not.toBeNull();
    expect(checkout.componentInstance.orderId()).toBe(older.id);
    expect(fixture.componentInstance.details()?.order.id).toBe(older.id);
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('leaves ambiguous POS drafts unopened until staff choose one', fakeAsync(() => {
    routeData.pos = true;
    permissions.set(ROLE_PERMISSIONS.owner);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: permissions() });
    const api = TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    api.list.and.returnValue(of({
      orders: [
        { id: 'draft-a', sessionId: 'session-1', status: 'draft', currency: 'INR', version: 1 },
        { id: 'draft-b', sessionId: 'session-1', status: 'draft', currency: 'INR', version: 1 }
      ],
      offset: 0, limit: 50, hasMore: false, billingMode: 'session'
    }));
    const fixture = TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    expect(api.details).not.toHaveBeenCalled();
    expect(fixture.componentInstance.details()).toBeNull();
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('asks to send, discard, or keep editing when POS leaves with unsent items', fakeAsync(() => {
    routeData.pos = true;
    permissions.set(ROLE_PERMISSIONS.owner);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: permissions() });
    const api = TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    const draft = { id: 'order-draft', sessionId: 'session-1', status: 'draft' as const, currency: 'INR', version: 1 };
    api.list.and.returnValue(of({ orders: [draft], offset: 0, limit: 50, hasMore: false }));
    api.details.and.returnValue(of({
      order: draft,
      items: [{ id: 'line-1', menuItemId: 'paneer', variantId: null, itemName: 'Paneer', variantName: null,
        taxCategory: 'standard', unitPrice: 100, quantity: 1, notes: null, modifiers: [], lineTotal: 100 }],
      subtotal: 100
    }));
    const fixture = TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    fixture.componentInstance.leavePos();
    fixture.detectChanges();
    expect(fixture.componentInstance.leavePrompt()).toBeTrue();
    expect(fixture.nativeElement.querySelector('.pos-leave-dialog button.book-primary').textContent).toContain('Send to kitchen');
    expect(fixture.nativeElement.textContent).toContain('Keep editing');
    fixture.componentInstance.keepEditing();
    expect(fixture.componentInstance.leavePrompt()).toBeFalse();
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('shows takeaway pickup details when the visit has no table', fakeAsync(() => {
    routeData.pos = true;
    permissions.set(ROLE_PERMISSIONS.owner);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: permissions() });
    const api = TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    api.visit.and.returnValue(of({
      sessionId: 'session-1', kind: 'takeaway', pickupToken: 'P001', guestCount: 1, tables: []
    }));
    api.list.and.returnValue(of({ orders: [], offset: 0, limit: 50, hasMore: false }));
    floor.get.and.returnValue(of([]));
    const fixture = TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Takeaway');
    expect(fixture.nativeElement.textContent).toContain('Takeaway Token P001');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('copies the last sent round into the current draft', fakeAsync(() => {
    routeData.pos = true;
    permissions.set(ROLE_PERMISSIONS.owner);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: permissions() });
    const api = TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    const sent = { id: 'order-sent', sessionId: 'session-1', status: 'confirmed' as const, currency: 'INR', version: 2 };
    const draft = { id: 'order-draft', sessionId: 'session-1', status: 'draft' as const, currency: 'INR', version: 1 };
    const line = { id: 'line-1', menuItemId: 'paneer', variantId: null, itemName: 'Paneer', variantName: null,
      taxCategory: 'standard', unitPrice: 100, quantity: 2, notes: 'less spicy', modifiers: [], lineTotal: 200 };
    api.list.and.returnValue(of({ orders: [sent, draft], offset: 0, limit: 50, hasMore: false }));
    api.details.and.callFake((_scope, id: string) => of({
      order: id === draft.id ? draft : sent,
      items: id === draft.id ? [] : [line],
      subtotal: id === draft.id ? 0 : 200
    }));
    api.add.and.returnValue(of({
      order: { ...draft, version: 2 },
      items: [{ ...line, id: 'line-2' }],
      subtotal: 200
    }));
    const fixture = TestBed.createComponent(OrderWorkspaceComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    fixture.componentInstance.selectOrder(draft.id);
    tick();
    fixture.detectChanges();
    void fixture.componentInstance.repeatLastRound();
    tick();
    fixture.detectChanges();
    expect(api.add).toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Last round copied into the current cart.');
    fixture.destroy();
    discardPeriodicTasks();
  }));
});
