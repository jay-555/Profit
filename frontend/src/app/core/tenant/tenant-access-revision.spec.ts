import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TenantService } from './tenant.service';
import { TenantSummary } from '../models/tenant.models';
import { environment } from '../../../environments/environment';

describe('Tenant access revision', () => {
  it('records rapid access transitions but not identical or reordered grants', () => {
    TestBed.configureTestingModule({providers:[{provide:HttpClient,useValue:{}}]});
    const service=TestBed.inject(TenantService);
    const initial:TenantSummary={tenantId:'tenant',name:'Restaurant',slug:'restaurant',role:'waiter',permissions:['orders:read','tables:read']};
    service.setActiveTenant(initial);
    const revision=service.accessRevision();
    service.setActiveTenant({...initial,permissions:['tables:read','orders:read']});
    expect(service.accessRevision()).toBe(revision);
    service.setActiveTenant({...initial,permissions:[]});
    service.setActiveTenant(initial);
    expect(service.accessRevision()).toBe(revision+2);
    service.clear();
    expect(service.accessRevision()).toBe(revision+3);
  });
  it('keeps the same tenant object when a refresh returns identical membership', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting()]});
    const service=TestBed.inject(TenantService);
    const http=TestBed.inject(HttpTestingController);
    const initial:TenantSummary={tenantId:'tenant',name:'Restaurant',slug:'restaurant',role:'owner',permissions:['tenant:read']};
    service.setActiveTenant(initial);
    const pending=service.loadUserTenants(true);
    http.expectOne(environment.apiBaseUrl+'/tenants').flush([{...initial}]);
    await pending;
    expect(service.activeTenant()).toBe(initial);
    http.verify();
  });
  it('reopens the last restaurant at the next sign-in, unless the person no longer belongs to it', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting()]});
    const service=TestBed.inject(TenantService);
    const http=TestBed.inject(HttpTestingController);
    const memberships=['first','second','third'].map(id=>({tenantId:id,name:id,slug:id,role:'owner',permissions:['tenant:read']}) as TenantSummary);
    const signIn=async(items:TenantSummary[])=>{
      const pending=service.loadUserTenants();
      http.expectOne(environment.apiBaseUrl+'/tenants').flush(items);
      await pending;
    };
    service.setActiveTenant(memberships[1]);
    service.clear();
    expect(service.activeTenant()).toBeNull();
    await signIn(memberships);
    expect(service.activeTenantId()).toBe('second');
    service.clear();
    await signIn([memberships[0],memberships[2]]);
    expect(service.activeTenant()).toBeNull();
  });
  afterEach(()=>localStorage.removeItem('hospitality_os_active_tenant_id'));
});
