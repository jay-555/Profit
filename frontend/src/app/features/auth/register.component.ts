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
    <div class="auth-shell">
      <div class="card">
        <div class="auth-header">
          <h1>Hospitality OS — Register</h1>
          <p>Create your account to get started.</p>
        </div>

        @if (errorMessage()) {
          <div class="alert-error">{{ errorMessage() }}</div>
        }

        @if (infoMessage()) {
          <div class="alert-info">{{ infoMessage() }}</div>
        }

        <form #registerForm="ngForm" (ngSubmit)="onSubmit()">
          <div class="form-field">
            <label for="email">Email</label>
            <input
              id="email"
              name="email"
              type="email"
              required
              email
              [(ngModel)]="email"
              placeholder="you@example.com" />
          </div>

          <div class="form-field">
            <label for="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              required
              minlength="6"
              [(ngModel)]="password"
              placeholder="At least 6 characters" />
          </div>

          <button
            class="btn btn-primary"
            type="submit"
            [disabled]="submitting() || !registerForm.valid"
            style="width: 100%;">
            {{ submitting() ? 'Creating account...' : 'Register' }}
          </button>
        </form>

        <div class="auth-footer">
          <span style="color: #64748b;">Already have an account?</span>
          <a routerLink="/login">Sign in</a>
        </div>
      </div>
    </div>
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
