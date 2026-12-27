import { TestBed } from '@angular/core/testing';
import { Router, UrlTree, provideRouter } from '@angular/router';
import { AdminRestaurantsService } from '../admin/admin-restaurants.service';
import { AuthService } from '../auth/auth.service';
import { selectTenantGuard } from './select-tenant.guard';
import { TenantService } from './tenant.service';

describe('selectTenantGuard', () => {
  let staff: boolean, platformAdmin: boolean, restaurants: unknown[], load: jasmine.Spy, checkAccess: jasmine.Spy;

  beforeEach(() => {
    staff = false; platformAdmin = true; restaurants = [];
    load = jasmine.createSpy('load').and.resolveTo([]);
    checkAccess = jasmine.createSpy('checkAccess').and.callFake(() => Promise.resolve(platformAdmin));
    TestBed.configureTestingModule({ providers: [
      provideRouter([]),
      { provide: AuthService, useValue: { isStaffSession: () => staff } },
      { provide: AdminRestaurantsService, useValue: { checkAccess } },
      { provide: TenantService, useValue: { isLoaded: () => false, loadUserTenants: load, tenants: () => restaurants } },
    ] });
  });

  async function opens(): Promise<string | true> {
    const result = await TestBed.runInInjectionContext(() => selectTenantGuard({} as never, {} as never));
    return result === true ? true : TestBed.inject(Router).serializeUrl(result as UrlTree);
  }

  it('sends a platform admin with no restaurant to the dashboard', async () => {
    expect(await opens()).toBe('/super-admin');
  });

  it('sends a platform admin to the dashboard when their restaurants cannot be read', async () => {
    load.and.rejectWith(new Error('offline'));
    expect(await opens()).toBe('/super-admin');
  });

  it('still lets a platform admin with several restaurants switch between them', async () => {
    restaurants = [{}, {}];
    expect(await opens()).toBe(true);
  });

  it('shows the chooser to everyone else', async () => {
    platformAdmin = false;
    expect(await opens()).toBe(true);
    staff = true;
    checkAccess.calls.reset();
    expect(await opens()).toBe(true);
    expect(checkAccess).not.toHaveBeenCalled();
  });
});
