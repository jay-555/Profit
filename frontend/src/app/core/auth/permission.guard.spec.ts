import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, provideRouter } from '@angular/router';
import { permissionGuard } from './permission.guard';
import { PermissionService } from './permission.service';
import { TenantService } from '../tenant/tenant.service';
import { DESK_ACCESS } from './desk-access';
import { ROLE_PERMISSIONS, AppRole } from '../models/rbac.models';

describe('Desk permission guard', () => {
  let role: AppRole | null;
  let tenant: string | null;
  let loaded: boolean;
  let load: jasmine.Spy;
  beforeEach(() => {
    role = 'owner'; tenant = 'tenant'; loaded = true;
    load = jasmine.createSpy('loadUserTenants').and.resolveTo(undefined);
    TestBed.configureTestingModule({providers:[provideRouter([]),
      {provide:TenantService,useValue:{isLoaded:()=>loaded,activeTenantId:()=>tenant,loadUserTenants:load}},
      {provide:PermissionService,useValue:{hasAllPermissions:(required: string[])=>required.every(p=>role!==null && (ROLE_PERMISSIONS[role] as readonly string[]).includes(p))}}
    ]});
  });
  async function check(...required: Parameters<typeof permissionGuard>) {
    const result = await TestBed.runInInjectionContext(()=>permissionGuard(...required)(new ActivatedRouteSnapshot(), {} as RouterStateSnapshot));
    return typeof result === 'boolean' ? result : TestBed.inject(Router).serializeUrl(result as import('@angular/router').UrlTree);
  }
  it('allows owner setup and denies staff setup and team', async () => {
    expect(await check(DESK_ACCESS.setup)).toBeTrue();
    role='staff';
    expect(await check(DESK_ACCESS.setup)).toBe('/unauthorized');
    expect(await check(DESK_ACCESS.team)).toBe('/unauthorized');
    expect(await check(DESK_ACCESS.menu)).toBeTrue();
  });
  it('allows admin team and menu settings but not setup', async () => {
    role='admin';
    expect(await check(DESK_ACCESS.team)).toBeTrue();
    expect(await check(DESK_ACCESS.menuSettings)).toBeTrue();
    expect(await check(DESK_ACCESS.setup)).toBe('/unauthorized');
  });
  it('denies unknown role and empty requirements', async () => {
    role=null;
    expect(await check(DESK_ACCESS.dashboard)).toBe('/unauthorized');
    role='owner';
    expect(await check()).toBe('/unauthorized');
  });
  it('redirects missing tenant or failed tenant loading', async () => {
    tenant=null;
    expect(await check(DESK_ACCESS.dashboard)).toBe('/select-tenant');
    loaded=false; load.and.rejectWith(new Error('offline'));
    expect(await check(DESK_ACCESS.dashboard)).toBe('/select-tenant');
  });
});
