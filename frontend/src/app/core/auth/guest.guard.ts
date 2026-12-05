import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AdminRestaurantsService } from '../admin/admin-restaurants.service';
import { AuthService } from './auth.service';

export const guestGuard: CanActivateFn = async () => {
  const authService = inject(AuthService);
  const adminService = inject(AdminRestaurantsService);
  const router = inject(Router);

  await authService.initialize();

  if (!authService.isAuthenticated()) {
    return true;
  }

  const isPlatformAdmin = await adminService.checkAccess();
  return router.createUrlTree([isPlatformAdmin ? '/super-admin' : '/']);
};
