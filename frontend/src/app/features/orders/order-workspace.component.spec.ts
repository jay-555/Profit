import { signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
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
    const paramMap = convertToParamMap({ sessionId: 'session-1' });
    const queryParamMap = convertToParamMap({ outlet: 'outlet-1' });
    const order = { id: 'order-1', sessionId: 'session-1', status: 'confirmed' as const, currency: 'INR', version: 1 };
    const api = jasmine.createSpyObj<OrdersService>('OrdersService', ['list', 'details', 'events', 'sessionSummaries','create','update']);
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
        { provide: ActivatedRoute, useValue: { paramMap: of(paramMap), queryParamMap: of(queryParamMap), snapshot: { paramMap, queryParamMap, data: routeData } } }
      ]
    }).compileComponents();
  });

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

  function waiterDraft(){
    routeData.waiter=true;
    permissions.set([...ROLE_PERMISSIONS.waiter]);
    const api=TestBed.inject(OrdersService) as jasmine.SpyObj<OrdersService>;
    const order={id:'order-1',sessionId:'session-1',status:'draft' as const,currency:'INR',version:2,createdAt:'2026-12-17T07:00:00Z'};
    api.list.and.returnValue(of({orders:[order],offset:0,limit:50,hasMore:false}));
    api.details.and.returnValue(of({order,items:[{id:'line-1',menuItemId:'tea',itemName:'Masala tea',
      quantity:2,variantName:null,variantId:null,taxCategory:'food',unitPrice:100,modifiers:[],lineTotal:200,notes:null}],subtotal:200}));
    const fixture=openConfirmedOrder();
    const component=fixture.componentInstance;
    const root=fixture.nativeElement as HTMLElement;
    root.style.cssText='display:block;width:330px';
    Object.defineProperty(component,'visible',{value:()=>[{name:'Masala tea',id:'tea',price:100,available:true,dietaryType:'Vegetarian'}]});
    fixture.detectChanges();
    return {fixture,component,root,api};
  }

  it('keeps the focused waiter field visible when the viewport shrinks',fakeAsync(()=>{
    const {fixture,root}=waiterDraft();
    const field=root.querySelector<HTMLInputElement>('#pos-menu-search')!;
    field.focus();tick(30);
    spyOn(field,'getBoundingClientRect').and.returnValue(new DOMRect(0,window.innerHeight+100,200,44));
    const scroll=spyOn(field,'scrollIntoView');
    window.dispatchEvent(new Event('resize'));tick(30);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(field);
    fixture.destroy();discardPeriodicTasks();
  }));

  it('announces slow saves once and prevents duplicate quantity changes',fakeAsync(()=>{
    const {fixture,root,component,api}=waiterDraft();
    const response=new Subject<NonNullable<ReturnType<typeof component.details>>>();
    api.update.and.returnValue(response);
    component.showWaiterCart();fixture.detectChanges();tick(30);
    const plus=root.querySelector<HTMLButtonElement>('[aria-label="Increase Masala tea"]')!;
    const before=component.details()!;
    plus.click();plus.click();fixture.detectChanges();
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(plus.disabled).toBeTrue();
    const status=root.querySelector('.waiter-progress')!;
    tick(799);fixture.detectChanges();expect(status.textContent).toBe('');
    tick(1);fixture.detectChanges();expect(status.textContent).toContain('Saving order');
    response.next({...before,order:{...before.order,version:3},items:[{...before.items[0],quantity:3,lineTotal:300}],subtotal:300});
    tick();fixture.detectChanges();
    expect(component.cartCount()).toBe(3);
    expect(status.textContent).toBe('');
    fixture.destroy();discardPeriodicTasks();
  }));

  it('returns from a two-item cart to the same waiter menu without creating a new order', fakeAsync(()=>{
    const {fixture,component,root,api}=waiterDraft();
    expect(root.querySelector('.stepper strong')?.textContent).toBe('2');
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
    const button=root.querySelector<HTMLButtonElement>('.view-cart')!;
    expect(component.menuQuantities().get('tea')?.quantity).toBe(2);
    expect(button.textContent).toContain('2 items');
    expect(button.textContent).toContain('200.00');
    expect(root.textContent).not.toContain('order-1');
    button.click();fixture.detectChanges();tick(30);
    expect(component.waiterMenu()).toBeFalse();
    expect(root.querySelector('#selected-round')?.textContent).toContain('Current order');
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
    root.querySelector<HTMLButtonElement>('.add-more')!.click();fixture.detectChanges();tick(30);
    expect(component.waiterMenu()).toBeTrue();
    expect(component.cartCount()).toBe(2);
    expect(api.create).not.toHaveBeenCalled();
    fixture.destroy();discardPeriodicTasks();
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
    expect(start.textContent).toContain('Add more items');
    expect(fixture.nativeElement.textContent).toContain('Order details are read-only');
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
    expect(fixture.nativeElement.querySelector('.round-nav')).toBeNull();
    expect(component.waiterMenu()).toBeTrue();
    const cart=fixture.nativeElement.querySelector('.view-cart') as HTMLButtonElement;
    expect(cart.textContent).toContain('View cart');
    cart.click();fixture.detectChanges();tick(20);
    expect(component.waiterMenu()).toBeFalse();
    expect(fixture.nativeElement.querySelector('.view-cart')).toBeNull();
    fixture.nativeElement.querySelector('.add-more').click();fixture.detectChanges();tick(20);
    expect(component.waiterMenu()).toBeTrue();
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(component.orders().some(o=>o.id==='order-1'&&o.status==='confirmed')).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Editing this cart only');
    fixture.destroy();discardPeriodicTasks();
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
