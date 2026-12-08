import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { RegisteredAdmin, RestaurantSummary } from '../../core/models/admin.models';

interface RestaurantRow extends RestaurantSummary {
  primaryAdminName: string;
  primaryAdminEmail: string;
}

@Component({
  selector: 'app-super-admin-restaurants',
  standalone: true,
  imports: [FormsModule, DatePipe],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="book-page">
      <header class="book-bar">
        <div>
          <p class="book-kicker">Platform Super Admin</p>
          <h1 class="book-title">Restaurants</h1>
        </div>
      </header>

      @if (errorMessage()) {
        <div class="desk-alert is-error" role="alert">{{ errorMessage() }}</div>
      }

      <div class="book-filters">
        <label class="book-search">
          Search restaurants
          <input
            class="desk-input"
            type="search"
            [ngModel]="searchQuery()"
            (ngModelChange)="searchQuery.set($event)"
            placeholder="Name, slug, or primary admin" />
        </label>
      </div>

      @if (loading()) {
        <p class="book-empty">Loading restaurants...</p>
      } @else if (filteredRestaurants().length === 0) {
        <p class="book-empty">
          @if (restaurants().length === 0) {
            No restaurants are registered yet.
          } @else {
            No restaurants match that search.
          }
        </p>
      } @else {
        <div class="book-table-wrap">
          <table class="book-table">
            <thead>
              <tr>
                <th>Restaurant</th>
                <th>Primary admin</th>
                <th class="is-num">Members</th>
                <th>Status</th>
                <th>Created</th>
                <th class="is-num">Actions</th>
              </tr>
            </thead>
            <tbody>
              @for (restaurant of filteredRestaurants(); track restaurant.tenantId) {
                <tr>
                  <td>
                    <strong>{{ restaurant.name }}</strong>
                    <div class="book-muted tabular">{{ restaurant.slug }}</div>
                  </td>
                  <td>
                    @if (restaurant.primaryAdminName) {
                      <div>{{ restaurant.primaryAdminName }}</div>
                      <div class="book-muted">{{ restaurant.primaryAdminEmail }}</div>
                    } @else {
                      <span class="book-muted">No primary admin</span>
                    }
                  </td>
                  <td class="is-num tabular">{{ restaurant.activeMemberCount }}</td>
                  <td>
                    <span class="sa-pill" [class.is-active]="restaurant.isActive" [class.is-suspended]="!restaurant.isActive">
                      {{ restaurant.isActive ? 'Active' : 'Inactive' }}
                    </span>
                  </td>
                  <td class="tabular">{{ restaurant.createdAt | date:'mediumDate' }}</td>
                  <td class="book-row-actions">
                    <button
                      type="button"
                      [disabled]="updatingId() === restaurant.tenantId"
                      (click)="toggleStatus(restaurant)">
                      {{ restaurant.isActive ? 'Suspend' : 'Activate' }}
                    </button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </div>
  `
})
export class SuperAdminRestaurantsComponent implements OnInit {
  private readonly adminService = inject(AdminRestaurantsService);

  readonly loading = signal(true);
  readonly errorMessage = signal<string | null>(null);
  readonly restaurants = signal<RestaurantRow[]>([]);
  readonly searchQuery = signal('');
  readonly updatingId = signal<string | null>(null);

  readonly filteredRestaurants = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    if (!query) {
      return this.restaurants();
    }

    return this.restaurants().filter((restaurant) =>
      [
        restaurant.name,
        restaurant.slug,
        restaurant.primaryAdminName,
        restaurant.primaryAdminEmail
      ]
        .join(' ')
        .toLowerCase()
        .includes(query)
    );
  });

  async ngOnInit(): Promise<void> {
    try {
      const [restaurants, admins] = await Promise.all([
        this.adminService.getRestaurants(),
        this.adminService.getAdmins()
      ]);
      this.restaurants.set(restaurants.map((restaurant) => this.withPrimaryAdmin(restaurant, admins)));
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async toggleStatus(restaurant: RestaurantRow): Promise<void> {
    this.errorMessage.set(null);
    this.updatingId.set(restaurant.tenantId);

    try {
      const updated = await this.adminService.setRestaurantStatus(
        restaurant.tenantId,
        !restaurant.isActive
      );
      this.restaurants.update((rows) =>
        rows.map((row) =>
          row.tenantId === updated.tenantId
            ? {
                ...row,
                isActive: updated.isActive,
                activeMemberCount: updated.activeMemberCount
              }
            : row
        )
      );
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.updatingId.set(null);
    }
  }

  private withPrimaryAdmin(restaurant: RestaurantSummary, admins: RegisteredAdmin[]): RestaurantRow {
    const owner = admins.find(
      (admin) => admin.tenantId === restaurant.tenantId && admin.role === 'owner'
    );

    return {
      ...restaurant,
      primaryAdminName: owner?.name ?? '',
      primaryAdminEmail: owner?.email ?? ''
    };
  }
}
