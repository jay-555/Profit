import { Component, DestroyRef, inject, signal, ChangeDetectionStrategy } from '@angular/core';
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
            <h1 class="auth-title">Reset password</h1>
            <p class="auth-sub">Enter a new password for your account.</p>
          </div>

          @if (errorMessage()) {
            <div class="auth-alert is-error" role="alert">{{ errorMessage() }}</div>
          }

          @if (infoMessage()) {
            <div class="auth-alert is-info" role="status">{{ infoMessage() }}</div>
          }

          <form (ngSubmit)="resetForm.valid && onSubmit()" #resetForm="ngForm" class="auth-form">
            <label class="auth-field">
              New Password
              <input
                class="auth-input"
                name="newPassword"
                type="password"
                required
                minlength="6"
                [(ngModel)]="newPassword"
                placeholder="At least 6 characters"
                autocomplete="new-password" />
            </label>

            <label class="auth-field">
              Confirm Password
              <input
                class="auth-input"
                name="confirmPassword"
                type="password"
                required
                minlength="6"
                [(ngModel)]="confirmPassword"
                placeholder="Re-enter password"
                autocomplete="new-password" />
            </label>

            <button type="submit" class="auth-primary" [disabled]="submitting() || completed() || !resetForm.valid">
              {{ submitting() ? 'Updating password...' : 'Update password' }}
            </button>
          </form>

          <div class="auth-footer">
            <a routerLink="/login">Back to sign in</a>
          </div>
        </section>
      </div>
    </main>
  `
})
export class ResetPasswordComponent {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  newPassword = '';
  confirmPassword = '';
  readonly submitting = signal(false);
  readonly completed = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly infoMessage = signal<string | null>(null);

  async onSubmit(): Promise<void> {
    if (this.submitting() || this.completed()) return;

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

      if (this.destroyRef.destroyed) return;

      this.completed.set(true);
      this.infoMessage.set('Password updated successfully. Redirecting...');
      const redirect = setTimeout(() => void this.router.navigateByUrl('/login'), 1200);
      this.destroyRef.onDestroy(() => clearTimeout(redirect));
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
