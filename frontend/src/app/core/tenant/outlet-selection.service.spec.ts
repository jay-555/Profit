import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { TenantService } from './tenant.service';
import { OutletSelectionService } from './outlet-selection.service';

describe('Shared outlet selection',()=>{
  const key='hos_outlet_unit-user_unit-tenant';
  const rows=['North','South'].map(name=>({name,id:name,tenantId:'unit-tenant',isActive:true}));
  const membership=signal({role:'owner'});
  const request=jasmine.createSpy('get');
  async function start(items=rows){
    request.calls.reset();
    request.and.callFake((url:string,options?:{headers:Record<string,string>})=>
      of(options ? items.find(row=>row.id===options.headers['X-Outlet-Id']) : items));
    TestBed.configureTestingModule({providers:[
      {provide:HttpClient,useValue:{get:request}},
      {provide:AuthService,useValue:{user:()=>({id:'unit-user'})}},
      {provide:TenantService,useValue:{activeTenantId:()=> 'unit-tenant',activeTenant:membership}}
    ]});
    const service=TestBed.inject(OutletSelectionService);
    TestBed.flushEffects();
    await Promise.resolve();await Promise.resolve();
    return service;
  }
  beforeEach(()=>localStorage.removeItem(key));
  afterEach(()=>localStorage.removeItem(key));
  it('waits for a choice when several outlets are available and ignores stale saved IDs',async()=>{
    localStorage.setItem(key,'unassigned');
    const service=await start();
    expect(service.selected()).toBeNull();
    await service.choose('unassigned');
    expect(request.calls.count()).toBe(1);
    await service.choose('South');
    expect(service.selected()?.id).toBe('South');
    expect(localStorage.getItem(key)).toBe('South');
  });
  it('validates the only assigned outlet automatically',async()=>{
    const service=await start([rows[1]]);
    expect(service.selected()?.id).toBe('South');
    expect(request.calls.count()).toBe(2);
  });
  it('does not reset the selected outlet during routine membership refreshes',async()=>{
    localStorage.setItem(key,'North');
    const service=await start();
    membership.set({role:'owner'});
    TestBed.flushEffects();
    expect(service.selected()?.id).toBe('North');
    expect(request.calls.count()).toBe(2);
  });
  it('defers a cross-tab switch until edits finish',async()=>{
    const service=await start();
    await service.choose('North');
    const dirty=signal(true);
    service.registerBlocker(dirty);
    window.dispatchEvent(new StorageEvent('storage',{key,newValue:'South'}));
    TestBed.flushEffects();
    expect(service.selected()?.id).toBe('North');
    dirty.set(false);
    TestBed.flushEffects();
    await Promise.resolve();
    expect(service.selected()?.id).toBe('South');
  });
});
