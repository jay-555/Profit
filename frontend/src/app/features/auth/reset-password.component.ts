import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

@Component({
  selector: 'app-reset-password',
  standalone: true,
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="auth-shell">
      <div class="card">
        <div class="auth-header">
          <h1>Hospitality OS — Reset Password</h1>
          <p>Enter a new password for your account.</p>
        </div>

        @if (errorMessage()) {
          <div class="alert-error">{{ errorMessage() }}</div>
        }

        @if (infoMessage()) {
          <div class="alert-info">{{ infoMessage() }}</div>
        }

        <form #resetForm="ngForm" (ngSubmit)="onSubmit()">
          <div class="form-field">
            <label for="newPassword">New Password</label>
            <input
              id="newPassword"
              name="newPassword"
              type="password"
              required
              minlength="6"
              [(ngModel)]="newPassword"
              placeholder="At least 6 characters" />
          </div>

          <div class="form-field">
            <label for="confirmPassword">Confirm Password</label>
            <input
              id="confirmPassword"
              name="confirmPassword"
              type="password"
              required
              minlength="6"
              [(ngModel)]="confirmPassword"
              placeholder="Re-enter password" />
          </div>

          <button
            class="btn btn-primary"
            type="submit"
            [disabled]="submitting() || !resetForm.valid"
            style="width: 100%;">
            {{ submitting() ? 'Updating password...' : 'Update Password' }}
          </button>
        </form>

        <div class="auth-footer">
          <a routerLink="/login">Back to Sign In</a>
        </div>
      </div>
    </div>
  `
})
export class ResetPasswordComponent {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  newPassword = '';
  confirmPassword = '';
  readonly submitting = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly infoMessage = signal<string | null>(null);

  async onSubmit(): Promise<void> {
    this.errorMessage.set(null);
    this.infoMessage.set(null);

    if (this.newPassword !== this.confirmPassword) {
      this.errorMessage.set('Passwords do not match.');
      return;
    }

    this.submitting.set(true);
    try {
      const result = await this.authService.updatePassword(this.newPassword);
      if (!result.success) {
        this.errorMessage.set(result.error ?? 'Failed to update password.');
        return;
      }

      this.infoMessage.set('Password updated successfully. Redirecting...');
      setTimeout(() => void this.router.navigateByUrl('/login'), 1200);
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
