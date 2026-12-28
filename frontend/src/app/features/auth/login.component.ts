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
import { SharedDeviceService } from '../../core/auth/shared-device.service';
import { NewPinComponent } from '../../shared/ui/new-pin.component';
import { PinPadComponent } from '../../shared/ui/pin-pad.component';
import { forgetPinDigits, lastEmployeeId, lastPinDigits } from '../../core/auth/last-sign-in';
import { TenantService } from '../../core/tenant/tenant.service';
import { TillService } from '../../core/auth/till.service';
import { SetupDetails, readSetupLink } from '../../core/auth/setup-link';
import { newPinDigits, pinNeeded } from '../../core/auth/new-pin';
import { TillSignInComponent } from './till-sign-in.component';
import { InstallCardComponent } from '../../shared/ui/install-card.component';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule, RouterLink, PinPadComponent, NewPinComponent, TillSignInComponent, SecondStepComponent, InstallCardComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [`.shared{display:flex;align-items:center;gap:8px;min-height:44px}`],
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
            <p class="auth-sub">{{scanned() ? 'Setting up this device for ' + scanned()!.signInName + '.' : staff ? (first ? 'Set up this device for the first time.' : byId ? 'Use your employee ID and PIN.' : 'Use your mobile number and PIN.') : 'Sign in with your work email and password.'}}</p>
          </div>

          <div class="auth-tabs" role="group" aria-label="Sign-in method">
            <button class="auth-tab" type="button" [disabled]="submitting()" [attr.aria-pressed]="!staff" [class.is-active]="!staff" (click)="switchMode(false)">Email</button>
            <button class="auth-tab" type="button" [disabled]="submitting()" [attr.aria-pressed]="staff" [class.is-active]="staff" (click)="switchMode(true)">Staff PIN</button>
          </div>
          @if (errorMessage()) {
            <div class="auth-alert is-error" role="alert">{{ errorMessage() }}</div>
          }

          <form (ngSubmit)="submit()" class="auth-form">
            @if(staff){
              @if(newPinDigits(); as digits){
                <app-new-pin [digits]="digits" [disabled]="submitting()" (chosen)="newPin=$event;onSubmit()"/>
              } @else {
                @if(!scanned() && !(first && asking())){
                  @if(byId){
                  <label class="auth-field">Employee ID
                    <input class="auth-input" name="employee" autocomplete="off" autocapitalize="characters" spellcheck="false" [(ngModel)]="employeeId" placeholder="Such as W04" />
                  </label>
                  } @else {
                  <label class="auth-field">Mobile number
                    <input class="auth-input" name="mobile" type="tel" inputmode="tel" maxlength="20" autocomplete="off" [(ngModel)]="employeeId" placeholder="98765 43210" />
                  </label>
                  }
                }
                @if(first && !asking()){
                  <label class="auth-field">Setup code
                    <input class="auth-input" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" [(ngModel)]="code"/>
                  </label>
                  <p class="auth-sub">Ask your manager or owner for the code, or scan their QR code with your camera.</p>
                } @else {
                  <app-pin-pad [label]="asking() === 'temporary' ? 'Temporary PIN you were given' : 'PIN'" [digits]="knownDigits() ?? 6" [exact]="knownDigits() !== null"
                    [disabled]="submitting()" [value]="pin" (valueChange)="pin=$event" (complete)="submit()"/>
                }
                @if(!scanned()){
                  <label class="shared"><input type="checkbox" name="shared" [(ngModel)]="shared"/> Other people use this device too</label>
                  @if(shared){<p class="auth-sub">It won't remember you, and it signs you out after 5 minutes without use.</p>}
                }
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
            @if(!staff || !newPinDigits()){
            <button type="submit" class="auth-primary" [disabled]="submitting()">
              {{ submitting() ? 'Signing in...' : staff ? (first && !asking() ? 'Continue' : 'Sign in') : 'Sign In to Workspace' }}
            </button>
            }
          </form>
          @if(!staff && passkeyAvailable()){
            <button type="button" class="btn btn-secondary" [disabled]="submitting()" (click)="signInWithPasskey()">Sign in with fingerprint or face</button>
          }

          @if(scanned()){
            <button type="button" class="btn btn-secondary" [disabled]="submitting()" (click)="typeInstead()">Type the details instead</button>
          } @else if(staff){
            @if(first && (asking() || newPinDigits())){
              <button type="button" class="btn btn-secondary" [disabled]="submitting()" (click)="setUp(true)">Start again</button>
            } @else {
              <button type="button" class="btn btn-secondary" [disabled]="submitting()" (click)="setUp(!first)">{{first ? 'I already use this device' : 'First time here, new phone or PIN reset?'}}</button>
              <button type="button" class="btn btn-secondary" [disabled]="submitting()" (click)="useId(!byId)">{{byId ? 'Use mobile number' : 'Use employee ID instead'}}</button>
            }
            <p class="auth-sub">Forgot your PIN? Ask your manager or owner to reset it.</p>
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
  staff=!!this.employeeId || inject(SharedDeviceService).shared()===true;
  /** Most people know their mobile number, so that is asked first. Someone who last used an ID on this device sees that. */
  byId=/[A-Z]/i.test(this.employeeId);
  useId(byId:boolean){
    const first=this.first;
    this.switchMode(true);
    this.byId=byId;
    this.employeeId='';
    this.first=first;
  }
  /** Setting this device up with a setup code, or back to the usual sign-in. */
  setUp(first:boolean){
    this.switchMode(true);
    this.first=first;
  }
  typeInstead(){
    this.scanned.set(null);
    this.asking.set(null);
    this.newPinDigits.set(null);
  }
  /** Which PIN is being asked for while setting up a device. The server says, once it has seen the setup code. */
  readonly asking=signal<'temporary'|'usual'|null>(null);
  private readonly sharedDevice=inject(SharedDeviceService);
  shared=this.sharedDevice.suggestion();
  /** Whoever used this device last signs in with their last digit; for anyone else the length isn't known. */
  knownDigits(){return !this.first && this.employeeId && this.employeeId===lastEmployeeId() ? lastPinDigits() : null;}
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
      this.asking.set(setup.newDevice ? 'usual' : 'temporary');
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
    this.first=false;
    this.asking.set(null);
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

  /** What still has to be filled in, or null. */
  private missing(): string | null {
    if (!this.staff) return !this.email.trim() ? 'Enter your work email.' : !/^\S+@\S+$/.test(this.email.trim()) ? 'Check your email address.'
      : !this.password ? 'Enter your password.' : null;
    const name = this.employeeId.trim();
    if (!name) return this.byId ? 'Enter your employee ID, such as W04.' : 'Enter your mobile number.';
    if (!this.byId && !/^[+]?[0-9 ()-]{8,19}$/.test(name)) return 'Check your mobile number. It needs 10 digits.';
    if (this.byId && !/^[A-Z0-9]{2,13}$/i.test(name)) return 'Check your employee ID. It has only letters and numbers, such as W04.';
    if (this.first && !this.code.trim()) return 'Enter the setup code you were given.';
    if ((!this.first || this.asking()) && !/^([0-9]{4}|[0-9]{6})$/.test(this.pin)) return 'Enter all the digits of your PIN.';
    return null;
  }

  submit(): void {
    const missing = this.missing();
    if (missing) this.errorMessage.set(missing);
    else void this.onSubmit();
  }

  async onSubmit(): Promise<void> {
    if (this.submitting()) return;

    this.errorMessage.set(null);
    this.submitting.set(true);
    if (this.staff) this.sharedDevice.set(this.shared);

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
      const needed = this.staff ? pinNeeded(error) : null;
      if (needed && this.first) this.asking.set(needed);
      if (this.staff && digits === null) {
        this.pin = '';
        // Their PIN may have a new length, so stop signing in on the old last digit.
        forgetPinDigits();
      }
      // Being asked for a PIN or to choose one is the next step, not a mistake.
      this.errorMessage.set(asking || needed ? null : extractApiErrorMessage(error));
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
