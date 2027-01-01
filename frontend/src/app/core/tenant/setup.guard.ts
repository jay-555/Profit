import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { deskPathAfterSetup } from '../models/restaurant-setup.models';
import { RestaurantSetupService } from './restaurant-setup.service';
import { TenantService } from './tenant.service';

/** Sends an owner with unfinished setup to the one-time page. */
export const setupRequiredGuard: CanActivateFn = async () => {
  const tenantService = inject(TenantService);
  const setupService = inject(RestaurantSetupService);
  const router = inject(Router);
  const role = tenantService.activeTenant()?.role;

  if (role !== 'owner') {
    return true;
  }

  try {
    const setup = await setupService.get();
    const path = deskPathAfterSetup(role, setup);
    return path === '/setup' ? router.createUrlTree(['/setup']) : true;
  } catch {
    return true;
  }
};
