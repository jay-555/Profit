import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

@Component({
  selector: 'app-forgot-password',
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
            <h1 class="auth-title">Forgot password</h1>
            <p class="auth-sub">Enter your work email and we will send a password reset link.</p>
          </div>

          @if (errorMessage()) {
            <div class="auth-alert is-error" role="alert">{{ errorMessage() }}</div>
          }

          @if (infoMessage()) {
            <div class="auth-alert is-info" role="status">{{ infoMessage() }}</div>
          }

          <form (ngSubmit)="forgotForm.valid && onSubmit()" #forgotForm="ngForm" class="auth-form">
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

            <button type="submit" class="auth-primary" [disabled]="submitting() || !forgotForm.valid">
              {{ submitting() ? 'Sending reset link...' : 'Send reset link' }}
            </button>
          </form>

          <div class="auth-footer">
            <a routerLink="/login">Back to sign in</a>
            <a routerLink="/register">Create account →</a>
          </div>
        </section>
      </div>
    </main>
  `
})
export class ForgotPasswordComponent {
  private readonly authService = inject(AuthService);

  email = '';
  readonly submitting = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly infoMessage = signal<string | null>(null);

  async onSubmit(): Promise<void> {
    if (this.submitting()) return;

    this.errorMessage.set(null);
    this.infoMessage.set(null);
    this.submitting.set(true);

    try {
      const result = await this.authService.requestPasswordReset(this.email.trim());
      if (!result.success) {
        this.errorMessage.set(result.error ?? 'Could not send password reset email.');
        return;
      }

      this.infoMessage.set(
        'If an account exists for that email, a password reset link has been sent.'
      );
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
