import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Permission } from '../models/rbac.models';
import { TenantService } from '../tenant/tenant.service';
import { PermissionService } from './permission.service';

// Only enforced, already-active grants. Role name is not an authorization decision.
export const WAITER_WORKSPACE_ACCESS = [
  'tables:read', 'menu:read', 'orders:read', 'orders:create', 'orders:update', 'kot:read', 'kot:create'
] as const satisfies readonly Permission[];

// Existing workspace is shared, but the dedicated waiter routes stay dark until
// their presentation and scoped opening/recovery acceptance gates are implemented.
export const WAITER_WORKSPACE_READY: boolean = false;

export const waiterWorkspaceGuard: CanActivateFn = async () => {
  const tenants = inject(TenantService);
  const permissions = inject(PermissionService);
  const router = inject(Router);

  if (!tenants.isLoaded()) {
    try { await tenants.loadUserTenants(); }
    catch { return router.createUrlTree(['/select-tenant']); }
  }
  if (!tenants.activeTenantId()) return router.createUrlTree(['/select-tenant']);
  if (!permissions.hasAllPermissions(WAITER_WORKSPACE_ACCESS)) return router.createUrlTree(['/unauthorized']);
  if (!WAITER_WORKSPACE_READY) return router.createUrlTree(['/live-tables']);
  return true;
};
