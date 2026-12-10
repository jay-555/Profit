import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { OrderPage } from '../../core/models/order.models';
import { OccupiedSessionRequest, WaiterSessionRetrieval } from './waiter-session-retrieval';

describe('Waiter occupied session retrieval',()=>{
  let service:WaiterSessionRetrieval, floor:jasmine.SpyObj<LiveTablesService>,orders:jasmine.SpyObj<OrdersService>,key:string;
  const table:LiveTable={tableId:'table',areaId:'area',areaName:'Floor',label:'T01',seats:4,status:'occupied',version:3,sessionId:'session',guestCount:2};
  const page:OrderPage={orders:[{id:'order',sessionId:'session',status:'confirmed',currency:'INR',version:1}],offset:0,limit:50,hasMore:false};
  const request:OccupiedSessionRequest={scope:{tenantId:'tenant',outletId:'outlet'},scopeKey:'scope',tableId:'table',sessionId:'session',version:3};
  beforeEach(()=>{
    key='scope';
    floor=jasmine.createSpyObj('LiveTablesService',['getOne']);
    orders=jasmine.createSpyObj('OrdersService',['list']);
    floor.getOne.and.returnValue(of(table));orders.list.and.returnValue(of(page));
    TestBed.configureTestingModule({providers:[WaiterSessionRetrieval,{provide:LiveTablesService,useValue:floor},{provide:OrdersService,useValue:orders}]});
    service=TestBed.inject(WaiterSessionRetrieval);
  });
  it('verifies table before and after scoped order retrieval',async()=>{
    expect(await service.retrieve(request,()=>key)).toEqual({outcome:'ready',table,page});
    expect(floor.getOne).toHaveBeenCalledTimes(2);
    expect(orders.list).toHaveBeenCalledOnceWith(request.scope,'session',0,50);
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
  it('rejects obsolete responses and serializes reads',async()=>{
    const response=new Subject<LiveTable>();floor.getOne.and.returnValue(response);
    const pending=service.retrieve(request,()=>key);
    expect((await service.retrieve(request,()=>key)).outcome).toBe('busy');
    key='other';response.next(table);
    expect((await pending).outcome).toBe('obsolete');
    expect(orders.list).not.toHaveBeenCalled();
  });
});
