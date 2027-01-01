import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Permission } from '../models/rbac.models';
import { TenantService } from '../tenant/tenant.service';
import { PermissionService } from './permission.service';
import { RefusedAccessService } from './refused-access.service';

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
    const refused = inject(RefusedAccessService);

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

    const missing = requiredPermissions.find(key =>
      !(tenantOnly ? permissionService.hasTenantPermission(key) : permissionService.hasAllPermissions([key])));
    if (requiredPermissions.length > 0 && !missing) {
      return true;
    }

    refused.permission = missing ?? null;

    return router.createUrlTree(['/unauthorized']);
  };
}
