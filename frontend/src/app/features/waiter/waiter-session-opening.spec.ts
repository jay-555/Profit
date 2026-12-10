import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { LiveTable, LiveTablesService, ScopedOpeningReceipt } from '../../core/tenant/live-tables.service';
import { ScopedOpenRequest, WaiterSessionOpening } from './waiter-session-opening';

describe('Scoped waiter session opening',()=>{
  let service:WaiterSessionOpening, api:jasmine.SpyObj<LiveTablesService>, key:string;
  const tableId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
  const table:LiveTable={tableId,areaId:'area',areaName:'Floor',label:'T01',seats:4,status:'available',version:0,sessionId:null,guestCount:null};
  const occupied:LiveTable={...table,status:'occupied',version:1,sessionId,guestCount:2};
  const request:ScopedOpenRequest={scope:{tenantId:'tenant',outletId:'outlet'},scopeKey:'scope',table,guests:2,customer:{phone:'9876543210',name:null}};
  beforeEach(()=>{
    key='scope';
    api=jasmine.createSpyObj<LiveTablesService>('LiveTablesService',['getOne','openScoped']);
    api.getOne.and.returnValues(of(table),of(occupied));
    api.openScoped.and.callFake((_scope,id,version,_guests,_customer,operationId)=>of({operationId,tableId:id,sessionId,version:version+1}));
    TestBed.configureTestingModule({providers:[WaiterSessionOpening,{provide:LiveTablesService,useValue:api}]});
    service=TestBed.inject(WaiterSessionOpening);
  });
  it('does not call the API while disabled',async()=>{
    expect((await service.open(request,()=>key)).outcome).toBe('disabled');
    expect(api.getOne).not.toHaveBeenCalled();expect(api.openScoped).not.toHaveBeenCalled();
  });
  it('preflights then posts once and verifies the occupied session',async()=>{
    expect(await service.open(request,()=>key,true)).toEqual({outcome:'confirmed',sessionId});
    expect(api.openScoped).toHaveBeenCalledOnceWith(request.scope,tableId,0,2,{phone:'+919876543210',name:null},jasmine.any(String));
    expect(api.getOne).toHaveBeenCalledTimes(2);
  });
  it('rejects a changed table before mutation',async()=>{
    api.getOne.and.returnValue(of(occupied));
    expect((await service.open(request,()=>key,true)).outcome).toBe('review');
    expect(api.openScoped).not.toHaveBeenCalled();
  });
  it('rejects invalid capacity and obsolete scope',async()=>{
    expect((await service.open({...request,guests:5},()=>key,true)).outcome).toBe('invalid');
    key='other';expect((await service.open(request,()=>key,true)).outcome).toBe('obsolete');
    expect(api.getOne).not.toHaveBeenCalled();
  });
  it('serializes submits and never retries or adopts an ambiguous success',async()=>{
    const response=new Subject<ScopedOpeningReceipt>();api.openScoped.and.returnValue(response);
    const first=service.open(request,()=>key,true);
    await Promise.resolve();
    expect((await service.open(request,()=>key,true)).outcome).toBe('busy');
    response.error(new HttpErrorResponse({status:0}));
    expect(await first).toEqual({outcome:'recoverable'});
    expect(api.openScoped).toHaveBeenCalledTimes(1);
  });
  it('does not fetch or adopt a session after explicit denial',async()=>{
    api.openScoped.and.returnValue(throwError(()=>new HttpErrorResponse({status:403})));
    expect((await service.open(request,()=>key,true)).outcome).toBe('denied');
    expect(api.getOne).toHaveBeenCalledTimes(1);
  });
  it('discards preflight response after scope change',async()=>{
    const response=new Subject<LiveTable>();api.getOne.and.returnValue(response);
    const pending=service.open(request,()=>key,true);
    key='other';response.next(table);
    expect((await pending).outcome).toBe('obsolete');
    expect(api.openScoped).not.toHaveBeenCalled();
  });
  it('rejects mismatched receipt without adopting occupied table',async()=>{
    api.openScoped.and.callFake((_s,id,v,_g,_c,operationId)=>of({operationId,tableId:id,sessionId:'33333333-3333-4333-8333-333333333333',version:v+1}));
    expect((await service.open(request,()=>key,true)).outcome).toBe('review');
  });
  it('rejects a malformed receipt before verification',async()=>{
    api.openScoped.and.returnValue(of({operationId:'bad',tableId,sessionId,version:1}));
    expect((await service.open(request,()=>key,true)).outcome).toBe('recoverable');
    expect(api.getOne).toHaveBeenCalledTimes(1);
  });
  it('reuses the same UUID for a repeated request while scope is unchanged',async()=>{
    api.getOne.and.returnValue(of(table));
    api.openScoped.and.returnValue(throwError(()=>new HttpErrorResponse({status:0})));
    await service.open(request,()=>key,true);await service.recover(()=>key,true);
    expect(api.openScoped.calls.count()).toBe(2);
    expect(api.openScoped.calls.argsFor(0)[5]).toBe(api.openScoped.calls.argsFor(1)[5]);
  });
  it('recovers a lost response with the exact original payload even after the table is occupied',async()=>{
    api.openScoped.and.returnValue(throwError(()=>new HttpErrorResponse({status:0})));
    expect((await service.open(request,()=>key,true)).outcome).toBe('recoverable');
    const args=api.openScoped.calls.mostRecent().args;
    expect((await service.open({...request,guests:3},()=>key,true)).outcome).toBe('recoverable');
    expect(api.openScoped.calls.count()).toBe(1);
    api.openScoped.and.callFake((_s,id,v,_g,_c,operationId)=>of({operationId,tableId:id,sessionId,version:v+1}));
    expect(await service.recover(()=>key,true)).toEqual({outcome:'confirmed',sessionId});
    expect(api.openScoped.calls.mostRecent().args).toEqual(args);
    expect(service.recovery()).toBeNull();
  });
  it('rechecks acknowledged receipt without repeating the POST',async()=>{
    api.getOne.and.returnValues(of(table),throwError(()=>new HttpErrorResponse({status:0})),of(occupied));
    expect((await service.open(request,()=>key,true)).outcome).toBe('recoverable');
    expect(service.recovery()?.committed).toBeTrue();
    expect((await service.recover(()=>key,true)).outcome).toBe('confirmed');
    expect(api.openScoped).toHaveBeenCalledTimes(1);
    expect(service.recovery()).toBeNull();
  });
  it('clears unresolved data after scope change without replay',async()=>{
    api.openScoped.and.returnValue(throwError(()=>new HttpErrorResponse({status:0})));
    await service.open(request,()=>key,true);
    key='other';service.discardOutside(key);
    expect(service.recovery()).toBeNull();
    expect((await service.recover(()=>key,true)).outcome).toBe('invalid');
    expect(api.openScoped).toHaveBeenCalledTimes(1);
  });
  it('clears a terminal conflict and does not adopt an unrelated session',async()=>{
    api.openScoped.and.returnValue(throwError(()=>new HttpErrorResponse({status:409})));
    expect((await service.open(request,()=>key,true)).outcome).toBe('review');
    expect(service.recovery()).toBeNull();
    expect(api.getOne).toHaveBeenCalledTimes(1);
  });
  it('does not perform recovery while disabled',async()=>{
    api.openScoped.and.returnValue(throwError(()=>new HttpErrorResponse({status:0})));
    await service.open(request,()=>key,true);
    expect((await service.recover(()=>key)).outcome).toBe('disabled');
    expect(api.openScoped).toHaveBeenCalledTimes(1);
  });
});
