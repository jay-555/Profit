import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

@Component({
  selector: 'app-super-admin-register',
  standalone: true,
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="book-page">
      <header class="book-bar">
        <div>
          <p class="book-kicker">Platform provisioning</p>
          <h1 class="book-title">Register restaurant &amp; admin</h1>
        </div>
        <div class="book-actions">
          <a routerLink="/super-admin/admins">Back to admins</a>
        </div>
      </header>

      <section class="desk-panel">
        <p class="book-muted" style="margin: 0;">
          Creates the restaurant and its primary admin account. The admin can sign in with this email and password.
        </p>

        @if (errorMessage()) {
          <div class="desk-alert is-error" role="alert">{{ errorMessage() }}</div>
        }

        <form class="desk-form" #regForm="ngForm" (ngSubmit)="submit()">
          <p class="desk-section-title" style="border-top: 0; padding-top: 0; margin-top: 0;">1. Restaurant</p>
          <div class="desk-grid">
            <label>
              Restaurant name
              <input
                class="desk-input"
                name="name"
                required
                [ngModel]="name"
                (ngModelChange)="onNameChange($event)"
                placeholder="BhookDesk Bistro" />
            </label>
            <label>
              URL slug
              <input
                class="desk-input tabular"
                name="slug"
                required
                pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
                [ngModel]="slug"
                (ngModelChange)="onSlugChange($event)"
                placeholder="bhookdesk-bistro" />
            </label>
          </div>

          <p class="desk-section-title">2. Primary admin</p>
          <div class="desk-grid">
            <label>
              Admin full name
              <input class="desk-input" name="ownerName" required [(ngModel)]="ownerName" placeholder="Kabir Sharma" />
            </label>
            <label>
              Admin email
              <input
                class="desk-input"
                name="ownerEmail"
                type="email"
                required
                email
                [(ngModel)]="ownerEmail"
                placeholder="owner@restaurant.com" />
            </label>
            <label style="grid-column: 1 / -1;">
              Initial password
              <input
                class="desk-input"
                name="ownerPassword"
                type="password"
                required
                minlength="6"
                [(ngModel)]="ownerPassword"
                placeholder="At least 6 characters"
                autocomplete="new-password" />
            </label>
          </div>

          <div class="desk-form-actions">
            <a routerLink="/super-admin/admins">Cancel</a>
            <button type="submit" class="book-primary" [disabled]="submitting() || !regForm.valid">
              {{ submitting() ? 'Registering...' : 'Register admin' }}
            </button>
          </div>
        </form>
      </section>
    </div>
  `
})
export class SuperAdminRegisterComponent {
  private readonly adminService = inject(AdminRestaurantsService);
  private readonly router = inject(Router);

  readonly submitting = signal(false);
  readonly errorMessage = signal<string | null>(null);

  name = '';
  slug = '';
  ownerName = '';
  ownerEmail = '';
  ownerPassword = '';
  private slugManual = false;

  onNameChange(value: string): void {
    this.name = value;
    if (!this.slugManual) {
      this.slug = value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    }
  }

  onSlugChange(value: string): void {
    this.slug = value;
    this.slugManual = value.trim().length > 0;
  }

  async submit(): Promise<void> {
    this.errorMessage.set(null);
    this.submitting.set(true);

    try {
      const created = await this.adminService.registerRestaurant({
        name: this.name.trim(),
        slug: this.slug.trim(),
        ownerName: this.ownerName.trim(),
        ownerEmail: this.ownerEmail.trim(),
        ownerPassword: this.ownerPassword
      });

      this.adminService.setNotice(`${this.ownerName.trim()} is registered for ${created.name}.`);
      await this.router.navigateByUrl('/super-admin/admins');
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
