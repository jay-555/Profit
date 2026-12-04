import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { ApiMeResponse } from '../../core/models/auth.models';
import { TenantContextInfo } from '../../core/models/tenant.models';
import { TenantService } from '../../core/tenant/tenant.service';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div style="max-width: 900px; margin: 2rem auto; padding: 0 1rem;">
      <header class="card" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem;">
        <div>
          <h1 style="margin: 0; font-size: 1.25rem;">Hospitality OS</h1>
          <small style="color: #475569;">
            {{ tenantService.activeTenant()?.name }} ({{ permissionService.currentRole() }})
          </small>
        </div>

        <div style="display: flex; gap: 0.75rem; align-items: center;">
          @if (adminService.isPlatformAdmin()) {
            <a class="btn btn-secondary" routerLink="/admin/restaurants">Platform Admin</a>
          }
          @if (permissionService.hasPermission('members:read')) {
            <a class="btn btn-secondary" routerLink="/members">Team Members</a>
          }
          <a class="btn btn-secondary" routerLink="/select-tenant">Switch Tenant</a>
          <button class="btn btn-danger" type="button" (click)="logout()">Sign Out</button>
        </div>
      </header>

      @if (errorMessage()) {
        <div class="alert-error">{{ errorMessage() }}</div>
      }

      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1rem;">
        <section class="card">
          <h2 style="margin-top: 0; font-size: 1rem;">Verified User (.NET /api/auth/me)</h2>
          @if (loading()) {
            <p>Verifying session...</p>
          } @else if (apiUser()) {
            <p><strong>User ID:</strong> {{ apiUser()?.userId }}</p>
            <p><strong>Email:</strong> {{ apiUser()?.email }}</p>
            <p><strong>JWT Role:</strong> {{ apiUser()?.role }}</p>
          }
        </section>

        <section class="card">
          <h2 style="margin-top: 0; font-size: 1rem;">Active Tenant (.NET /api/tenants/current)</h2>
          @if (loading()) {
            <p>Resolving tenant context...</p>
          } @else if (apiTenant()) {
            <p><strong>Name:</strong> {{ apiTenant()?.name }}</p>
            <p><strong>Slug:</strong> {{ apiTenant()?.slug }}</p>
            <p><strong>Role:</strong> {{ apiTenant()?.role }}</p>
            <p><strong>Permissions:</strong> {{ permissionService.permissions().join(', ') }}</p>
          }
        </section>
      </div>
    </div>
  `
})
export class DashboardComponent implements OnInit {
  private readonly authService = inject(AuthService);
  readonly adminService = inject(AdminRestaurantsService);
  readonly tenantService = inject(TenantService);
  readonly permissionService = inject(PermissionService);

  readonly loading = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly apiUser = signal<ApiMeResponse | null>(null);
  readonly apiTenant = signal<TenantContextInfo | null>(null);

  async ngOnInit(): Promise<void> {
    this.loading.set(true);
    this.errorMessage.set(null);

    try {
      const [me, currentTenant] = await Promise.all([
        this.authService.fetchCurrentUserFromApi(),
        this.tenantService.fetchCurrentTenantContext(),
        this.adminService.checkAccess()
      ]);
      this.apiUser.set(me);
      this.apiTenant.set(currentTenant);
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async logout(): Promise<void> {
    await this.authService.logout();
  }
}
