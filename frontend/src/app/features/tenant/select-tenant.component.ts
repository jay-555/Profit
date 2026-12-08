import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { AuthService } from '../../core/auth/auth.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { TenantSummary } from '../../core/models/tenant.models';
import { deskPathAfterSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { TenantService } from '../../core/tenant/tenant.service';

@Component({
  selector: 'app-select-tenant',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div style="max-width: 520px; margin: 4rem auto; padding: 0 1rem;">
      <div class="card">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
          <h2 style="margin: 0;">Select Organization</h2>
          <div style="display: flex; gap: 0.5rem;">
            @if (adminService.isPlatformAdmin()) {
              <a class="btn btn-secondary" routerLink="/admin/restaurants">Platform Admin</a>
            }
            <button class="btn btn-secondary" type="button" (click)="logout()">Sign Out</button>
          </div>
        </div>

        @if (errorMessage()) {
          <div class="alert-error">{{ errorMessage() }}</div>
        }

        @if (loading()) {
          <p>Loading your organizations...</p>
        } @else if (tenants().length === 0) {
          <div class="alert-info">
            You do not belong to any active organization yet. Ask an owner or admin to invite
            <strong>{{ authService.user()?.email }}</strong>.
          </div>
          <button class="btn btn-primary" type="button" (click)="reload()">Refresh</button>
        } @else {
          <div style="display: flex; flex-direction: column; gap: 0.75rem;">
            @for (tenant of tenants(); track tenant.tenantId) {
              <button
                type="button"
                class="btn btn-secondary"
                style="justify-content: space-between; padding: 0.9rem 1rem;"
                (click)="selectTenant(tenant)">
                <span><strong>{{ tenant.name }}</strong> ({{ tenant.slug }})</span>
                <span style="text-transform: uppercase; font-size: 0.75rem;">{{ tenant.role }}</span>
              </button>
            }
          </div>
        }
      </div>
    </div>
  `
})
export class SelectTenantComponent implements OnInit {
  readonly authService = inject(AuthService);
  readonly adminService = inject(AdminRestaurantsService);
  private readonly tenantService = inject(TenantService);
  private readonly setupService = inject(RestaurantSetupService);
  private readonly router = inject(Router);

  readonly tenants = this.tenantService.tenants;
  readonly loading = signal(false);
  readonly errorMessage = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    await this.adminService.checkAccess();
    if (!this.tenantService.isLoaded()) {
      await this.reload();
    }
  }

  async reload(): Promise<void> {
    this.errorMessage.set(null);
    this.loading.set(true);
    try {
      await this.tenantService.loadUserTenants();
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async selectTenant(tenant: TenantSummary): Promise<void> {
    this.tenantService.setActiveTenant(tenant);
    this.errorMessage.set(null);
    try {
      const setup = await this.setupService.get();
      await this.router.navigateByUrl(deskPathAfterSetup(tenant.role, setup));
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    }
  }

  async logout(): Promise<void> {
    await this.authService.logout();
  }
}
