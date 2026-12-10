import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { ScopedOpenRequest, WaiterSessionOpening } from './waiter-session-opening';

describe('Scoped waiter session opening',()=>{
  let service:WaiterSessionOpening, api:jasmine.SpyObj<LiveTablesService>, key:string;
  const table:LiveTable={tableId:'table',areaId:'area',areaName:'Floor',label:'T01',seats:4,status:'available',version:0,sessionId:null,guestCount:null};
  const occupied:LiveTable={...table,status:'occupied',version:1,sessionId:'session',guestCount:2};
  const request:ScopedOpenRequest={scope:{tenantId:'tenant',outletId:'outlet'},scopeKey:'scope',table,guests:2,customer:{phone:'9876543210',name:null}};
  beforeEach(()=>{
    key='scope';
    api=jasmine.createSpyObj<LiveTablesService>('LiveTablesService',['getOne','openScoped']);
    api.getOne.and.returnValues(of(table),of(occupied));
    api.openScoped.and.returnValue(of(undefined));
    TestBed.configureTestingModule({providers:[WaiterSessionOpening,{provide:LiveTablesService,useValue:api}]});
    service=TestBed.inject(WaiterSessionOpening);
  });
  it('does not call the API while disabled',async()=>{
    expect((await service.open(request,()=>key)).outcome).toBe('disabled');
    expect(api.getOne).not.toHaveBeenCalled();expect(api.openScoped).not.toHaveBeenCalled();
  });
  it('preflights then posts once and verifies the occupied session',async()=>{
    expect(await service.open(request,()=>key,true)).toEqual({outcome:'confirmed',sessionId:'session'});
    expect(api.openScoped).toHaveBeenCalledOnceWith(request.scope,'table',0,2,{phone:'+919876543210',name:null});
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
    const response=new Subject<void>();api.openScoped.and.returnValue(response);
    const first=service.open(request,()=>key,true);
    await Promise.resolve();
    expect((await service.open(request,()=>key,true)).outcome).toBe('busy');
    response.error(new HttpErrorResponse({status:0}));
    expect(await first).toEqual({outcome:'review'});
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
});
