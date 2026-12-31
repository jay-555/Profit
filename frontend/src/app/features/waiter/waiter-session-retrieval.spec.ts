import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { OrderPage } from '../../core/models/order.models';
import { OccupiedSessionRequest, WaiterSessionRetrieval } from './waiter-session-retrieval';

describe('Waiter occupied session retrieval',()=>{
  let service:WaiterSessionRetrieval, floor:jasmine.SpyObj<LiveTablesService>,orders:jasmine.SpyObj<OrdersService>,key:string;
  const table:LiveTable={tableId:'40000000-0000-0000-0000-000000000001',areaId:'40000000-0000-0000-0000-000000000002',areaName:'Floor',label:'T01',seats:4,status:'occupied',version:3,sessionId:'50000000-0000-0000-0000-000000000001',guestCount:2};
  const page:OrderPage={orders:[{id:'60000000-0000-0000-0000-000000000001',sessionId:'50000000-0000-0000-0000-000000000001',status:'confirmed',currency:'INR',version:1}],offset:0,limit:50,hasMore:false};
  const request:OccupiedSessionRequest={scope:{tenantId:'10000000-0000-0000-0000-000000000001',outletId:'30000000-0000-0000-0000-000000000001'},scopeKey:'scope',tableId:'40000000-0000-0000-0000-000000000001',sessionId:'50000000-0000-0000-0000-000000000001',version:3};
  beforeEach(()=>{
    key='scope';
    floor=jasmine.createSpyObj('LiveTablesService',['getOne','readScopedSessionCustomer']);
    orders=jasmine.createSpyObj('OrdersService',['list','details','kitchenTickets']);
    floor.getOne.and.returnValue(of(table));orders.list.and.returnValue(of(page));
    TestBed.configureTestingModule({providers:[WaiterSessionRetrieval,{provide:LiveTablesService,useValue:floor},{provide:OrdersService,useValue:orders}]});
    service=TestBed.inject(WaiterSessionRetrieval);
  });
  it('verifies table before and after scoped order retrieval',async()=>{
    expect(await service.retrieve(request,()=>key)).toEqual({outcome:'ready',table,page});
    expect(floor.getOne).toHaveBeenCalledTimes(2);
    expect(orders.list).toHaveBeenCalledOnceWith(request.scope,'50000000-0000-0000-0000-000000000001',0,50);
  });
  it('rejects replaced or closed sessions before reading orders',async()=>{
    floor.getOne.and.returnValue(of({...table,sessionId:'other'}));
    expect((await service.retrieve(request,()=>key)).outcome).toBe('review');
    expect(orders.list).not.toHaveBeenCalled();
  });
  it('rejects cross-session order payloads',async()=>{
    orders.list.and.returnValue(of({...page,orders:[{...page.orders[0],sessionId:'other'}]}));
    expect((await service.retrieve(request,()=>key)).outcome).toBe('review');
  });
  it('rejects changed table after order read',async()=>{
    floor.getOne.and.returnValues(of(table),of({...table,version:4}));
    expect((await service.retrieve(request,()=>key)).outcome).toBe('review');
  });
  it('denies unauthorized reads without fallback',async()=>{
    floor.getOne.and.returnValue(throwError(()=>new HttpErrorResponse({status:403})));
    expect((await service.retrieve(request,()=>key)).outcome).toBe('denied');
    expect(orders.list).not.toHaveBeenCalled();
  });
  it('rejects malformed identifiers without network calls',async()=>{
    for(const bad of [{tableId:'bad'},{sessionId:'00000000-0000-0000-0000-000000000000'},{version:-1},{scope:{...request.scope,outletId:'bad'}}]){
      expect((await service.retrieve({...request,...bad},()=>key)).outcome).toBe('invalid');
    }
    expect(floor.getOne).not.toHaveBeenCalled();expect(orders.list).not.toHaveBeenCalled();
  });
  it('fails closed on malformed occupied table payloads',async()=>{
    for(const bad of [null,{...table,guestCount:null},{...table,seats:0},{...table,areaId:'bad'}]){
      floor.getOne.and.returnValue(of(bad as LiveTable));
      expect((await service.retrieve(request,()=>key)).outcome).toBe('review');
    }
    expect(orders.list).not.toHaveBeenCalled();
  });
  it('rejects malformed order pagination and invalid order metadata',async()=>{
    for(const bad of [{...page,hasMore:true},{...page,hasMore:undefined},{...page,orders:[{...page.orders[0],currency:'USD'}]},{...page,orders:[{...page.orders[0],version:-1}]},{...page,orders:[page.orders[0],page.orders[0]]}]){
      orders.list.and.returnValue(of(bad as OrderPage));
      expect((await service.retrieve(request,()=>key)).outcome).toBe('review');
    }
  });
  it('rejects unchanged version with inconsistent session metadata',async()=>{
    floor.getOne.and.returnValues(of(table),of({...table,guestCount:3}));
    expect((await service.retrieve(request,()=>key)).outcome).toBe('review');
  });
  it('maps order authorization failure without exposing table or order data',async()=>{
    orders.list.and.returnValue(throwError(()=>new HttpErrorResponse({status:403})));
    expect(await service.retrieve(request,()=>key)).toEqual({outcome:'denied'});
    expect(floor.getOne).toHaveBeenCalledTimes(1);
  });
  it('does not read customer identity when feature is inactive',async()=>{
    await service.retrieve(request,()=>key);expect(floor.readScopedSessionCustomer).not.toHaveBeenCalled();
  });
  it('returns the existing linked identity or explicit unlinked state',async()=>{
    const customer={phone:'+919876543210',name:null};
    floor.readScopedSessionCustomer.and.returnValues(of({sessionId:request.sessionId,customer}),of({sessionId:request.sessionId,customer:null}));
    expect(await service.retrieve({...request,includeCustomer:true},()=>key)).toEqual({outcome:'ready',table,page,customer});
    expect(await service.retrieve({...request,includeCustomer:true},()=>key)).toEqual({outcome:'ready',table,page,customer:null});
  });
  it('rejects wrong session or malformed customer data',async()=>{
    floor.readScopedSessionCustomer.and.returnValues(of({sessionId:'wrong',customer:null}),of({sessionId:request.sessionId,customer:{phone:'bad',name:null}}));
    expect(await service.retrieve({...request,includeCustomer:true},()=>key)).toEqual({outcome:'review'});
    expect(await service.retrieve({...request,includeCustomer:true},()=>key)).toEqual({outcome:'review'});
  });
  it('does not expose partial results after customer authorization denial',async()=>{
    floor.readScopedSessionCustomer.and.returnValue(throwError(()=>new HttpErrorResponse({status:403})));
    expect(await service.retrieve({...request,includeCustomer:true},()=>key)).toEqual({outcome:'denied'});
  });
  it('loads read-only item snapshots and kitchen tickets only when requested',async()=>{
    const item={id:'70000000-0000-0000-0000-000000000001',menuItemId:'70000000-0000-0000-0000-000000000002',variantId:null,itemName:'Paneer',variantName:null,taxCategory:'GST',unitPrice:125,quantity:2,notes:'Less spicy',modifiers:[],lineTotal:250};
    const details={order:page.orders[0],items:[item],subtotal:250};
    orders.details.and.returnValue(of(details));orders.kitchenTickets.and.returnValue(of([]));
    await service.retrieve(request,()=>key);expect(orders.details).not.toHaveBeenCalled();
    expect(await service.retrieve({...request,includeDetails:true},()=>key)).toEqual({outcome:'ready',table,page,previews:[{details,tickets:[]}]});
    expect(orders.details).toHaveBeenCalledOnceWith(request.scope,page.orders[0].id);
    expect(orders.kitchenTickets).toHaveBeenCalledOnceWith(request.scope,page.orders[0].id);
  });
  it('rejects mismatched details version before requesting tickets',async()=>{
    orders.details.and.returnValue(of({order:{...page.orders[0],version:2},items:[],subtotal:0}));
    expect(await service.retrieve({...request,includeDetails:true},()=>key)).toEqual({outcome:'review'});
    expect(orders.kitchenTickets).not.toHaveBeenCalled();
  });
  it('rejects malformed tickets and does not expose partial details',async()=>{
    orders.details.and.returnValue(of({order:page.orders[0],items:[],subtotal:0}));
    orders.kitchenTickets.and.returnValue(of([{id:'bad'}]));
    expect(await service.retrieve({...request,includeDetails:true},()=>key)).toEqual({outcome:'review'});
  });
  it('rechecks order headers even when table version is unchanged',async()=>{
    orders.list.and.returnValues(of(page),of({...page,orders:[{...page.orders[0],version:2}]}));
    expect(await service.retrieve({...request,reverifyOrders:true},()=>key)).toEqual({outcome:'review'});
    expect(orders.list).toHaveBeenCalledTimes(2);
  });
  it('rejects newly added ordering round during verification',async()=>{
    orders.list.and.returnValues(of(page),of({...page,orders:[...page.orders,{...page.orders[0],id:'60000000-0000-0000-0000-000000000002'}]}));
    expect(await service.retrieve({...request,reverifyOrders:true},()=>key)).toEqual({outcome:'review'});
  });
  it('accepts stable reread and suppresses responses after revision change',async()=>{
    expect(await service.retrieve({...request,reverifyOrders:true},()=>key)).toEqual({outcome:'ready',table,page});
    const again=new Subject<OrderPage>();orders.list.and.returnValues(of(page),again);
    const pending=service.retrieve({...request,reverifyOrders:true},()=>key);
    await Promise.resolve();await Promise.resolve();await Promise.resolve();
    key='revision-2';again.next(page);again.complete();
    expect(await pending).toEqual({outcome:'obsolete'});
  });
  it('rejects lifecycle changes across the retrieval window',async()=>{
    for(const changed of [{...table,status:'available' as const,sessionId:null,guestCount:null,version:4},{...table,version:4},{...table,sessionId:'50000000-0000-0000-0000-000000000009'}]){
      floor.getOne.and.returnValues(of(table),of(changed));
      expect(await service.retrieve({...request,reverifyOrders:true},()=>key)).toEqual({outcome:'review'});
    }
  });
  it('does not publish an in-flight customer result after access revision changes',async()=>{
    const response=new Subject<{sessionId:string;customer:{phone:string;name:string|null}|null}>();
    floor.readScopedSessionCustomer.and.returnValue(response);
    const pending=service.retrieve({...request,includeCustomer:true},()=>key);
    await Promise.resolve();await Promise.resolve();
    key='revoked';response.next({sessionId:request.sessionId,customer:{phone:'+919876543210',name:'Private'}});
    response.complete();expect(await pending).toEqual({outcome:'obsolete'});
  });
  it('does not publish a snapshot after a failed final table check',async()=>{
    floor.getOne.and.returnValues(of(table),throwError(()=>new HttpErrorResponse({status:503})));
    expect(await service.retrieve({...request,reverifyOrders:true},()=>key)).toEqual({outcome:'unavailable'});
  });
  it('loads and revalidates a bounded later page without trusting offset metadata',async()=>{
    const later={...page,offset:50};
    orders.list.and.returnValue(of(later));
    expect(await service.retrieve({...request,offset:50,reverifyOrders:true},()=>key)).toEqual({outcome:'ready',table,page:later});
    expect(orders.list.calls.allArgs()).toEqual([[request.scope,request.sessionId,50,50],[request.scope,request.sessionId,50,50]]);
    orders.list.and.returnValue(of(page));
    expect(await service.retrieve({...request,offset:50},()=>key)).toEqual({outcome:'review'});
  });
  it('rejects invalid paging offsets before any network read',async()=>{
    for(const offset of [-1,1,1.5,Infinity,Number.MAX_SAFE_INTEGER])expect(await service.retrieve({...request,offset},()=>key)).toEqual({outcome:'invalid'});
    expect(floor.getOne).not.toHaveBeenCalled();
  });
  it('rejects a changed later page during revalidation',async()=>{
    orders.list.and.returnValues(of({...page,offset:50}),of({...page,offset:50,orders:[]}));
    expect(await service.retrieve({...request,offset:50,reverifyOrders:true},()=>key)).toEqual({outcome:'review'});
  });
  it('rejects obsolete responses and serializes reads',async()=>{
    const response=new Subject<LiveTable>();floor.getOne.and.returnValue(response);
    const pending=service.retrieve(request,()=>key);
    expect((await service.retrieve(request,()=>key)).outcome).toBe('busy');
    key='other';response.next(table);
    expect((await pending).outcome).toBe('obsolete');
    expect(orders.list).not.toHaveBeenCalled();
  });
});
