import { signal } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks, discardPeriodicTasks, tick } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import { WaiterSessionOpening } from '../waiter/waiter-session-opening';
import { WaiterSessionRetrieval } from '../waiter/waiter-session-retrieval';
import { LiveTablesComponent } from './live-tables.component';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { OrderPage } from '../../core/models/order.models';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';

describe('Waiter floor realtime integration',()=>{
 const tenant='10000000-0000-0000-0000-000000000001',outlet='30000000-0000-0000-0000-000000000001';
 const table:LiveTable={tableId:'40000000-0000-0000-0000-000000000001',areaId:'40000000-0000-0000-0000-000000000002',areaName:'Ground',label:'T01',seats:4,status:'occupied',version:1,sessionId:'50000000-0000-0000-0000-000000000001',guestCount:2};
 const initial:OrderPage={orders:[{id:'60000000-0000-0000-0000-000000000001',sessionId:table.sessionId!,status:'confirmed',currency:'INR',version:1}],offset:0,limit:50,hasMore:false};
 function setup(){
   let row=table,page=initial,subtotal=100;
   const grants=signal(['tables:read','menu:read','orders:read','kot:read']);
   const revision=signal(0);
   const selected=signal({id:outlet,tenantId:tenant,name:'Outlet',isActive:true});
   const state=signal<'offline'|'connecting'|'subscribed'|'reconnecting'>('subscribed');
   let floorChanged=()=>{},ordersChanged=()=>{},kitchenChanged=()=>{};
   const stop=jasmine.createSpy('stop');
   const realtime={state,connect:jasmine.createSpy('connect').and.callFake((_t:string,_o:string,_u:string,f:()=>void,o:()=>void,k:()=>void)=>{floorChanged=f;ordersChanged=o;kitchenChanged=k;return stop;})};
   const api=jasmine.createSpyObj('LiveTablesService',['get','getOne','listWaiters']);
   api.get.and.callFake(()=>of([row]));api.getOne.and.callFake(()=>of(row));api.listWaiters.and.returnValue(of([]));
   const orders=jasmine.createSpyObj('OrdersService',['list','sessionSummaries']);
   orders.list.and.callFake(()=>of(page));orders.sessionSummaries.and.callFake(()=>of([{sessionId:table.sessionId,currency:'INR',draftCount:0,confirmedCount:page.orders.length,cancelledCount:0,completedCount:0,draftSubtotal:0,confirmedSubtotal:subtotal}]));
   TestBed.configureTestingModule({imports:[LiveTablesComponent],providers:[provideRouter([]),
     {provide:ActivatedRoute,useValue:{snapshot:{data:{waiter:true}}}},
     {provide:TenantService,useValue:{activeTenant:signal({tenantId:tenant}),accessRevision:revision}},
     {provide:OutletSelectionService,useValue:{selected,selectionRevision:signal(0),registerBlocker:()=>()=>{}}},
     {provide:AuthService,useValue:{user:signal({id:'user'})}},
     {provide:PermissionService,useValue:{hasPermission:(p:string)=>grants().includes(p),hasAllPermissions:(ps:string[])=>ps.every(p=>grants().includes(p))}},
     {provide:LiveTablesService,useValue:api},{provide:OrdersService,useValue:orders}]});
   TestBed.overrideComponent(LiveTablesComponent,{set:{template:'',providers:[{provide:LiveTablesRealtimeService,useValue:realtime},WaiterSessionOpening,WaiterSessionRetrieval]}});
   return {api,orders,grants,revision,selected,state,stop,changeFloor:()=>floorChanged(),changeOrders:()=>ordersChanged(),changeKitchen:()=>kitchenChanged(),setRow:(v:LiveTable)=>row=v,setPage:(v:OrderPage,total:number)=>{page=v;subtotal=total;}};
 }
 function settle(fixture:any){for(let i=0;i<8;i++){fixture.detectChanges();flushMicrotasks();}}
 function select(fixture:any){
   const c=fixture.componentInstance as LiveTablesComponent;
   void c.retrieveWaiterSession({scopeKey:c.waiterScopeKey(),tableId:table.tableId,sessionId:table.sessionId!,version:table.version});settle(fixture);
 }
 it('invalidates and reloads on order and kitchen events; closes on table replacement',fakeAsync(()=>{
   const t=setup();const fixture=TestBed.createComponent(LiveTablesComponent);settle(fixture);select(fixture);
   const c=fixture.componentInstance;expect(c.waiterSession()?.page.orders.length).toBe(1);
   t.setPage({...initial,orders:[...initial.orders,{...initial.orders[0],id:'60000000-0000-0000-0000-000000000002'}]},200);
   t.changeOrders();expect(c.waiterSession()).toBeNull();settle(fixture);
   expect(c.waiterSession()?.page.orders.length).toBe(2);expect(c.waiterActiveSummary()?.confirmedSubtotal).toBe(200);
   t.changeKitchen();expect(c.waiterSession()).toBeNull();settle(fixture);expect(c.waiterSession()).not.toBeNull();
   t.setRow({...table,status:'available',sessionId:null,guestCount:null,version:2});
   t.changeFloor();expect(c.waiterSession()).toBeNull();settle(fixture);expect(c.waiterSession()).toBeNull();
   fixture.destroy();expect(t.stop).toHaveBeenCalled();discardPeriodicTasks();
 }));
 it('suppresses an in-flight result after permission revocation',fakeAsync(()=>{
   const t=setup();const fixture=TestBed.createComponent(LiveTablesComponent);settle(fixture);
   const c=fixture.componentInstance;const pending=new Subject<OrderPage>();
   t.orders.list.and.returnValue(pending);
   void c.retrieveWaiterSession({scopeKey:c.waiterScopeKey(),tableId:table.tableId,sessionId:table.sessionId!,version:1});flushMicrotasks();
   t.grants.set(['tables:read','menu:read']);t.revision.update(n=>n+1);settle(fixture);
   pending.next(initial);pending.complete();settle(fixture);
   expect(c.waiterSession()).toBeNull();expect(c.waiterActiveSummary()).toBeNull();
   fixture.destroy();discardPeriodicTasks();
 }));
 it('does not reload a subscribed waiter floor after 30 seconds',fakeAsync(()=>{
   const t=setup();const fixture=TestBed.createComponent(LiveTablesComponent);settle(fixture);select(fixture);
   const c=fixture.componentInstance;
   const priorFloor=t.api.get.calls.count(),priorOrders=t.orders.list.calls.count();
   tick(30000);settle(fixture);
   expect(t.api.get.calls.count()).toBe(priorFloor);
   expect(t.orders.list.calls.count()).toBe(priorOrders);
   t.setPage({...initial,orders:[...initial.orders,{...initial.orders[0],id:'60000000-0000-0000-0000-000000000002'}]},200);
   t.changeOrders();expect(c.waiterSession()).toBeNull();settle(fixture);
   expect(c.waiterSession()?.page.orders.length).toBe(2);
   expect(t.orders.list.calls.count()).toBeGreaterThan(priorOrders);
   fixture.destroy();discardPeriodicTasks();
 }));
});
