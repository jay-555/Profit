import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AdminRestaurantsService } from '../admin/admin-restaurants.service';
import { AuthService } from '../auth/auth.service';
import { TenantService } from './tenant.service';

/**
 * The restaurant chooser is for people who work in restaurants. A platform admin sees it only when they also belong
 * to more than one restaurant; otherwise they go to the Super Admin dashboard.
 */
export const selectTenantGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const admin = inject(AdminRestaurantsService);
  const tenants = inject(TenantService);
  const router = inject(Router);

  if (auth.isStaffSession() || !await admin.checkAccess()) return true;
  if (!tenants.isLoaded()) {
    try { await tenants.loadUserTenants(); }
    catch { /* The dashboard does not need a restaurant. */ }
  }
  return tenants.tenants().length > 1 ? true : router.createUrlTree(['/super-admin']);
};
