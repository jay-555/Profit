import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AdminRestaurantsService } from './admin-restaurants.service';

export const platformAdminGuard: CanActivateFn = async () => {
  const adminService = inject(AdminRestaurantsService);
  const router = inject(Router);

  const isAdmin = await adminService.checkAccess();
  if (isAdmin) {
    return true;
  }

  return router.createUrlTree(['/unauthorized']);
};
