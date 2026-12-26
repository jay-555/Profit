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
          <h1 class="book-title">Platform overview</h1>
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
        <p class="book-empty">Loading restaurants…</p>
      } @else if (!errorMessage()) {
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
        <section class="book-card platform-recent">
          <div class="book-bar">
            <h2>Recently registered restaurants</h2>
            <a routerLink="/super-admin/restaurants">View all restaurants →</a>
          </div>
          @for (restaurant of recent(); track restaurant.tenantId) {
            <div class="restaurant-summary">
              <div><strong>{{restaurant.name}}</strong><small>{{restaurant.slug}}</small></div>
              <span>{{restaurant.activeMemberCount}} active staff</span>
              <span class="sa-pill" [class.is-active]="restaurant.isActive" [class.is-suspended]="!restaurant.isActive">{{restaurant.isActive ? 'Active' : 'Suspended'}}</span>
            </div>
          } @empty { <p class="book-muted">Register your first restaurant to see it here.</p> }
        </section>
        <a class="admin-directory" routerLink="/super-admin/admins">View registered admins →</a>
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

  readonly recent = computed(() => [...this.restaurants()]
    .sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0,5));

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
