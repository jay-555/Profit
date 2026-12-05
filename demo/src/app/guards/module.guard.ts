import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { EntitlementsService, ModuleId } from '../services/entitlements.service';
import { PlatformAdminService } from '../services/platform-admin.service';
import { RoleService } from '../services/role.service';
import { ToastService } from '../services/toast.service';

/** Prevents the non-operator Platform Super Admin from opening restaurant operational pages unless previewing a tenant. */
export const operatorOnlyGuard: CanActivateFn = () => {
  const role = inject(RoleService);
  const platform = inject(PlatformAdminService);
  if (!role.isPlatformAdmin() || platform.previewTenantId()) {
    return true;
  }
  const toast = inject(ToastService);
  const router = inject(Router);
  toast.info('Platform Ops Only', 'Super Admin is not a restaurant operator. Use Preview on a restaurant or sign in as an operator.');
  return router.createUrlTree(['/super-admin/tenants']);
};

/** Hidden modules leave the route. A role failure and a plan lock stay on the page. */
export const moduleGuard: CanActivateFn = (route) => {
  const moduleId = route.data['module'] as ModuleId | undefined;
  if (!moduleId) return true;
  const entitlements = inject(EntitlementsService);
  if (entitlements.moduleAccess(moduleId) !== 'hidden') return true;
  const role = inject(RoleService);
  const router = inject(Router);
  const target =
    role.currentUser().allowedRoutes.find((path) => {
      if (path === '/tables') return entitlements.moduleAccess('tables') !== 'hidden';
      if (path === '/hotel') return entitlements.moduleAccess('rooms') !== 'hidden';
      return true;
    }) || '/dashboard';
  return router.createUrlTree([target]);
};
