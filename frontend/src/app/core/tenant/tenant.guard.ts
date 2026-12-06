import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { TenantService } from './tenant.service';

/**
 * Ensures an active tenant is selected before entering tenant-scoped routes.
 */
export const tenantGuard: CanActivateFn = async () => {
  const tenantService = inject(TenantService);
  const router = inject(Router);

  if (!tenantService.isLoaded()) {
    try { await tenantService.loadUserTenants(); }
    catch { return router.createUrlTree(['/select-tenant']); }
  }

  if (tenantService.activeTenantId()) {
    return true;
  }

  return router.createUrlTree(['/select-tenant']);
};
