import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { from, of } from 'rxjs';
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
  beforeEach(()=>{localStorage.removeItem(key);membership.set({role:'owner'});});
  afterEach(()=>localStorage.removeItem(key));
  it('opens and remembers the first outlet for an owner when none is saved',async()=>{
    const service=await start();
    expect(service.selected()?.id).toBe('North');
    expect(localStorage.getItem(key)).toBe('North');
    expect(request.calls.count()).toBe(2);
  });
  it('asks staff with several outlets once, then remembers the answer',async()=>{
    membership.set({role:'waiter'});
    const service=await start();
    expect(service.selected()).toBeNull();
    expect(service.loaded()).toBeTrue();
    expect(service.loading()).toBeFalse();
    expect(localStorage.getItem(key)).toBeNull();
    await service.choose('South');
    expect(service.selected()?.id).toBe('South');
    expect(service.opening()).toBe('South');
    expect(localStorage.getItem(key)).toBe('South');
  });
  it('opens the remembered outlet for staff with several',async()=>{
    membership.set({role:'waiter'});
    localStorage.setItem(key,'South');
    const service=await start();
    expect(service.selected()?.id).toBe('South');
  });
  it('asks staff again when the remembered outlet is no longer theirs',async()=>{
    membership.set({role:'waiter'});
    localStorage.setItem(key,'unassigned');
    const service=await start();
    expect(service.selected()).toBeNull();
    expect(service.choices().length).toBe(2);
  });
  it('opens the only outlet without asking staff',async()=>{
    membership.set({role:'waiter'});
    const service=await start([rows[1]]);
    expect(service.selected()?.id).toBe('South');
  });
  it('ignores a stale saved id and selects the first outlet',async()=>{
    localStorage.setItem(key,'unassigned');
    const service=await start();
    expect(service.selected()?.id).toBe('North');
    expect(localStorage.getItem(key)).toBe('North');
    await service.choose('unassigned');
    expect(service.selected()?.id).toBe('North');
    expect(request.calls.count()).toBe(2);
  });
  it('keeps the current outlet visible until the next choice is confirmed',async()=>{
    const service=await start();
    let release:()=>void=()=>{};
    const pending=new Promise<void>(resolve=>{release=resolve;});
    request.and.callFake((url:string,options?:{headers:Record<string,string>})=>{
      if(options?.headers['X-Outlet-Id']==='South')return from(pending.then(()=>rows[1]));
      return of(options ? rows.find(row=>row.id===options.headers['X-Outlet-Id']) : rows);
    });
    const switching=service.choose('South');
    await Promise.resolve();
    expect(service.selected()?.id).toBe('North');
    release();
    await switching;
    expect(service.selected()?.id).toBe('South');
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
