import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { RoleService } from '../../services/role.service';
import { DemoAuthService } from '../../services/demo-auth.service';
import { StaffUser } from '../../models/hospitality.model';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, RouterLinkActive],
  styles: [`
    .roles { display: flex; flex-direction: column; gap: 8px; }
    .roles button, .pad button { font: inherit; cursor: pointer; color: var(--ink-primary); }
    .roles button {
      min-height: 44px; text-align: left; padding: 10px 12px;
      border: 1px solid var(--border-hairline); border-radius: 8px; background: var(--bg-elevated);
      display: flex; justify-content: space-between; gap: 12px; align-items: center;
    }
    .roles button.is-current { border-color: var(--accent-primary); background: var(--accent-tint); }
    .roles button span { display: block; }
    .muted { color: var(--ink-muted); font-size: 12.5px; }
    .dots { display: flex; gap: 10px; justify-content: center; margin-top: 4px; }
    .dots i {
      width: 12px; height: 12px; border-radius: 999px; border: 1px solid var(--ink-primary); display: block;
    }
    .dots i.is-filled { background: var(--ink-primary); }
    .pad { display: grid; grid-template-columns: repeat(3, 64px); gap: 8px; justify-content: center; }
    .pad button {
      min-height: 44px; border-radius: 8px; border: 1px solid var(--border-hairline); background: var(--bg-elevated); font-weight: 600;
    }
    .quick-accounts { display: flex; flex-wrap: wrap; gap: 6px; }
    .quick-accounts button {
      min-height: 32px; padding: 4px 10px; border-radius: 999px; border: 1px solid var(--border-hairline);
      background: var(--bg-elevated); color: var(--ink-primary); font: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer;
    }
  `],
  template: `
    <main class="auth-page">
      <div class="auth-container">
        <div class="auth-brand">
          <a routerLink="/dashboard" class="auth-brand-link">
            <span class="desk-monogram" aria-hidden="true">H</span>
            <span>
              <strong style="display: block; font-size: 14px;">HospitalityOS</strong>
              <span class="muted">Demo Workspace · Jaipur Desk</span>
            </span>
          </a>
          <a [routerLink]="roleService.isPlatformAdmin() ? '/super-admin/tenants' : '/dashboard'" class="muted" style="text-decoration: none; font-weight: 600;">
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
            <p class="book-kicker">Demo Access</p>
            <h1 class="auth-title">Sign in</h1>
            <p class="auth-sub">Sign in with email & password or unlock a POS terminal with a staff PIN.</p>
          </div>

          <div class="auth-mode-switch" role="tablist" aria-label="Sign in mode">
            <button type="button" role="tab" class="auth-mode-btn" [class.is-active]="mode() === 'account'" [attr.aria-selected]="mode() === 'account'" (click)="mode.set('account')">
              Email & Password
            </button>
            <button type="button" role="tab" class="auth-mode-btn" [class.is-active]="mode() === 'pin'" [attr.aria-selected]="mode() === 'pin'" (click)="mode.set('pin')">
              Terminal PIN Pad
            </button>
          </div>

          @if (errorMessage()) {
            <div class="auth-alert is-error" role="alert">{{ errorMessage() }}</div>
          }

          @if (mode() === 'account') {
            <form (ngSubmit)="submitEmailLogin()" #emailForm="ngForm" style="display: flex; flex-direction: column; gap: 12px;">
              <label class="auth-field">
                Work Email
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

              <label class="auth-field">
                Password
                <input
                  class="auth-input"
                  name="password"
                  type="password"
                  required
                  [(ngModel)]="password"
                  placeholder="••••••••"
                />
              </label>

              <button type="submit" class="auth-primary" [disabled]="!emailForm.valid">
                Sign In to Workspace
              </button>
            </form>

            <div class="auth-demo-box">
              <strong>Platform Control Plane (Non-Operator):</strong>
              <div class="quick-accounts">
                @for (acc of platformAccounts(); track acc.id) {
                  <button type="button" (click)="fillDemoAccount(acc.email, acc.password)">
                    {{ acc.name }} (Platform SuperAdmin)
                  </button>
                }
              </div>
              <strong style="margin-top: 4px;">Restaurant Operators:</strong>
              <div class="quick-accounts">
                @for (acc of restaurantAccounts(); track acc.id) {
                  <button type="button" (click)="fillDemoAccount(acc.email, acc.password)">
                    {{ acc.name }} ({{ acc.role === 'manager' ? 'Restaurant Admin · ' + acc.restaurantName : acc.role }})
                  </button>
                }
              </div>
              <span class="muted">Default password: <code class="tabular">Password&#64;123</code></span>
            </div>
          } @else {
            <p class="muted" style="margin: 0;">POS terminal PINs are for restaurant staff only. Platform Super Admin signs in via Email &amp; Password.</p>
            <div class="roles" role="listbox" aria-label="Staff role">
              @for (person of roleService.allStaff(); track person.id) {
                <button type="button" role="option" [class.is-current]="chosen()?.id === person.id" [attr.aria-selected]="chosen()?.id === person.id" (click)="chosen.set(person)">
                  <span>
                    <strong>{{ person.name }}</strong>
                    <span class="muted">{{ person.title }}</span>
                  </span>
                  <span class="muted tabular">{{ person.role }} · {{ person.pin }}</span>
                </button>
              }
            </div>

            <div class="dots" aria-hidden="true">
              @for (mark of [0, 1, 2, 3]; track mark) {
                <i [class.is-filled]="pin().length > mark"></i>
              }
            </div>
            <p class="muted" style="text-align: center; margin: 0;">PIN {{ pin() ? 'entered' : 'optional if a role is selected' }}</p>

            <div class="pad" aria-label="PIN">
              @for (digit of ['1', '2', '3', '4', '5', '6', '7', '8', '9']; track digit) {
                <button type="button" (click)="press(digit)">{{ digit }}</button>
              }
              <button type="button" (click)="pin.set('')">Clear</button>
              <button type="button" (click)="press('0')">0</button>
              <button type="button" (click)="backspace()">Del</button>
            </div>

            <button type="button" class="auth-primary" (click)="openDesk()">Open the desk</button>
          }

          <div class="auth-footer">
            <a routerLink="/forgot-password">Forgot password?</a>
            <a routerLink="/register">Create restaurant account →</a>
          </div>
        </section>
      </div>
    </main>
  `,
})
export class LoginComponent {
  readonly roleService = inject(RoleService);
  readonly demoAuth = inject(DemoAuthService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  mode = signal<'account' | 'pin'>('account');
  chosen = signal<StaffUser | null>(null);
  pin = signal('');
  email = 'lucky.jain@amberhospitality.in';
  password = 'Password@123';
  errorMessage = signal<string | null>(null);

  platformAccounts() {
    return this.demoAuth.accounts().filter((a) => a.role === 'superadmin');
  }

  restaurantAccounts() {
    return this.demoAuth.accounts().filter((a) => a.role !== 'superadmin');
  }

  fillDemoAccount(email: string, password: string) {
    this.email = email;
    this.password = password;
    this.errorMessage.set(null);
  }

  submitEmailLogin() {
    this.errorMessage.set(null);
    const res = this.demoAuth.loginWithEmail(this.email, this.password);
    if (!res.success) {
      this.errorMessage.set(res.error || 'Sign in failed.');
      return;
    }
    const next = res.redirectTo || this.roleService.currentUser().allowedRoutes[0] || '/dashboard';
    this.router.navigateByUrl(next);
  }

  press(digit: string) {
    if (this.pin().length < 4) this.pin.update((value) => value + digit);
  }

  backspace() {
    this.pin.update((value) => value.slice(0, -1));
  }

  openDesk() {
    const entered = this.pin();
    const picked = this.chosen();
    let person: StaffUser | undefined;
    if (entered.length === 4) {
      person = this.roleService.allStaff().find((staff) => staff.pin === entered);
      if (!person) {
        this.toast.error('Invalid PIN', 'That PIN is not on the staff book.');
        this.pin.set('');
        return;
      }
      if (picked && picked.id !== person.id) {
        this.toast.error('Invalid PIN', 'That PIN does not match the selected role.');
        this.pin.set('');
        return;
      }
    } else if (picked) {
      person = picked;
    } else {
      this.toast.error('Sign in', 'Choose a role or enter a PIN.');
      return;
    }
    if (person.active === false) {
      this.toast.error('Account Disabled', 'This terminal profile has been deactivated.');
      this.pin.set('');
      return;
    }
    this.roleService.switchUser(person);
    const next = person.allowedRoutes[0] || '/dashboard';
    this.router.navigateByUrl(next);
  }
}
