import { Injectable, computed, inject } from '@angular/core';
import { AppRole, Permission, ROLE_PERMISSIONS } from '../models/rbac.models';
import { TenantService } from '../tenant/tenant.service';

@Injectable({ providedIn: 'root' })
export class PermissionService {
  private readonly tenantService = inject(TenantService);

  readonly currentRole = computed<AppRole | null>(() => {
    const role = this.tenantService.activeTenant()?.role?.toLowerCase();
    if (role && Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, role)) {
      return role as AppRole;
    }
    return null;
  });

  readonly permissions = computed<readonly Permission[]>(() => {
    const role = this.currentRole();
    return this.tenantService.activeTenant()?.permissions ?? (role ? ROLE_PERMISSIONS[role] : []);
  });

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
