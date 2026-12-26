import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Permission } from '../models/rbac.models';
import { TenantService } from '../tenant/tenant.service';
import { PermissionService } from './permission.service';

/**
 * Protects routes by requiring all specified permissions in the active tenant.
 */
export function permissionGuard(...requiredPermissions: Permission[]): CanActivateFn {
  return scopedGuard(requiredPermissions, false);
}

export function tenantPermissionGuard(...requiredPermissions: Permission[]): CanActivateFn {
  return scopedGuard(requiredPermissions, true);
}

function scopedGuard(requiredPermissions: Permission[], tenantOnly: boolean): CanActivateFn {
  return async () => {
    const tenantService = inject(TenantService);
    const permissionService = inject(PermissionService);
    const router = inject(Router);

    if (!tenantService.isLoaded()) {
      try {
        await tenantService.loadUserTenants();
      } catch {
        return router.createUrlTree(['/select-tenant']);
      }
    }

    if (!tenantService.activeTenantId()) {
      return router.createUrlTree(['/select-tenant']);
    }

    const allowed = tenantOnly
      ? requiredPermissions.every(key => permissionService.hasTenantPermission(key))
      : permissionService.hasAllPermissions(requiredPermissions);
    if (requiredPermissions.length > 0 && allowed) {
      return true;
    }

    return router.createUrlTree(['/unauthorized']);
  };
}
