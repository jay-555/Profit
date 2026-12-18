import { Component, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { RegisteredAdmin } from '../../core/models/admin.models';

@Component({
  selector: 'app-super-admin-admins',
  standalone: true,
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="book-page">
      <header class="book-bar">
        <div>
          <p class="book-kicker">Platform Super Admin</p>
          <h1 class="book-title">Registered Admins</h1>
        </div>
        <div class="book-actions">
          <a class="book-primary" routerLink="/super-admin/admins/register">+ Register Admin</a>
        </div>
      </header>

      <section class="stat-grid" aria-label="Registered admins">
        <div class="stat">
          <span>Registered admins</span>
          <strong class="tabular">{{ admins().length }}</strong>
          <p class="book-muted">Restaurant owners and admins</p>
        </div>
        <div class="stat">
          <span>Active</span>
          <strong class="tabular">{{ activeCount() }}</strong>
          <p class="book-muted">Can sign in to a restaurant</p>
        </div>
        <div class="stat">
          <span>Restaurants</span>
          <strong class="tabular">{{ restaurantCount() }}</strong>
          <p class="book-muted">With at least one admin</p>
        </div>
      </section>

      @if (notice()) {
        <div class="desk-alert is-info" role="status">{{ notice() }}</div>
      }

      @if (errorMessage()) {
        <div class="desk-alert is-error" role="alert">{{ errorMessage() }}</div>
      }

      <div class="book-filters directory-controls">
        <label>Access
          <select class="desk-input" [ngModel]="access()" (ngModelChange)="access.set($event)">
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </label>
        <label class="book-search">
          Search admins
          <input class="desk-input" type="search" [ngModel]="searchQuery()" (ngModelChange)="searchQuery.set($event)" placeholder="Name, email, or restaurant" />
        </label>
      </div>

      @if (!loading() && !errorMessage()) {
        <div class="directory-count" role="status">
          {{filteredAdmins().length}} of {{admins().length}} admins
          @if (access()!=='all' || searchQuery()) {
            <button type="button" (click)="access.set('all');searchQuery.set('')">Clear filters</button>
          }
        </div>
      }
      @if (loading()) {
        <p class="book-empty">Loading registered admins...</p>
      } @else if (filteredAdmins().length === 0) {
        <p class="book-empty">
          @if (admins().length === 0) {
            No restaurant admins are registered yet.
          } @else {
            No admins match that search.
          }
        </p>
      } @else {
        <div class="book-table-wrap">
          <table class="book-table">
            <thead>
              <tr>
                <th>Admin</th>
                <th>Restaurant</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              @for (admin of filteredAdmins(); track admin.membershipId) {
                <tr>
                  <td><strong>{{ admin.name }}</strong></td>
                  <td data-label="Restaurant">
                    {{ admin.tenantName }}
                    <div class="book-muted tabular">{{ admin.tenantSlug }}</div>
                  </td>
                  <td>{{ admin.email }}</td>
                  <td data-label="Role">{{ roleLabel(admin.role) }}</td>
                  <td>
                    <span class="sa-pill" [class.is-active]="admin.isActive" [class.is-suspended]="!admin.isActive">
                      {{ admin.isActive ? 'Active' : 'Disabled' }}
                    </span>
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
export class SuperAdminAdminsComponent implements OnInit {
  private readonly adminService = inject(AdminRestaurantsService);

  readonly loading = signal(true);
  readonly errorMessage = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly admins = signal<RegisteredAdmin[]>([]);
  readonly searchQuery = signal('');
  readonly access = signal('all');

  readonly activeCount = computed(() => this.admins().filter((admin) => admin.isActive).length);
  readonly restaurantCount = computed(() => new Set(this.admins().map((admin) => admin.tenantId)).size);
  readonly filteredAdmins = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const access = this.access();
    const rows = this.admins().filter(row => access === 'all' || row.isActive === (access === 'active'));
    if (!query) return rows;

    return rows.filter((admin) =>
      [admin.name, admin.email, admin.tenantName, admin.tenantSlug]
        .join(' ')
        .toLowerCase()
        .includes(query)
    );
  });

  async ngOnInit(): Promise<void> {
    const pendingNotice = this.adminService.consumeNotice();
    if (pendingNotice) {
      this.notice.set(pendingNotice);
    }

    try {
      this.admins.set(await this.adminService.getAdmins());
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  roleLabel(role: string): string {
    return role === 'owner' ? 'Primary admin' : 'Admin';
  }
}
