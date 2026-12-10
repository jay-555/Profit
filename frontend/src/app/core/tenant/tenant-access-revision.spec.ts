import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { TenantService } from './tenant.service';
import { TenantSummary } from '../models/tenant.models';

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
  afterEach(()=>localStorage.removeItem('hospitality_os_active_tenant_id'));
});
