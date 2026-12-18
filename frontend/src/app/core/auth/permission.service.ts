import { Injectable, computed, inject } from '@angular/core';
import { AppRole, Permission, ROLE_PERMISSIONS } from '../models/rbac.models';
import { TenantService } from '../tenant/tenant.service';

@Injectable({ providedIn: 'root' })
export class PermissionService {
  private readonly tenantService = inject(TenantService);

  readonly currentRole = computed<AppRole | null>(() => {
    const roleRaw =
      typeof this.tenantService.activeRole === 'function'
        ? this.tenantService.activeRole()
        : this.tenantService.activeTenant()?.role;
    const role = roleRaw?.toLowerCase();
    if (role && Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, role)) {
      return role as AppRole;
    }
    return null;
  });

  readonly permissions = computed<readonly Permission[]>(() => {
    if (typeof this.tenantService.activePermissions === 'function') {
      return this.tenantService.activePermissions();
    }
    return this.tenantService.activeTenant()?.permissions ?? [];
  });

  readonly isTenantOwner = computed(() => this.tenantService.activeTenant()?.role === 'owner');

  hasTenantPermission(permission: Permission): boolean {
    return this.tenantService.activeTenant()?.permissions?.includes(permission) ?? false;
  }

  hasPermission(permission: Permission): boolean {
    return this.permissions().includes(permission);
  }

  hasAnyPermission(required: readonly Permission[]): boolean {
    const granted = this.permissions();
    return required.some((p) => granted.includes(p));
  }

  hasAllPermissions(required: readonly Permission[]): boolean {
    const granted = this.permissions();
    return required.every((p) => granted.includes(p));
  }

  hasRole(roles: readonly AppRole[]): boolean {
    const current = this.currentRole();
    return current !== null && roles.includes(current);
  }
}
