import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { TenantContextInfo, TenantSummary } from '../models/tenant.models';

const ACTIVE_TENANT_STORAGE_KEY = 'hospitality_os_active_tenant_id';

@Injectable({ providedIn: 'root' })
export class TenantService {
  private readonly http = inject(HttpClient);

  private readonly _tenants = signal<TenantSummary[]>([]);
  private readonly _activeTenant = signal<TenantSummary | null>(null);
  private readonly _isLoaded = signal<boolean>(false);

  readonly tenants = this._tenants.asReadonly();
  readonly activeTenant = this._activeTenant.asReadonly();
  readonly activeTenantId = computed(() => this._activeTenant()?.tenantId ?? null);
  readonly isLoaded = this._isLoaded.asReadonly();

  private generation = 0;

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

    if (restored) {
      this._activeTenant.set(restored);
    } else if (!preserveSelection && tenants.length === 1) {
      this.setActiveTenant(tenants[0]);
    } else {
      this._activeTenant.set(null);
      localStorage.removeItem(ACTIVE_TENANT_STORAGE_KEY);
    }

    return tenants;
  }

  setActiveTenant(tenant: TenantSummary | null): void {
    ++this.generation;
    this._activeTenant.set(tenant);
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

  clear(): void {
    ++this.generation;
    this._tenants.set([]);
    this._activeTenant.set(null);
    this._isLoaded.set(false);
    localStorage.removeItem(ACTIVE_TENANT_STORAGE_KEY);
  }
}
