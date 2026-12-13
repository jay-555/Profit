import { ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { HttpErrorResponse } from '@angular/common/http';
import { orderError, validOrderItem } from './order-workspace.store';
describe('Order workspace rules',()=>{
  it('validates integer quantities and notes',()=>{
    expect(validOrderItem(1,null)).toBeTrue();expect(validOrderItem(99,'a'.repeat(500))).toBeTrue();
    for(const q of [0,100,1.5,NaN])expect(validOrderItem(q,null)).toBeFalse();
    expect(validOrderItem(1,'a'.repeat(501))).toBeFalse();
  });
  it('requires refresh after conflict or ambiguous network failure',()=>{
    expect(orderError(new HttpErrorResponse({status:409}))).toContain('Refresh');
    expect(orderError(new HttpErrorResponse({status:0}))).toContain('refresh before retrying');
  });
});

import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of, Subject } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { OrderDetails } from '../../core/models/order.models';
import { OrderWorkspaceStore } from './order-workspace.store';

describe('OrderWorkspaceStore regression',()=>{
  let store:OrderWorkspaceStore;
  let api:jasmine.SpyObj<OrdersService>;
  const accessRevision=signal(0),selectionRevision=signal(0);
  const selected=signal({id:'a',tenantId:'t',isActive:true});
  const user=signal<{id:string}|null>({id:'u'});
  const tenant=signal({tenantId:'t',role:'owner',permissions:[...ROLE_PERMISSIONS.owner]});
  const details=(version=0,status:OrderDetails['order']['status']='draft'):OrderDetails=>({
    order:{id:'order',sessionId:'session',version,status,currency:'INR'},items:[],subtotal:0
  });
  beforeEach(()=>{
    accessRevision.set(0);selectionRevision.set(0);
    selected.set({id:'a',tenantId:'t',isActive:true});user.set({id:'u'});tenant.set({tenantId:'t',role:'owner',permissions:[...ROLE_PERMISSIONS.owner]});
    api=jasmine.createSpyObj<OrdersService>('OrdersService',['details','add','confirm','cancel','create']);
    TestBed.configureTestingModule({providers:[OrderWorkspaceStore,
      {provide:OrdersService,useValue:api},{provide:AuthService,useValue:{user}},
      {provide:TenantService,useValue:{activeTenant:tenant,accessRevision}},
      {provide:OutletSelectionService,useValue:{selected,selectionRevision,registerBlocker:()=>()=>{}}}]});
    store=TestBed.inject(OrderWorkspaceStore);api.details.and.returnValue(of(details()));
  });
  it('clears only definitive waiter round conflicts and preserves ambiguous recovery',async()=>{
    for(const code of ['draft_exists','dispatch_pending','session_billed','unknown']){
      const response=new Subject<OrderDetails['order']>();
      api.create.and.returnValue(response);
      const pending=store.create('order','session',true);
      response.error(new HttpErrorResponse({status:409,error:{code}}));
      expect(await pending).toBe(code==='unknown'?'unknown':'rejected');
      expect(store.recoveryRequired()).toBe(code==='unknown');
    }
  });
  it('retains recovery if the read after creation fails',async()=>{
    api.create.and.returnValue(of(details().order));
    const read=new Subject<OrderDetails>();
    api.details.and.returnValue(read);
    const pending=store.create('order','session',true);
    await Promise.resolve();
    read.error(new HttpErrorResponse({status:409,error:{code:'draft_exists'}}));
    expect(await pending).toBe('unknown');
    expect(store.recoveryRequired()).toBeTrue();
  });
  it('serializes mutations and adopts server version',async()=>{
    await store.open('order');const response=new Subject<OrderDetails>();api.add.and.returnValue(response);
    const first=store.add('line','menu',1);expect(store.busy()).toBeTrue();
    await store.add('other','menu',1);expect(api.add.calls.count()).toBe(1);
    response.next(details(1));await first;expect(store.details()?.order.version).toBe(1);expect(store.busy()).toBeFalse();
  });
  it('requires explicit refresh after conflict',async()=>{
    await store.open('order');const response=new Subject<OrderDetails>();api.add.and.returnValue(response);
    const pending=store.add('line','menu',1);response.error(new HttpErrorResponse({status:409}));await pending;
    expect(store.recoveryRequired()).toBeTrue();expect(store.editable()).toBeFalse();
    await store.add('other','menu',1);expect(api.add.calls.count()).toBe(1);
    api.details.and.returnValue(of(details(2)));await store.refresh();expect(store.editable()).toBeTrue();
  });
  it('ignores delayed read after outlet switch',async()=>{
    const response=new Subject<OrderDetails>();api.details.and.returnValue(response);
    const pending=store.open('order');selected.set({id:'b',tenantId:'t',isActive:true});
    expect(store.details()).toBeNull();response.next(details());await pending;expect(store.details()).toBeNull();
  });
  it('rejects an order response belonging to another session',async()=>{
    await store.open('order','other-session');
    expect(store.details()).toBeNull();
    expect(store.recoveryRequired()).toBeTrue();
  });
  it('discards a delayed read when effective access changes',async()=>{
    const response=new Subject<OrderDetails>();api.details.and.returnValue(response);
    const pending=store.open('order','session');
    tenant.update(t=>({...t,permissions:t.permissions.filter(p=>p!=='orders:read')}));
    expect(store.scope()).toBeNull();
    response.next(details());await pending;
    expect(store.details()).toBeNull();
  });
  it('invalidates cached details on role or grant changes even in the same outlet',async()=>{
    await store.open('order','session');
    tenant.update(t=>({...t,role:'cashier',permissions:[...ROLE_PERMISSIONS.cashier]}));
    expect(store.details()).toBeNull();
    await store.open('order','session');
    await store.add('line','menu',1);
    expect(api.add).not.toHaveBeenCalled();
  });
  it('discards delayed reads after a rapid outlet A-B-A transition even without intermediate render',async()=>{
    const response=new Subject<OrderDetails>();api.details.and.returnValue(response);
    const pending=store.open('order','session');
    selected.set({id:'b',tenantId:'t',isActive:true});selectionRevision.update(n=>n+1);
    selected.set({id:'a',tenantId:'t',isActive:true});selectionRevision.update(n=>n+1);
    response.next(details());await pending;
    expect(store.details()).toBeNull();
  });
  it('discards delayed mutation after revoke and regrant without intermediate render',async()=>{
    await store.open('order','session');const response=new Subject<OrderDetails>();api.add.and.returnValue(response);
    const pending=store.add('line','menu',1);
    const before=tenant();
    tenant.set({...before,permissions:before.permissions.filter(p=>p!=='orders:update')});accessRevision.update(n=>n+1);
    tenant.set(before);accessRevision.update(n=>n+1);
    response.next(details(1));await pending;
    expect(store.details()).toBeNull();
    expect(store.busy()).toBeFalse();
  });
  it('ignores delayed mutation after logout',async()=>{
    await store.open('order');const response=new Subject<OrderDetails>();api.add.and.returnValue(response);
    const pending=store.add('line','menu',1);user.set(null);response.next(details(1));await pending;
    expect(store.details()).toBeNull();expect(store.editable()).toBeFalse();
  });
  it('does not edit confirmed orders or confirm empty drafts',async()=>{
    await store.open('order');await store.confirm();expect(api.confirm).not.toHaveBeenCalled();
    api.details.and.returnValue(of(details(1,'confirmed')));await store.refresh();
    await store.add('line','menu',1);expect(api.add).not.toHaveBeenCalled();
  });
  it('rejects a non-advancing mutation response',async()=>{
    await store.open('order');api.add.and.returnValue(of(details()));
    await store.add('line','menu',1);expect(store.recoveryRequired()).toBeTrue();
  });
});

describe('Waiter confirmation recovery contract',()=>{
  it('requires a valid integer order quantity',()=>expect(validOrderItem(1,null)).toBeTrue());
});
