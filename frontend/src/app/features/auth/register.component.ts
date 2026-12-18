import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { TenantService } from '../../core/tenant/tenant.service';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <main class="auth-page auth-account">
      <div class="auth-container">
        <div class="auth-brand">
          <span class="auth-brand-link">
            <span class="desk-monogram" aria-hidden="true">H</span>
            <strong>HospitalityOS</strong>
          </span>
        </div>

        <section class="auth-card">
          <div>
            <h1 class="auth-title">Create account</h1>
          </div>

          @if (errorMessage()) {
            <div class="auth-alert is-error" role="alert">{{ errorMessage() }}</div>
          }

          @if (infoMessage()) {
            <div class="auth-alert is-info" role="status">{{ infoMessage() }}</div>
          }

          <form (ngSubmit)="registerForm.valid && onSubmit()" #registerForm="ngForm" class="auth-form">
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
                autocomplete="username" autocapitalize="none" spellcheck="false" />
            </label>

            <label class="auth-field">
              Password
              <input
                class="auth-input"
                name="password"
                type="password"
                required
                minlength="6"
                [(ngModel)]="password"
                placeholder="At least 6 characters"
                autocomplete="new-password" />
            </label>

            <button type="submit" class="auth-primary" [disabled]="submitting() || !registerForm.valid">
              {{ submitting() ? 'Creating account...' : 'Create account' }}
            </button>
          </form>

          <div class="auth-footer">
            <a routerLink="/login">Already have an account? Sign in</a>
            <a routerLink="/forgot-password">Forgot password?</a>
          </div>
        </section>
      </div>
    </main>
  `
})
export class RegisterComponent {
  private readonly authService = inject(AuthService);
  private readonly tenantService = inject(TenantService);
  private readonly router = inject(Router);

  email = '';
  password = '';

  readonly submitting = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly infoMessage = signal<string | null>(null);

  async onSubmit(): Promise<void> {
    if (this.submitting()) return;

    this.errorMessage.set(null);
    this.infoMessage.set(null);
    this.submitting.set(true);

    try {
      const result = await this.authService.register({
        email: this.email.trim(),
        password: this.password
      });

      if (!result.success) {
        this.errorMessage.set(result.error ?? 'Registration failed.');
        return;
      }

      if (result.requiresEmailConfirmation) {
        this.infoMessage.set(
          'Registration successful. Please check your email to confirm your account before signing in.'
        );
        return;
      }

      await this.tenantService.loadUserTenants();
      await this.router.navigateByUrl('/select-tenant');
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
