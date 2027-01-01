import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AdminRestaurantsService } from '../admin/admin-restaurants.service';
import { AuthService } from '../auth/auth.service';
import { deskLandingPath } from '../auth/desk-access';
import { TenantService } from '../tenant/tenant.service';

/**
 * Sends someone already signed in to the screen they would get after signing in. The app's icon opens here, because
 * the first page needs a permission that waiters and cooks do not have.
 */
export const openAppGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const admin = inject(AdminRestaurantsService);
  const tenants = inject(TenantService);
  const router = inject(Router);

  if (!auth.isStaffSession() && await admin.checkAccess()) return router.createUrlTree(['/super-admin']);
  if (!tenants.isLoaded()) {
    try { await tenants.loadUserTenants(); }
    catch { return router.createUrlTree(['/select-tenant']); }
  }
  const active = tenants.activeTenant();
  return router.parseUrl(active ? deskLandingPath(active.role, active.permissions) : '/select-tenant');
};
