import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Permission } from '../models/rbac.models';
import { TenantContextInfo, TenantSummary } from '../models/tenant.models';

const ACTIVE_TENANT_STORAGE_KEY = 'hospitality_os_active_tenant_id';

@Injectable({ providedIn: 'root' })
export class TenantService {
  private readonly http = inject(HttpClient);

  private readonly _tenants = signal<TenantSummary[]>([]);
  private readonly _activeTenant = signal<TenantSummary | null>(null);
  private readonly _outletRole = signal<string | null>(null);
  private readonly _outletPermissions = signal<Permission[] | null>(null);
  private readonly _isLoaded = signal<boolean>(false);

  readonly tenants = this._tenants.asReadonly();
  readonly activeTenant = this._activeTenant.asReadonly();
  readonly activeTenantId = computed(() => this._activeTenant()?.tenantId ?? null);
  readonly activeRole = computed(() => this._outletRole() ?? this._activeTenant()?.role ?? null);
  readonly activePermissions = computed<readonly Permission[]>(
    () => this._outletPermissions() ?? this._activeTenant()?.permissions ?? []
  );
  readonly isLoaded = this._isLoaded.asReadonly();

  private generation = 0;
  private readonly _accessRevision = signal(0);
  readonly accessRevision = this._accessRevision.asReadonly();

  private accessFingerprint(role: string | null | undefined, permissions: readonly Permission[] | null | undefined): string {
    return JSON.stringify([role ?? null, [...new Set(permissions ?? [])].sort()]);
  }

  private replaceActive(next: TenantSummary | null): void {
    const key = (value: TenantSummary | null, role?: string | null, perms?: readonly Permission[] | null) =>
      value ? JSON.stringify([value.tenantId, role ?? value.role, [...new Set(perms ?? value.permissions ?? [])].sort()]) : null;
    const prevKey = key(this._activeTenant(), this._outletRole(), this._outletPermissions());
    this._outletRole.set(null);
    this._outletPermissions.set(null);
    if (prevKey !== key(next)) this._accessRevision.update(n => n + 1);
    this._activeTenant.set(next);
  }

  setOutletAccess(outletRole?: string | null, permissions?: readonly Permission[] | null): void {
    const prevFp = this.accessFingerprint(this.activeRole(), this.activePermissions());
    const normalizedRole = outletRole && outletRole.trim() ? outletRole.trim() : null;
    const normalizedPerms = permissions ? [...permissions] : null;
    this._outletRole.set(normalizedRole);
    this._outletPermissions.set(normalizedPerms);
    const nextFp = this.accessFingerprint(this.activeRole(), this.activePermissions());
    if (prevFp !== nextFp) this._accessRevision.update(n => n + 1);
  }

  resetOutletAccess(): void {
    this.setOutletAccess(null, null);
  }

  async loadUserTenants(preserveSelection = false): Promise<TenantSummary[]> {
    const generation = ++this.generation;
    const previous = this.activeTenantId();
    const tenants = await firstValueFrom(
      this.http.get<TenantSummary[]>(`${environment.apiBaseUrl}/tenants`)
    );

    if (generation !== this.generation) return this.tenants();
    this._tenants.set(tenants);
    this._isLoaded.set(true);

    const savedId = preserveSelection ? previous : localStorage.getItem(ACTIVE_TENANT_STORAGE_KEY);
    const restored = savedId
      ? tenants.find((t) => t.tenantId === savedId) ?? null
      : null;

    if (preserveSelection && restored && restored.tenantId===this.activeTenantId() &&
        restored.role===this.activeTenant()?.role) {
      // Refresh tenant grants without temporarily replacing a narrower outlet role.
      const before=this.accessFingerprint(this.activeRole(),this.activePermissions());
      const current=this._activeTenant();
      if (!current || current.name!==restored.name || current.slug!==restored.slug ||
          this.accessFingerprint(current.role, current.permissions)!==this.accessFingerprint(restored.role, restored.permissions)) {
        this._activeTenant.set(restored);
      }
      if (before!==this.accessFingerprint(this.activeRole(),this.activePermissions())) this._accessRevision.update(n=>n+1);
    } else if (restored) {
      this.replaceActive(restored);
    } else if (!preserveSelection && tenants.length === 1) {
      this.setActiveTenant(tenants[0]);
    } else {
      this.replaceActive(null);
      localStorage.removeItem(ACTIVE_TENANT_STORAGE_KEY);
    }

    return tenants;
  }

  setActiveTenant(tenant: TenantSummary | null): void {
    ++this.generation;
    this.replaceActive(tenant);
    if (tenant) {
      localStorage.setItem(ACTIVE_TENANT_STORAGE_KEY, tenant.tenantId);
    } else {
      localStorage.removeItem(ACTIVE_TENANT_STORAGE_KEY);
    }
  }

  fetchCurrentTenantContext(): Promise<TenantContextInfo> {
    return firstValueFrom(
      this.http.get<TenantContextInfo>(`${environment.apiBaseUrl}/tenants/current`)
    );
  }

  /** Forgets the signed-in user's restaurants. The last one used stays saved, so the next sign-in opens it. */
  clear(): void {
    ++this.generation;
    this._tenants.set([]);
    this.replaceActive(null);
    this._isLoaded.set(false);
  }
}
