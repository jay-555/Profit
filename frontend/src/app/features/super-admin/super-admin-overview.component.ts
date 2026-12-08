import { Component, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { RegisteredAdmin, RestaurantSummary } from '../../core/models/admin.models';

@Component({
  selector: 'app-super-admin-overview',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="book-page">
      <header class="book-bar">
        <div>
          <p class="book-kicker">Platform Super Admin</p>
          <h1 class="book-title">Fleet overview</h1>
        </div>
        <div class="book-actions">
          <a routerLink="/super-admin/restaurants">Restaurants</a>
          <a class="book-primary" routerLink="/super-admin/admins/register">+ Register Admin</a>
        </div>
      </header>

      @if (errorMessage()) {
        <div class="desk-alert is-error" role="alert">{{ errorMessage() }}</div>
      }

      @if (loading()) {
        <p class="book-empty">Loading the fleet...</p>
      } @else {
        <section class="stat-grid" aria-label="Live fleet">
          <div class="stat">
            <span>Restaurants</span>
            <strong class="tabular">{{ restaurants().length }}</strong>
            <p class="book-muted">Registered</p>
          </div>
          <div class="stat">
            <span>Active</span>
            <strong class="tabular">{{ activeCount() }}</strong>
            <p class="book-muted">Open for sign-in</p>
          </div>
          <div class="stat">
            <span>Inactive</span>
            <strong class="tabular">{{ inactiveCount() }}</strong>
            <p class="book-muted">Suspended</p>
          </div>
          <div class="stat">
            <span>Registered admins</span>
            <strong class="tabular">{{ admins().length }}</strong>
            <p class="book-muted">Restaurant owners and admins</p>
          </div>
        </section>
      }
    </div>
  `
})
export class SuperAdminOverviewComponent implements OnInit {
  private readonly adminService = inject(AdminRestaurantsService);

  readonly loading = signal(true);
  readonly errorMessage = signal<string | null>(null);
  readonly restaurants = signal<RestaurantSummary[]>([]);
  readonly admins = signal<RegisteredAdmin[]>([]);

  readonly activeCount = computed(() => this.restaurants().filter((restaurant) => restaurant.isActive).length);
  readonly inactiveCount = computed(() => this.restaurants().length - this.activeCount());

  async ngOnInit(): Promise<void> {
    try {
      const [restaurants, admins] = await Promise.all([
        this.adminService.getRestaurants(),
        this.adminService.getAdmins()
      ]);
      this.restaurants.set(restaurants);
      this.admins.set(admins);
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }
}
