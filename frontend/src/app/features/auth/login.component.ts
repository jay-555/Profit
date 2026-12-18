import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { AuthService } from '../../core/auth/auth.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { deskLandingPath } from '../../core/auth/desk-access';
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
            <p class="auth-sub">{{staff ? 'Use your employee ID and six-digit PIN.' : 'Sign in with your work email and password.'}}</p>
          </div>

          <div class="auth-tabs" role="group" aria-label="Sign-in method">
            <button class="auth-tab" type="button" [disabled]="submitting()" [attr.aria-pressed]="!staff" [class.is-active]="!staff" (click)="switchMode(false)">Email</button>
            <button class="auth-tab" type="button" [disabled]="submitting()" [attr.aria-pressed]="staff" [class.is-active]="staff" (click)="switchMode(true)">Staff PIN</button>
          </div>
          @if (errorMessage()) {
            <div class="auth-alert is-error" role="alert">{{ errorMessage() }}</div>
          }

          <form (ngSubmit)="onSubmit()" #loginForm="ngForm" style="display: flex; flex-direction: column; gap: 12px;">
            @if(staff){
              <label class="auth-field">Employee ID
                <input class="auth-input" name="employee" required autocomplete="username" [(ngModel)]="employeeId" placeholder="EMP…" />
              </label>
              <label class="auth-field">{{first ? 'Temporary PIN' : 'PIN'}}
                <input class="auth-input" name="pin" type="password" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required autocomplete="current-password" [(ngModel)]="pin"/>
              </label>
              <label><input type="checkbox" name="first" [(ngModel)]="first"/> First sign-in or PIN reset</label>
              @if(first){
                <label class="auth-field">One-time setup code
                  <input class="auth-input" name="code" required autocomplete="off" [(ngModel)]="code"/>
                </label>
                <label class="auth-field">Choose your own six-digit PIN
                  <input class="auth-input" name="newPin" type="password" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required autocomplete="new-password" [(ngModel)]="newPin"/>
                </label>
                <p class="auth-sub">Use a different PIN from the temporary one. Only pair a trusted browser.</p>
              }
            } @else {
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

            }
            <button type="submit" class="auth-primary" [disabled]="submitting() || !loginForm.valid">
              {{ submitting() ? 'Signing in...' : 'Sign In to Workspace' }}
            </button>
          </form>

          @if(staff){<p class="auth-sub">Forgot your PIN or changed devices? Ask the owner to reset access.</p>} @else {
          <div class="auth-footer">
            <a routerLink="/forgot-password">Forgot password?</a>
            <a routerLink="/register">Create account →</a>
          </div>
          }
        </section>
      </div>
    </main>
  `
})
export class LoginComponent implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly adminService = inject(AdminRestaurantsService);
  private readonly tenantService = inject(TenantService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  staff=false;
  first=false;
  employeeId='';
  pin='';
  code='';
  newPin='';
  switchMode(staff:boolean){
    this.staff=staff;
    this.errorMessage.set(null);
    this.pin=this.code=this.newPin=this.password='';
  }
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
      const result = this.staff ? await this.authService.loginStaff(this.employeeId.trim().toUpperCase(),this.pin,
        this.first ? this.code.trim().toUpperCase() : '',this.first ? this.newPin : '') : await this.authService.login({
        email: this.email.trim(),
        password: this.password
      });

      if (!result.success) {
        this.errorMessage.set(result.error ?? 'Login failed.');
        return;
      }

      this.pin=this.code=this.newPin='';
      const isPlatformAdmin = !this.staff && await this.adminService.checkAccess();
      if (isPlatformAdmin) {
        await this.router.navigateByUrl('/super-admin');
        return;
      }

      const tenants = await this.tenantService.loadUserTenants();
      const active = this.tenantService.activeTenant();
      if (tenants.length === 1 || active) {
        const membership = active ?? tenants[0];
        await this.router.navigateByUrl(deskLandingPath(membership?.role, membership?.permissions));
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
