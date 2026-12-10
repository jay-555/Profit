import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';
import { TenantService } from '../tenant/tenant.service';
import { PermissionService } from './permission.service';
import { Permission, ROLE_PERMISSIONS } from '../models/rbac.models';
import { WAITER_WORKSPACE_ACCESS, WAITER_WORKSPACE_READY, waiterWorkspaceGuard } from './waiter-workspace.guard';

describe('Waiter workspace guard', () => {
  const activeTenant = signal<{tenantId:string;role:string;permissions?:Permission[]} | null>(null);
  let loaded: boolean;
  let load: jasmine.Spy;

  beforeEach(() => {
    loaded = true;
    activeTenant.set({tenantId:'tenant',role:'waiter',permissions:[...ROLE_PERMISSIONS.waiter]});
    load = jasmine.createSpy('loadUserTenants').and.resolveTo([]);
    TestBed.configureTestingModule({providers:[
      provideRouter([]), PermissionService,
      {provide:TenantService,useValue:{activeTenant,activeTenantId:()=>activeTenant()?.tenantId ?? null,isLoaded:()=>loaded,loadUserTenants:load}}
    ]});
  });

  async function check(): Promise<string|boolean> {
    const result = await TestBed.runInInjectionContext(() =>
      waiterWorkspaceGuard(new ActivatedRouteSnapshot(), {} as RouterStateSnapshot));
    return typeof result === 'boolean' ? result : TestBed.inject(Router).serializeUrl(result as UrlTree);
  }

  it('keeps the unfinished workspace dark even for authorized waiters and owners', async () => {
    expect(WAITER_WORKSPACE_READY).toBeFalse();
    expect(await check()).toBe('/live-tables');
    activeTenant.set({tenantId:'tenant',role:'owner',permissions:[...ROLE_PERMISSIONS.owner]});
    expect(await check()).toBe('/live-tables');
  });

  it('accepts effective grants independently of role label for the safe fallback', async () => {
    activeTenant.set({tenantId:'tenant',role:'custom_floor_role',permissions:[...WAITER_WORKSPACE_ACCESS]});
    expect(await check()).toBe('/live-tables');
  });

  it('denies missing grants, revocation and cashier-only grants', async () => {
    activeTenant.set({tenantId:'tenant',role:'waiter'});
    expect(await check()).toBe('/unauthorized');
    activeTenant.set({tenantId:'tenant',role:'waiter',permissions:WAITER_WORKSPACE_ACCESS.filter(p=>p!=='kot:create')});
    expect(await check()).toBe('/unauthorized');
    activeTenant.set({tenantId:'tenant',role:'cashier',permissions:[...ROLE_PERMISSIONS.cashier]});
    expect(await check()).toBe('/unauthorized');
  });

  it('does not accept a reserved permission in place of an active grant', async () => {
    activeTenant.set({tenantId:'tenant',role:'waiter',permissions:['dining:open_session' as Permission,'dining:customer_attach' as Permission]});
    expect(await check()).toBe('/unauthorized');
  });

  it('redirects missing tenant and failed tenant loading', async () => {
    activeTenant.set(null);
    expect(await check()).toBe('/select-tenant');
    loaded = false;
    load.and.rejectWith(new Error('offline'));
    expect(await check()).toBe('/select-tenant');
  });
});
