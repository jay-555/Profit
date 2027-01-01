import { TestBed } from '@angular/core/testing';
import { Router, UrlTree, provideRouter } from '@angular/router';
import { AdminRestaurantsService } from '../admin/admin-restaurants.service';
import { AuthService } from '../auth/auth.service';
import { TenantService } from '../tenant/tenant.service';
import { openAppGuard } from './open-app.guard';

describe('openAppGuard', () => {
  let staff: boolean, platformAdmin: boolean, active: unknown, load: jasmine.Spy;

  beforeEach(() => {
    staff = true; platformAdmin = false; active = null;
    load = jasmine.createSpy('load').and.resolveTo([]);
    TestBed.configureTestingModule({ providers: [
      provideRouter([]),
      { provide: AuthService, useValue: { isStaffSession: () => staff } },
      { provide: AdminRestaurantsService, useValue: { checkAccess: () => Promise.resolve(platformAdmin) } },
      { provide: TenantService, useValue: { isLoaded: () => false, loadUserTenants: load, activeTenant: () => active } },
    ] });
  });

  async function opens(): Promise<string> {
    const result = await TestBed.runInInjectionContext(() => openAppGuard({} as never, {} as never)) as UrlTree;
    return TestBed.inject(Router).serializeUrl(result);
  }

  it('takes a waiter to the tables, not the dashboard they cannot open', async () => {
    active = { role: 'waiter', permissions: ['tables:read'] };
    expect(await opens()).toBe('/live-tables');
  });

  it('asks which restaurant when none is chosen or the list cannot be read', async () => {
    expect(await opens()).toBe('/select-tenant');
    load.and.rejectWith(new Error('offline'));
    expect(await opens()).toBe('/select-tenant');
  });

  it('takes a platform admin to their own area', async () => {
    staff = false; platformAdmin = true;
    expect(await opens()).toBe('/super-admin');
  });
});
