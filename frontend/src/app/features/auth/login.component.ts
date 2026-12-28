import { PasskeyService } from '../../core/auth/passkey.service';
import { SecondStepService } from '../../core/auth/second-step.service';
import { SecondStepComponent } from './second-step.component';
import { Location } from '@angular/common';
import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { AuthService } from '../../core/auth/auth.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { deskLandingPath } from '../../core/auth/desk-access';
import { lastEmployeeId } from '../../core/auth/last-sign-in';
import { TenantService } from '../../core/tenant/tenant.service';
import { TillService } from '../../core/auth/till.service';
import { SetupDetails, readSetupLink } from '../../core/auth/setup-link';
import { newPinDigits } from '../../core/auth/new-pin';
import { TillSignInComponent } from './till-sign-in.component';
import { InstallCardComponent } from '../../shared/ui/install-card.component';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule, RouterLink, TillSignInComponent, SecondStepComponent, InstallCardComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @if (tills.till() && !otherWay()) {
      <app-till-sign-in (otherWay)="otherWay.set(true)" />
    } @else {
    <main class="auth-page auth-account">
      <div class="auth-container">
        <div class="auth-brand">
          <span class="auth-brand-link">
            <span class="desk-monogram" aria-hidden="true">H</span>
            <strong>HospitalityOS</strong>
          </span>
        </div>

        <!-- An iPhone's home screen icon would not know the scanned code. -->
        @if (!scanned()) { <app-install-card /> }

        <section class="auth-card">
          <div>
            <h1 class="auth-title">Sign in</h1>
            <p class="auth-sub">{{scanned() ? 'Setting up this device for ' + scanned()!.signInName + '.' : staff ? (byId ? 'Use your employee ID and PIN.' : 'Use your mobile number and PIN.') : 'Sign in with your work email and password.'}}</p>
          </div>

          <div class="auth-tabs" role="group" aria-label="Sign-in method">
            <button class="auth-tab" type="button" [disabled]="submitting()" [attr.aria-pressed]="!staff" [class.is-active]="!staff" (click)="switchMode(false)">Email</button>
            <button class="auth-tab" type="button" [disabled]="submitting()" [attr.aria-pressed]="staff" [class.is-active]="staff" (click)="switchMode(true)">Staff PIN</button>
          </div>
          @if (errorMessage()) {
            <div class="auth-alert is-error" role="alert">{{ errorMessage() }}</div>
          }

          <form (ngSubmit)="loginForm.valid && onSubmit()" #loginForm="ngForm" class="auth-form">
            @if(staff){
              @if(!scanned() && byId){
              <label class="auth-field">Employee ID
                <input class="auth-input" name="employee" required autocomplete="username" autocapitalize="characters" spellcheck="false" [(ngModel)]="employeeId" placeholder="Such as W04" />
              </label>
              } @else if(!scanned()){
              <label class="auth-field">Mobile number
                <input class="auth-input" name="mobile" type="tel" inputmode="tel" required maxlength="20" [pattern]="mobilePattern" autocomplete="username" [(ngModel)]="employeeId" placeholder="98765 43210" />
              </label>
              }
              @if(!scanned()?.choose){
              <label class="auth-field">{{scanned() ? (scanned()!.newDevice ? 'Your PIN' : 'Temporary PIN you were given') : first ? 'PIN, if you were given one or already have one' : 'PIN'}}
                <input class="auth-input" name="pin" type="password" inputmode="numeric" maxlength="6" pattern="[0-9]{4}|[0-9]{6}" [required]="!first || !!scanned()" autocomplete="current-password" [(ngModel)]="pin"/>
              </label>
              }
              @if(!scanned()){<label><input type="checkbox" name="first" [(ngModel)]="first"/> First sign-in, new device or PIN reset</label>}
              @if(first && !scanned()){
                <label class="auth-field">One-time setup code
                  <input class="auth-input" name="code" required autocomplete="off" [(ngModel)]="code"/>
                </label>
                <p class="auth-sub">First time here, or was your PIN reset? You choose your own PIN next; leave the PIN empty unless you were given a temporary one. Adding a device? Enter your usual PIN. Only do this on a device you trust.</p>
              }
              @if(newPinDigits(); as digits){
                <label class="auth-field">Choose your own {{digits}}-digit PIN
                  <input class="auth-input" name="newPin" type="password" inputmode="numeric" [attr.maxlength]="digits" [pattern]="'[0-9]{'+digits+'}'" required autocomplete="new-password" [(ngModel)]="newPin"/>
                </label>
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
                autocomplete="username" autocapitalize="none" spellcheck="false" />
            </label>

            <div class="auth-field">
              <label for="sign-in-password">Password</label>
              <div class="auth-password">
              <input
                class="auth-input"
                id="sign-in-password"
                name="password"
                [type]="passwordVisible() ? 'text' : 'password'"
                required
                [(ngModel)]="password"
                autocomplete="current-password" />
              <button type="button" class="auth-visibility" (click)="passwordVisible.set(!passwordVisible())"
                aria-controls="sign-in-password" [attr.aria-label]="passwordVisible() ? 'Hide password' : 'Show password'">
                {{ passwordVisible() ? 'Hide' : 'Show' }}
              </button>
              </div>
            </div>

            }
            <button type="submit" class="auth-primary" [disabled]="submitting() || !loginForm.valid">
              {{ submitting() ? 'Signing in...' : 'Sign In to Workspace' }}
            </button>
          </form>
          @if(!staff && passkeyAvailable()){
            <button type="button" class="btn btn-secondary" [disabled]="submitting()" (click)="signInWithPasskey()">Sign in with fingerprint or face</button>
          }

          @if(scanned()){
            <button type="button" class="btn btn-secondary" [disabled]="submitting()" (click)="scanned.set(null)">Type the details instead</button>
          } @else if(staff){
            <button type="button" class="btn btn-secondary" [disabled]="submitting()" (click)="useId(!byId)">{{byId ? 'Use mobile number' : 'Use employee ID instead'}}</button>
            <p class="auth-sub">Forgot your PIN or changed devices? Ask the owner to reset access.</p>
          } @else {
          <div class="auth-footer">
            <a routerLink="/forgot-password">Forgot password?</a>
            <span>New here? Ask your owner to add you.</span>
          </div>
          }
          @if (tills.till()) { <button type="button" (click)="otherWay.set(false)">Back to till names</button> }
          @if (codeNeeded()) { <app-second-step (closed)="codeClosed()" /> }
        </section>
      </div>
    </main>
    }
  `
})
export class LoginComponent implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly adminService = inject(AdminRestaurantsService);
  private readonly tenantService = inject(TenantService);
  private readonly secondStep = inject(SecondStepService);
  private readonly passkeys = inject(PasskeyService);
  readonly passkeyAvailable = signal(false);
  private usedPassword = false;
  readonly codeNeeded = signal(false);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly tills = inject(TillService);
  readonly otherWay = signal(false);
  employeeId=lastEmployeeId();
  staff=!!this.employeeId;
  /** Most people know their mobile number, so that is asked first. Someone who last used an ID on this device sees that. */
  byId=/[A-Z]/i.test(this.employeeId);
  readonly mobilePattern='[+]?[0-9 ()\\-]{8,19}';
  useId(byId:boolean){
    this.byId=byId;
    this.employeeId='';
    this.switchMode(true);
  }
  first=false;
  /** Set when the page was opened from a setup QR code or link: only the PIN is left to enter. */
  readonly scanned=signal<SetupDetails|null>(null);
  private readonly location=inject(Location);
  constructor(){
    this.route.fragment.pipe(takeUntilDestroyed()).subscribe(fragment=>{
      const setup=readSetupLink(fragment);
      if(!setup)return;
      this.switchMode(true);
      this.otherWay.set(true);
      this.employeeId=setup.signInName;
      this.byId=/[A-Z]/i.test(setup.signInName);
      this.code=setup.setupCode;
      this.first=true;
      this.scanned.set(setup);
      this.newPinDigits.set(setup.choose);
    });
  }
  pin='';
  code='';
  newPin='';
  /** Set once the server says this person has to choose a PIN, and how long it must be. */
  readonly newPinDigits=signal<number|null>(null);
  switchMode(staff:boolean){
    this.staff=staff;
    this.scanned.set(null);
    this.errorMessage.set(null);
    this.newPinDigits.set(null);
    this.pin=this.code=this.newPin=this.password='';
  }
  email = '';
  password = '';

  readonly submitting = signal(false);
  readonly passwordVisible = signal(false);
  readonly errorMessage = signal<string | null>(null);

  ngOnInit(): void {
    this.passkeys.offering.set(null);
    void this.passkeys.available().then(available => this.passkeyAvailable.set(available));
    if (this.route.snapshot.queryParamMap.get('reason') === 'expired') {
      this.errorMessage.set('Your session has expired. Please sign in again.');
    }
  }

  async onSubmit(): Promise<void> {
    if (this.submitting()) return;

    this.errorMessage.set(null);
    this.submitting.set(true);

    try {
      const result = this.staff ? await this.authService.loginStaff(this.employeeId.trim().toUpperCase(),this.pin,
        this.first ? this.code.trim().toUpperCase() : '',this.newPinDigits() ? this.newPin : '') : await this.authService.login({
        email: this.email.trim(),
        password: this.password
      });

      if (!result.success) {
        this.errorMessage.set(result.error ?? 'Login failed.');
        return;
      }

      this.pin=this.code=this.newPin='';
      this.newPinDigits.set(null);
      // The code is used up, so going back shouldn't offer it again.
      if (this.scanned()) this.location.replaceState('/login');
      this.usedPassword = !this.staff;
      // An account with an authenticator app finishes signing in with its code.
      if (!this.staff && await this.secondStep.needsCode()) {
        this.codeNeeded.set(true);
        return;
      }
      await this.enter();
    } catch (error) {
      const digits = this.staff ? newPinDigits(error) ?? this.scanned()?.choose ?? null : null;
      const asking = digits !== null && !this.newPin;
      if (digits !== this.newPinDigits()) this.newPin = '';
      this.newPinDigits.set(digits);
      // Being asked to choose a PIN is the next step, not a mistake.
      this.errorMessage.set(asking ? null : extractApiErrorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }

  async signInWithPasskey(): Promise<void> {
    if (this.submitting()) return;
    this.errorMessage.set(null);
    this.submitting.set(true);
    try {
      const result = await this.authService.loginWithPasskey();
      if (!result.success) {
        this.errorMessage.set(result.error || null);
        return;
      }
      this.usedPassword = false;
      this.password = '';
      if (await this.secondStep.needsCode()) {
        this.codeNeeded.set(true);
        return;
      }
      await this.enter();
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }

  /** The code dialog closed: carry on if the code was accepted, otherwise don't stay half signed in. */
  async codeClosed(): Promise<void> {
    this.codeNeeded.set(false);
    this.submitting.set(true);
    try {
      if (await this.secondStep.needsCode()) await this.authService.logout();
      else await this.enter();
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }

  private async enter(): Promise<void> {
    if (this.usedPassword) void this.passkeys.offer();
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
  }
}
