import { Component, ElementRef, OnInit, effect, inject, output, signal, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { deskLandingPath } from '../../core/auth/desk-access';
import { TillPerson, TillScreen, TillService, takeResumeUrl } from '../../core/auth/till.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { TenantService } from '../../core/tenant/tenant.service';

/** The sign-in screen of a shared till: tap your name, enter your PIN. */
@Component({
  selector: 'app-till-sign-in',
  standalone: true,
  imports: [FormsModule],
  styles: [`
    .names {display:grid;grid-template-columns:repeat(auto-fill,minmax(8rem,1fr));gap:.75rem;margin:1rem 0}
    .names button {min-height:64px;font-size:1.05rem;font-weight:600;overflow-wrap:anywhere}
    .pin {font-size:1.6rem;letter-spacing:.4em;text-align:center}
  `],
  template: `
    <main class="auth-page auth-account">
      <div class="auth-container">
        <section class="auth-card">
          @if (screen(); as till) {
            <div>
              <h1 class="auth-title">{{ person() ? person()!.name : till.outletName }}</h1>
              <p class="auth-sub">{{ person() ? (person()!.hasPin ? 'Enter your PIN.' : 'Enter your setup code and choose a PIN.') : 'Tap your name. ' + till.restaurantName + ' · ' + till.name }}</p>
            </div>
          } @else {
            <h1 class="auth-title">Till</h1>
          }
          @if (error()) { <div class="auth-alert is-error" role="alert">{{ error() }}</div> }

          @if (person(); as chosen) {
            <form class="auth-form" #form="ngForm" (ngSubmit)="form.valid && signIn()">
              @if (chosen.firstSignIn) {
                <label class="auth-field">Setup code<input class="auth-input" name="setupCode" required autocomplete="off" [(ngModel)]="setupCode"/></label>
              }
              @if (chosen.hasPin) {
              <label class="auth-field">{{ chosen.firstSignIn ? 'Temporary PIN' : 'PIN' }}
                <input #pinInput class="auth-input pin" name="pin" type="password" inputmode="numeric" [attr.maxlength]="chosen.pinDigits" [pattern]="'[0-9]{'+chosen.pinDigits+'}'" required autocomplete="off"
                  [ngModel]="pin" (ngModelChange)="typed($event)" [disabled]="busy()"/>
              </label>
              }
              @if (chosen.newPinDigits; as digits) {
                <label class="auth-field">Choose your own {{ digits }}-digit PIN
                  <input class="auth-input pin" name="newPin" type="password" inputmode="numeric" [attr.maxlength]="digits" [pattern]="'[0-9]{'+digits+'}'" required autocomplete="off" [(ngModel)]="newPin"/>
                </label>
                <button type="submit" class="auth-primary" [disabled]="busy() || !form.valid">{{ busy() ? 'Signing in...' : 'Sign in' }}</button>
              }
              <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="choose(null)">Back to names</button>
            </form>
          } @else if (screen(); as till) {
            <div class="names">
              @for (member of till.staff; track member.memberId) {
                <button type="button" class="btn btn-secondary" (click)="choose(member)">{{ member.name }}</button>
              } @empty { <p class="auth-sub">No staff with a PIN work at this outlet yet.</p> }
            </div>
          } @else if (!error()) {
            <p class="auth-sub" role="status">Loading names…</p>
          }

          <div class="auth-footer">
            @if (!person()) { <button type="button" class="btn btn-secondary" (click)="load()">Refresh</button> }
            <button type="button" class="btn btn-secondary" (click)="otherWay.emit()">Sign in another way</button>
          </div>
        </section>
      </div>
    </main>
  `
})
export class TillSignInComponent implements OnInit {
  /** The person wants the ordinary sign-in page, for example an owner signing in by email. */
  readonly otherWay = output<void>();
  private readonly tills = inject(TillService);
  private readonly auth = inject(AuthService);
  private readonly tenants = inject(TenantService);
  private readonly router = inject(Router);
  private readonly pinInput = viewChild<ElementRef<HTMLInputElement>>('pinInput');
  readonly screen = signal<TillScreen | null>(null);
  readonly person = signal<TillPerson | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  pin = '';
  newPin = '';
  setupCode = '';

  constructor() {
    effect(() => this.pinInput()?.nativeElement.focus());
  }

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.error.set('');
    try {
      this.screen.set(await this.tills.screen());
    } catch (error) {
      this.refused(error);
    }
  }

  choose(person: TillPerson | null): void {
    this.pin = this.newPin = this.setupCode = '';
    this.error.set('');
    this.person.set(person);
  }

  /** An ordinary sign-in needs no button: the last digit is enough. */
  typed(value: string): void {
    this.pin = value;
    const person = this.person();
    if (person && !person.newPinDigits && /^[0-9]+$/.test(value) && value.length === person.pinDigits) void this.signIn();
  }

  async signIn(): Promise<void> {
    const person = this.person();
    if (this.busy() || !person) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const session = await this.tills.signIn({
        memberId: person.memberId, pin: person.hasPin ? this.pin : null,
        setupCode: person.firstSignIn ? this.setupCode.trim().toUpperCase() : null,
        newPin: person.newPinDigits ? this.newPin : null
      });
      this.pin = this.newPin = this.setupCode = '';
      this.auth.signInAtTill(session, this.screen()!.outletId);
      const memberships = await this.tenants.loadUserTenants();
      const active = this.tenants.activeTenant() ?? memberships[0];
      const landing = deskLandingPath(active?.role, active?.permissions);
      // Back to the order that was open when the till locked, unless this person may not see it.
      const resume = takeResumeUrl();
      await this.router.navigateByUrl(resume ?? landing);
      if (resume && this.router.url?.startsWith('/unauthorized')) await this.router.navigateByUrl(landing);
    } catch (error) {
      this.pin = '';
      this.refused(error);
    } finally {
      this.busy.set(false);
    }
  }

  private refused(error: unknown): void {
    const status = error instanceof HttpErrorResponse ? error.status : 0;
    // Removed: forget the till. Switched off: keep it, so switching tills back on restores this screen.
    if (status === 410) this.tills.forget();
    if (status === 410 || status === 404) this.otherWay.emit();
    this.error.set(extractApiErrorMessage(error));
  }
}
