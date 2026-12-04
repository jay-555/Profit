import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { EntitlementsService, ModuleId } from '../services/entitlements.service';
import { RoleService } from '../services/role.service';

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
