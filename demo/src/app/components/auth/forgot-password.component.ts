import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { DemoAuthService } from '../../services/demo-auth.service';
import { RoleService } from '../../services/role.service';

@Component({
  selector: 'app-forgot-password',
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
              <span style="font-size: 12.5px; color: var(--ink-muted);">Demo Workspace · Account Recovery</span>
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
            <p class="book-kicker">Password Recovery</p>
            <h1 class="auth-title">Reset password</h1>
            <p class="auth-sub">Enter your registered work email to receive a simulated demo verification code.</p>
          </div>

          @if (errorMessage()) {
            <div class="auth-alert is-error" role="alert">{{ errorMessage() }}</div>
          }

          @if (infoMessage()) {
            <div class="auth-alert is-info" role="status">{{ infoMessage() }}</div>
          }

          @if (!codeSent()) {
            <form (ngSubmit)="sendReset()" #forgotForm="ngForm" style="display: flex; flex-direction: column; gap: 12px;">
              <label class="auth-field">
                Registered Email
                <input
                  class="auth-input"
                  name="email"
                  type="email"
                  required
                  email
                  [(ngModel)]="email"
                  placeholder="lucky.jain@amberhospitality.in"
                />
              </label>

              <button type="submit" class="auth-primary" [disabled]="!forgotForm.valid">
                Send Demo Reset Code
              </button>
            </form>
          } @else {
            <form (ngSubmit)="confirmReset()" #resetForm="ngForm" style="display: flex; flex-direction: column; gap: 12px;">
              <label class="auth-field">
                6-Digit Verification Code
                <input
                  class="auth-input tabular"
                  name="code"
                  type="text"
                  required
                  [(ngModel)]="code"
                  placeholder="Enter 6-digit code"
                />
              </label>

              <label class="auth-field">
                New Password
                <input
                  class="auth-input"
                  name="newPassword"
                  type="password"
                  required
                  minlength="6"
                  [(ngModel)]="newPassword"
                  placeholder="Min 6 characters"
                />
              </label>

              <button type="submit" class="auth-primary" [disabled]="!resetForm.valid">
                Update Password &amp; Sign In
              </button>
            </form>
          }

          <div class="auth-footer">
            <a routerLink="/login">← Back to Sign In</a>
            <a routerLink="/register">Create account</a>
          </div>
        </section>
      </div>
    </main>
  `,
})
export class ForgotPasswordComponent {
  private readonly demoAuth = inject(DemoAuthService);
  readonly roleService = inject(RoleService);
  private readonly router = inject(Router);

  email = 'lucky.jain@amberhospitality.in';
  code = '';
  newPassword = '';

  codeSent = signal(false);
  errorMessage = signal<string | null>(null);
  infoMessage = signal<string | null>(null);

  sendReset() {
    this.errorMessage.set(null);
    this.infoMessage.set(null);
    const res = this.demoAuth.requestPasswordReset(this.email);
    if (!res.success) {
      this.errorMessage.set(res.error || 'Could not generate reset code.');
      return;
    }
    this.code = res.code || '';
    this.codeSent.set(true);
    this.infoMessage.set(`Demo reset code (${res.code}) generated for ${this.email}. Pre-filled below for testing.`);
  }

  confirmReset() {
    this.errorMessage.set(null);
    const res = this.demoAuth.completePasswordReset(this.email, this.code, this.newPassword);
    if (!res.success) {
      this.errorMessage.set(res.error || 'Could not update password.');
      return;
    }
    this.router.navigateByUrl('/login');
  }
}
