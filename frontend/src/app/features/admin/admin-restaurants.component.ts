import { ConfirmService } from '../../shared/ui/confirm.service';
import { Component, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { AuthService } from '../../core/auth/auth.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { RestaurantSummary } from '../../core/models/admin.models';

@Component({
  selector: 'app-admin-restaurants',
  standalone: true,
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div style="max-width: 980px; margin: 2rem auto; padding: 0 1rem;">
      <header class="card" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem; gap: 1rem; flex-wrap: wrap;">
        <div>
          <h1 style="margin: 0; font-size: 1.25rem;">Platform Admin — Restaurants</h1>
          <small style="color: var(--ink-secondary);">
            Active: {{ activeCount() }} · Total: {{ restaurants().length }}
          </small>
        </div>
        <div style="display: flex; gap: 0.75rem; align-items: center;">
          <a class="btn btn-secondary" routerLink="/select-tenant">My Organizations</a>
          <a class="btn btn-secondary" routerLink="/">Dashboard</a>
          <button class="btn btn-danger" type="button" (click)="logout()">Sign Out</button>
        </div>
      </header>

      @if (errorMessage()) {
        <div class="alert-error">{{ errorMessage() }}</div>
      }

      @if (successMessage()) {
        <div class="alert-info">{{ successMessage() }}</div>
      }

      <section class="card" style="margin-bottom: 1.5rem;">
        <h2 style="margin-top: 0; font-size: 1rem;">Register New Restaurant</h2>
        <form #regForm="ngForm" (ngSubmit)="register()" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 0.75rem; align-items: start;">
          <div class="form-field" style="margin-bottom: 0;">
            <label for="restaurantName">Restaurant Name</label>
            <input
              id="restaurantName"
              name="restaurantName"
              type="text"
              required
              [ngModel]="name"
              (ngModelChange)="onNameChange($event)"
              placeholder="BhookDesk Bistro" />
          </div>

          <div class="form-field" style="margin-bottom: 0;">
            <label for="restaurantSlug">Slug</label>
            <input
              id="restaurantSlug"
              name="restaurantSlug"
              type="text"
              required
              pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
              [ngModel]="slug"
              (ngModelChange)="onSlugChange($event)"
              placeholder="bhookdesk-bistro" />
            <small style="color: var(--ink-muted); font-size: 0.75rem;">Lowercase letters, numbers, and hyphens</small>
          </div>

          <div class="form-field" style="margin-bottom: 0;">
            <label for="ownerEmail">Owner Email</label>
            <input
              id="ownerEmail"
              name="ownerEmail"
              type="email"
              required
              email
              [(ngModel)]="ownerEmail"
              placeholder="owner@restaurant.com" />
          </div>

          <div class="form-field" style="margin-bottom: 0;">
            <label for="ownerPassword">Owner Password (if new user)</label>
            <input
              id="ownerPassword"
              name="ownerPassword"
              type="password"
              minlength="6"
              [(ngModel)]="ownerPassword"
              placeholder="Min 6 chars for new owner" />
          </div>

          <div style="padding-top: 1.45rem;">
            <button
              class="btn btn-primary"
              type="submit"
              style="width: 100%;"
              [disabled]="saving() || !regForm.valid">
              {{ saving() ? 'Registering...' : 'Register Restaurant' }}
            </button>
          </div>
        </form>
      </section>

      <section class="card">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
          <h2 style="margin: 0; font-size: 1rem;">Registered Clients / Restaurants</h2>
          <label style="font-size: 0.875rem; display: flex; align-items: center; gap: 0.4rem;">
            <input type="checkbox" [ngModel]="activeOnly()" (ngModelChange)="activeOnly.set($event)" />
            Active only
          </label>
        </div>

        @if (loading()) {
          <p>Loading restaurants...</p>
        } @else if (filteredRestaurants().length === 0) {
          <p style="color: var(--ink-muted);">No restaurants found.</p>
        } @else {
          <table style="width: 100%; border-collapse: collapse;">
            <thead>
              <tr style="text-align: left; border-bottom: 1px solid var(--border-hairline);">
                <th style="padding: 0.5rem;">Name</th>
                <th style="padding: 0.5rem;">Slug</th>
                <th style="padding: 0.5rem;">Members</th>
                <th style="padding: 0.5rem;">Status</th>
                <th style="padding: 0.5rem;">Action</th>
              </tr>
            </thead>
            <tbody>
              @for (item of filteredRestaurants(); track item.tenantId) {
                <tr style="border-bottom: 1px solid var(--bg-muted);">
                  <td style="padding: 0.5rem;"><strong>{{ item.name }}</strong></td>
                  <td style="padding: 0.5rem;"><code>{{ item.slug }}</code></td>
                  <td style="padding: 0.5rem;">{{ item.activeMemberCount }}</td>
                  <td style="padding: 0.5rem;">
                    <span [style.color]="item.isActive ? '#1F9D55' : '#9B1C1C'">
                      {{ item.isActive ? 'Active' : 'Inactive' }}
                    </span>
                  </td>
                  <td style="padding: 0.5rem;">
                    <button
                      class="btn btn-secondary"
                      type="button"
                      [disabled]="saving()"
                      (click)="toggleStatus(item)">
                      {{ item.isActive ? 'Deactivate' : 'Activate' }}
                    </button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }
      </section>
    </div>
  `
})
export class AdminRestaurantsComponent implements OnInit {
  private readonly confirmDialog = inject(ConfirmService);
  private readonly adminService = inject(AdminRestaurantsService);
  private readonly authService = inject(AuthService);

  readonly restaurants = signal<RestaurantSummary[]>([]);
  readonly activeOnly = signal(false);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  readonly activeCount = computed(
    () => this.restaurants().filter((r) => r.isActive).length
  );

  readonly filteredRestaurants = computed(() =>
    this.activeOnly()
      ? this.restaurants().filter((r) => r.isActive)
      : this.restaurants()
  );

  name = '';
  slug = '';
  ownerEmail = '';
  ownerPassword = '';
  private slugEditedManually = false;

  async ngOnInit(): Promise<void> {
    await this.loadRestaurants();
  }

  onNameChange(value: string): void {
    this.name = value;
    if (!this.slugEditedManually) {
      this.slug = value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    }
  }

  onSlugChange(value: string): void {
    this.slug = value;
    this.slugEditedManually = value.trim().length > 0;
  }

  async loadRestaurants(): Promise<void> {
    this.loading.set(true);
    this.errorMessage.set(null);
    try {
      this.restaurants.set(await this.adminService.getRestaurants());
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async register(): Promise<void> {
    const password = this.ownerPassword.trim();
    if (password.length > 0 && password.length < 6) {
      this.errorMessage.set('Owner password must be at least 6 characters.');
      return;
    }

    this.saving.set(true);
    this.errorMessage.set(null);
    this.successMessage.set(null);

    try {
      const created = await this.adminService.registerRestaurant({
        name: this.name.trim(),
        slug: this.slug.trim(),
        ownerEmail: this.ownerEmail.trim(),
        ownerPassword: password.length > 0 ? password : undefined
      });
      this.restaurants.update((list) => [created, ...list]);
      this.successMessage.set(`Registered "${created.name}" (${created.slug}).`);
      this.name = '';
      this.slug = '';
      this.ownerEmail = '';
      this.ownerPassword = '';
      this.slugEditedManually = false;
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async toggleStatus(item: RestaurantSummary): Promise<void> {
    if (item.isActive) {
      const confirmed = await this.confirmDialog.ask({
        title: `Deactivate "${item.name}"?`,
        message: 'Members will lose access until it is reactivated.',
        confirmLabel: 'Deactivate',
        tone: 'danger'
      });
      if (!confirmed) {
        return;
      }
    }

    this.saving.set(true);
    this.errorMessage.set(null);
    try {
      const updated = await this.adminService.setRestaurantStatus(
        item.tenantId,
        !item.isActive
      );
      this.restaurants.update((list) =>
        list.map((r) => (r.tenantId === item.tenantId ? updated : r))
      );
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async logout(): Promise<void> {
    await this.authService.logout();
  }
}
