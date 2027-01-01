import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Permission } from '../models/rbac.models';

export interface TenantRole {
  id: string;
  key: string;
  label: string;
  isSystem: boolean;
  permissionKeys: Permission[];
  revision: number;
}

export interface MemberOverride {
  permissionKey: Permission;
  allowed: boolean;
  expiresAt: string | null;
  reason: string | null;
}

export interface MemberAccess {
  rolePermissions: Permission[];
  effectivePermissions: Permission[];
  overrides: MemberOverride[];
}

@Injectable({ providedIn: 'root' })
export class TenantRolesService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/tenants/current/roles`;

  list() {
    return firstValueFrom(this.http.get<{ roles: TenantRole[]; permissions: Permission[] }>(this.url));
  }

  save(role: TenantRole | null, key: string, label: string, permissionKeys: Permission[]) {
    return firstValueFrom(role
      ? this.http.put<void>(`${this.url}/${role.id}`, { label, permissionKeys, revision: role.revision })
      : this.http.post<void>(this.url, { key, label, permissionKeys }));
  }

  delete(id: string) {
    return firstValueFrom(this.http.delete<void>(`${this.url}/${id}`));
  }

  memberAccess(memberId: string) {
    return firstValueFrom(this.http.get<MemberAccess>(`${this.url}/staff/${memberId}`));
  }

  setOverride(memberId: string, key: Permission, allowed: boolean | null, expiresAt: string | null, reason: string | null) {
    return firstValueFrom(this.http.put<void>(
      `${this.url}/staff/${memberId}/permissions/${encodeURIComponent(key)}`, { allowed, expiresAt, reason }
    ));
  }
}

export function roleKey(value: string): string | null {
  const key = value.trim().toLowerCase().replace(/[\s/-]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  return /^[a-z][a-z0-9_]{0,39}$/.test(key) ? key : null;
}

export function permissionLabel(key: Permission): string {
  const labels: Partial<Record<Permission, string>> = {
    'tenant:read': 'Access the restaurant workspace',
    'tenant:manage': 'Manage restaurant settings',
    'menu:toggle_availability': 'Change menu availability',
    'audit:read': 'View the activity log',
    'audit:export': 'Download the activity log',
    'roles:read': 'View roles and permissions',
    'roles:manage': 'Manage roles and permissions'
  };
  const [area, action] = key.split(':');
  const verb = action === 'read' ? 'View' : action === 'update_status' ? 'Update status of' :
    action[0].toUpperCase() + action.slice(1).replaceAll('_', ' ');
  return labels[key] ?? `${verb} ${area === 'kot' ? 'kitchen tickets' : area}`;
}
