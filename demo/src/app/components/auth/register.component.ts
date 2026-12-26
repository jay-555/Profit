import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { DemoAuthService } from '../../services/demo-auth.service';
import { RoleService } from '../../services/role.service';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, RouterLinkActive],
  template: `
    <main class="auth-page">
      <div class="auth-container">
        <div class="auth-brand">
          <a routerLink="/dashboard" class="auth-brand-link">
            <span class="desk-monogram" aria-hidden="true">H</span>
            <span>
              <strong style="display: block; font-size: 14px;">HospitalityOS</strong>
              <span style="font-size: 12.5px; color: var(--ink-muted);">Demo Workspace · Onboarding</span>
            </span>
          </a>
          <a [routerLink]="roleService.isPlatformAdmin() ? '/super-admin/tenants' : '/dashboard'" style="font-size: 12.5px; color: var(--ink-muted); text-decoration: none; font-weight: 600;">
            {{ roleService.isPlatformAdmin() ? 'Back to Platform Desk →' : 'Back to Demo Desk →' }}
          </a>
        </div>

        <nav class="auth-tabs" aria-label="Demo authentication pages">
          <a routerLink="/login" routerLinkActive="is-active" class="auth-tab">Sign In</a>
          <a routerLink="/register" routerLinkActive="is-active" class="auth-tab">Register</a>
          <a routerLink="/forgot-password" routerLinkActive="is-active" class="auth-tab">Forgot Password</a>
        </nav>

        <section class="auth-card">
          <div>
            <p class="book-kicker">New Restaurant Account</p>
            <h1 class="auth-title">Create account</h1>
            <p class="auth-sub">Register a restaurant owner profile in demo mode and launch straight into setup.</p>
          </div>

          @if (errorMessage()) {
            <div class="auth-alert is-error" role="alert">{{ errorMessage() }}</div>
          }

          <form (ngSubmit)="onSubmit()" #regForm="ngForm" style="display: flex; flex-direction: column; gap: 12px;">
            <label class="auth-field">
              Restaurant / Brand Name
              <input
                class="auth-input"
                name="restaurantName"
                type="text"
                required
                [(ngModel)]="restaurantName"
                placeholder="e.g. Jaipur Spice Bistro"
              />
            </label>

            <label class="auth-field">
              Owner / Admin Full Name
              <input
                class="auth-input"
                name="name"
                type="text"
                required
                [(ngModel)]="name"
                placeholder="e.g. Vikram Mehta"
              />
            </label>

            <label class="auth-field">
              Work Email
              <input
                class="auth-input"
                name="email"
                type="email"
                required
                email
                [(ngModel)]="email"
                placeholder="owner@restaurant.com"
              />
            </label>

            <div style="display: grid; grid-template-columns: 1fr 140px; gap: 10px;">
              <label class="auth-field">
                Password
                <input
                  class="auth-input"
                  name="password"
                  type="password"
                  required
                  minlength="6"
                  [(ngModel)]="password"
                  placeholder="Min 6 characters"
                />
              </label>

              <label class="auth-field">
                4-Digit Terminal PIN
                <input
                  class="auth-input tabular"
                  name="pin"
                  type="text"
                  required
                  maxlength="4"
                  pattern="^[0-9]{4}$"
                  [(ngModel)]="pin"
                  placeholder="4821"
                />
              </label>
            </div>

            <button type="submit" class="auth-primary" [disabled]="!regForm.valid">
              Register &amp; Open Setup
            </button>
          </form>

          <div class="auth-demo-box">
            <span style="color: var(--ink-secondary);">Demo registration saves to local browser storage, adds the owner to the active staff book, and opens the Setup Hub.</span>
          </div>

          <div class="auth-footer">
            <span style="color: var(--ink-muted);">Already have an account?</span>
            <a routerLink="/login">Sign in →</a>
          </div>
        </section>
      </div>
    </main>
  `,
})
export class RegisterComponent {
  private readonly demoAuth = inject(DemoAuthService);
  readonly roleService = inject(RoleService);
  private readonly router = inject(Router);

  restaurantName = '';
  name = '';
  email = '';
  password = '';
  pin = '4821';
  errorMessage = signal<string | null>(null);

  onSubmit() {
    this.errorMessage.set(null);
    const res = this.demoAuth.registerAccount({
      name: this.name,
      restaurantName: this.restaurantName,
      email: this.email,
      password: this.password,
      pin: this.pin,
    });
    if (!res.success) {
      this.errorMessage.set(res.error || 'Registration failed.');
      return;
    }
    this.router.navigateByUrl('/setup');
  }
}
