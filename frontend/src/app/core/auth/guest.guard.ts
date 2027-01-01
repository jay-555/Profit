import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AdminRestaurantsService } from '../admin/admin-restaurants.service';
import { AuthService } from './auth.service';
import { readSetupLink } from './setup-link';
import { ToastService } from '../../shared/ui/toast.service';

export const guestGuard: CanActivateFn = async route => {
  const authService = inject(AuthService);
  const adminService = inject(AdminRestaurantsService);
  const router = inject(Router);
  const toast = inject(ToastService);

  await authService.initialize();

  if (!authService.isAuthenticated()) {
    return true;
  }

  if (readSetupLink(route.fragment)) toast.error('Someone is already signed in here. Sign out, then scan the setup code again.');
  const isPlatformAdmin = await adminService.checkAccess();
  return router.createUrlTree([isPlatformAdmin ? '/super-admin' : '/']);
};
