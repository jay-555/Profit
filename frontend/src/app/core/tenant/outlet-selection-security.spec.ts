import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { TenantService } from './tenant.service';
import { OutletSelectionService } from './outlet-selection.service';

describe('Outlet access revalidation', () => {
  const outlet={id:'outlet',tenantId:'tenant',name:'Main',isActive:true};
  const http=jasmine.createSpyObj<HttpClient>('HttpClient',['get']);
  let service:OutletSelectionService;
  beforeEach(()=>{
    http.get.calls.reset();
    (http.get as unknown as jasmine.Spy).and.returnValue(of([outlet]));
    TestBed.configureTestingModule({providers:[
      {provide:HttpClient,useValue:http},
      {provide:AuthService,useValue:{user:signal({id:'user'})}},
      {provide:TenantService,useValue:{activeTenantId:signal('tenant'),activeTenant:signal({role:'waiter'})}}
    ]});
    service=TestBed.inject(OutletSelectionService);
    // Exercise the revalidation contract directly, independently of initial async restoration.
    service.selected.set(outlet);service.choices.set([outlet]);service.loaded.set(true);
  });
  for(const status of [401,403]){
    it('clears scope on explicit HTTP '+status,async()=>{
      (http.get as unknown as jasmine.Spy).and.returnValue(throwError(()=>new HttpErrorResponse({status})));
      expect(await service.revalidate()).toBeTrue();
      expect(service.selected()).toBeNull();
      expect(service.choices()).toEqual([]);
      expect(service.loaded()).toBeFalse();
      expect(service.selectionRevision()).toBeGreaterThan(0);
    });
  }
  it('retains selected outlet on transient network failure',async()=>{
    (http.get as unknown as jasmine.Spy).and.returnValue(throwError(()=>new HttpErrorResponse({status:0})));
    expect(await service.revalidate()).toBeFalse();
    expect(service.selected()).toEqual(outlet);
  });
  it('clears selected outlet when assignment disappears',async()=>{
    (http.get as unknown as jasmine.Spy).and.returnValue(of([]));
    expect(await service.revalidate()).toBeTrue();
    expect(service.selected()).toBeNull();
  });
});
