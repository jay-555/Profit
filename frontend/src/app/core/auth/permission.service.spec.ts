import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Permission } from '../models/rbac.models';
import { TenantService } from '../tenant/tenant.service';
import { PermissionService } from './permission.service';

describe('Effective permissions', () => {
  it('fails closed and reacts to permission revocation', () => {
    const activeTenant = signal<{role:string;permissions?:Permission[]}>({role:'cashier'});
    TestBed.configureTestingModule({providers:[{provide:TenantService,useValue:{activeTenant}}]});
    const service = TestBed.inject(PermissionService);
    expect(service.hasPermission('billing:checkout')).toBeFalse();
    activeTenant.set({role:'cashier',permissions:['billing:checkout']});
    expect(service.hasPermission('billing:checkout')).toBeTrue();
    activeTenant.set({role:'cashier',permissions:[]});
    expect(service.hasPermission('billing:checkout')).toBeFalse();
  });
});
