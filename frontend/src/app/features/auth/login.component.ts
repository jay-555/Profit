import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { AuthService } from '../../core/auth/auth.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { deskPathAfterSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { TenantService } from '../../core/tenant/tenant.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <main class="auth-page">
      <div class="auth-container">
        <div class="auth-brand">
          <span class="auth-brand-link">
            <span class="desk-monogram" aria-hidden="true">H</span>
            <span>
              <strong style="display: block; font-size: 14px;">HospitalityOS</strong>
              <span style="color: var(--ink-muted); font-size: 12.5px;">Workspace sign in</span>
            </span>
          </span>
        </div>

        <nav class="auth-tabs" aria-label="Account">
          <a routerLink="/login" routerLinkActive="is-active" class="auth-tab">Sign In</a>
          <a routerLink="/register" routerLinkActive="is-active" class="auth-tab">Register</a>
          <a routerLink="/forgot-password" routerLinkActive="is-active" class="auth-tab">Forgot Password</a>
        </nav>

        <section class="auth-card">
          <div>
            <p class="auth-kicker">Account access</p>
            <h1 class="auth-title">Sign in</h1>
            <p class="auth-sub">Sign in with your work email and password.</p>
          </div>

          @if (errorMessage()) {
            <div class="auth-alert is-error" role="alert">{{ errorMessage() }}</div>
          }

          <form (ngSubmit)="onSubmit()" #loginForm="ngForm" style="display: flex; flex-direction: column; gap: 12px;">
            <label class="auth-field">
              Work Email
              <input
                class="auth-input"
                name="email"
                type="email"
                required
                email
                [(ngModel)]="email"
                placeholder="you@restaurant.com"
                autocomplete="username" />
            </label>

            <label class="auth-field">
              Password
              <input
                class="auth-input"
                name="password"
                type="password"
                required
                [(ngModel)]="password"
                placeholder="••••••••"
                autocomplete="current-password" />
            </label>

            <button type="submit" class="auth-primary" [disabled]="submitting() || !loginForm.valid">
              {{ submitting() ? 'Signing in...' : 'Sign In to Workspace' }}
            </button>
          </form>

          <div class="auth-footer">
            <a routerLink="/forgot-password">Forgot password?</a>
            <a routerLink="/register">Create account →</a>
          </div>
        </section>
      </div>
    </main>
  `
})
export class LoginComponent implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly adminService = inject(AdminRestaurantsService);
  private readonly tenantService = inject(TenantService);
  private readonly setupService = inject(RestaurantSetupService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  email = '';
  password = '';

  readonly submitting = signal(false);
  readonly errorMessage = signal<string | null>(null);

  ngOnInit(): void {
    if (this.route.snapshot.queryParamMap.get('reason') === 'expired') {
      this.errorMessage.set('Your session has expired. Please sign in again.');
    }
  }

  async onSubmit(): Promise<void> {
    this.errorMessage.set(null);
    this.submitting.set(true);

    try {
      const result = await this.authService.login({
        email: this.email.trim(),
        password: this.password
      });

      if (!result.success) {
        this.errorMessage.set(result.error ?? 'Login failed.');
        return;
      }

      const isPlatformAdmin = await this.adminService.checkAccess();
      if (isPlatformAdmin) {
        await this.router.navigateByUrl('/super-admin');
        return;
      }

      const tenants = await this.tenantService.loadUserTenants();
      const active = this.tenantService.activeTenant();
      if (tenants.length === 1 || active) {
        const setup = await this.setupService.get();
        const role = active?.role ?? tenants[0]?.role;
        await this.router.navigateByUrl(deskPathAfterSetup(role, setup));
      } else {
        await this.router.navigateByUrl('/select-tenant');
      }
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
