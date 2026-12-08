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
    <div class="auth-shell">
      <div class="card">
        <div class="auth-header">
          <h1>Hospitality OS — Forgot Password</h1>
          <p>Enter your email and we will send you a password reset link.</p>
        </div>

        @if (errorMessage()) {
          <div class="alert-error">{{ errorMessage() }}</div>
        }

        @if (infoMessage()) {
          <div class="alert-info">{{ infoMessage() }}</div>
        }

        <form #forgotForm="ngForm" (ngSubmit)="onSubmit()">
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

          <button
            class="btn btn-primary"
            type="submit"
            [disabled]="submitting() || !forgotForm.valid"
            style="width: 100%;">
            {{ submitting() ? 'Sending reset link...' : 'Send Reset Link' }}
          </button>
        </form>

        <div class="auth-footer">
          <a routerLink="/login">Back to Sign In</a>
          <a routerLink="/register">Create account</a>
        </div>
      </div>
    </div>
  `
})
export class ForgotPasswordComponent {
  private readonly authService = inject(AuthService);

  email = '';
  readonly submitting = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly infoMessage = signal<string | null>(null);

  async onSubmit(): Promise<void> {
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
