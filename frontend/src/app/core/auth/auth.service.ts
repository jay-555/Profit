import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { isAuthRetryableFetchError } from '@supabase/auth-js';
import type { Session, User } from '@supabase/auth-js';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { supabaseAuth } from '../config/supabase.client';
import { ApiMeResponse, AuthActionResult, AuthCredentials } from '../models/auth.models';
import { TenantService } from '../tenant/tenant.service';
import { forgetEmployeeId, rememberEmployeeId } from './last-sign-in';
import { SharedDeviceService } from './shared-device.service';
import { pairedDevices, rememberDevice } from './paired-devices';
import { passkeyProblem } from './passkey.service';
import { TILL_ACTIVE_KEY } from './till.service';

/** Renew slightly early so a token cannot expire on its way to the server. */
const EXPIRY_MARGIN_SECONDS = 30;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly tenantService = inject(TenantService);
  private readonly sharedDevice = inject(SharedDeviceService);

  private readonly _session = signal<Session | null>(null);
  private readonly _user = signal<User | null>(null);
  private readonly _isInitialized = signal<boolean>(false);

  private readonly staffToken = signal<string|null>(null);
  private readonly staffKey = 'profit.staff.session';
  private initPromise: Promise<void> | null = null;

  readonly session = this._session.asReadonly();
  readonly user = this._user.asReadonly();
  readonly isInitialized = this._isInitialized.asReadonly();
  readonly isAuthenticated = computed(() => !!this.staffToken() || this._session() !== null);
  /** Signed in with an employee ID and PIN rather than an email. */
  readonly isStaffSession = computed(() => !!this.staffToken());
  private readonly _tillOutletId = signal<string | null>(null);
  /** The outlet of the till this person signed in on, or null on their own device. */
  readonly tillOutletId = this._tillOutletId.asReadonly();

  initialize(): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      const { data } = await supabaseAuth.getSession();
      try {
        // A tab opened before this release still holds its sign-in for that tab only.
        const raw=localStorage.getItem(this.staffKey) ?? sessionStorage.getItem(this.staffKey);
        if(raw) this.applyStaff(JSON.parse(raw));
        else this.applySession(data.session);
      } catch { this.applySession(data.session); }

      window.addEventListener('storage', event => { if (event.key === this.staffKey) this.followOtherTab(event.newValue); });

      supabaseAuth.onAuthStateChange((_event, session) => {
        if (this.staffToken()) return;
        this.applySession(session);
        if (!session) {
          this.tenantService.clear();
        }
      });

      this._isInitialized.set(true);
    })();

    return this.initPromise;
  }

  async register(credentials: AuthCredentials): Promise<AuthActionResult> {
    const { data, error } = await supabaseAuth.signUp({
      email: credentials.email,
      password: credentials.password
    });

    if (error) {
      return { success: false, error: error.message };
    }

    this.applySession(data.session);

    return {
      success: true,
      requiresEmailConfirmation: data.session === null
    };
  }

  async login(credentials: AuthCredentials): Promise<AuthActionResult> {
    const { data, error } = await supabaseAuth.signInWithPassword({
      email: credentials.email,
      password: credentials.password
    });

    if (error) {
      if (error.code === 'invalid_credentials') {
        // For the activity log: only this page learns that the password was wrong. Telling it must not hold up the answer.
        void firstValueFrom(this.http.post(`${environment.apiBaseUrl}/sign-ins/failed`, { email: credentials.email })).catch(() => undefined);
      }
      const messages: Record<string, string> = {
        invalid_credentials: 'Email or password is incorrect. Check both, or reset your password.',
        email_not_confirmed: 'Open your confirmation or invitation email before signing in.',
        over_request_rate_limit: 'Too many sign-in attempts. Wait a minute and try again.'
      };
      return { success: false, error: messages[error.code ?? ''] ??
        (error.status === 0 ? 'Cannot reach sign-in. Check your connection and try again.' : error.message) };
    }

    return this.signedInByEmail(data.session);
  }

  /** Fingerprint, face or screen lock instead of typing email and password. */
  async loginWithPasskey(): Promise<AuthActionResult> {
    const { data, error } = await supabaseAuth.signInWithPasskey();
    if (error) return { success: false, error: passkeyProblem(error) };
    return this.signedInByEmail(data.session);
  }

  private signedInByEmail(session: Session | null): AuthActionResult {
    this.startTillClock();
    this.clearStaff();
    this.applySession(session);
    forgetEmployeeId();
    // For the restaurant's sign-in history. Signing in must not wait for it or fail with it.
    void firstValueFrom(this.http.post(`${environment.apiBaseUrl}/sign-ins`, {})).catch(() => undefined);
    return { success: true };
  }

  /** A PIN sign-in lasts a shift and is shared by every tab, so signing out or switching user applies to all of them. */
  private followOtherTab(raw: string | null): void {
    if (!raw) {
      if (!this.staffToken()) return;
      this.clearStaff();
      this.applySession(null);
      this.tenantService.clear();
      void this.router.navigateByUrl('/login');
      return;
    }
    try {
      // Someone else signed in: start this tab again rather than mix two people's screens.
      if ((JSON.parse(raw) as {token: string}).token !== this.staffToken()) this.reloadPage();
    } catch { /* Not a session this tab understands. */ }
  }

  protected reloadPage(): void { window.location.reload(); }

  private clearStaff(): void {
    try { localStorage.removeItem(this.staffKey); sessionStorage.removeItem(this.staffKey); } catch { /* Storage is blocked. */ }
    this.staffToken.set(null);
    this._tillOutletId.set(null);
  }

  private applyStaff(staff: {token:string; userId:string; employeeId:string; tillOutletId?:string}) {
    if(!staff.token.startsWith('pin_') || !staff.userId) throw Error('Invalid staff session');
    this.tenantService.clear();
    this._session.set(null);
    this.staffToken.set(staff.token);
    this._tillOutletId.set(staff.tillOutletId ?? null);
    this._user.set({id:staff.userId, email:staff.employeeId, aud:'authenticated',
      created_at:'', app_metadata:{}, user_metadata:{}});
  }

  async loginStaff(employeeId:string, pin:string, setupCode:string, newPin:string):Promise<AuthActionResult> {
    const [device,...otherDevices]=setupCode ? [setupCode] : pairedDevices(employeeId);
    if (!device) return {success:false,error:'Use First sign-in on this browser. Ask your owner for a setup code.'};
    const result=await firstValueFrom(this.http.post<{token:string; userId:string; device:string; employeeId:string}>(
      environment.apiBaseUrl+'/staff-pin/login',{employeeId,pin:pin || null,device,newPin:newPin || null,...(otherDevices.length ? {otherDevices} : {})}));
    rememberDevice(employeeId,result.device);
    // What the desk shows is their employee ID, even when they typed a mobile number.
    const staff={employeeId:result.employeeId,token:result.token,userId:result.userId};
    this.startTillClock();
    localStorage.setItem(this.staffKey,JSON.stringify(staff));
    this.applyStaff(staff);
    if(this.sharedDevice.shared())forgetEmployeeId();
    else rememberEmployeeId(employeeId,(newPin || pin).length);
    return {success:true};
  }

  /** Starts the session a till handed out. The till's outlet is the only one it works at. */
  signInAtTill(session: {token:string; userId:string; employeeId:string}, outletId: string): void {
    const staff = {...session, tillOutletId: outletId};
    localStorage.setItem(this.staffKey, JSON.stringify(staff));
    this.startTillClock();
    this.applyStaff(staff);
  }

  /** On a till that stood idle, a fresh sign-in must not be locked straight away by the last person's clock. */
  private startTillClock(): void {
    try { localStorage.setItem(TILL_ACTIVE_KEY, String(Date.now())); } catch { /* The till still locks by this tab's clock. */ }
  }

  async logout(redirectTo = '/login'): Promise<void> {
    if (this.staffToken()) {
      if (!redirectTo.includes('reason=expired')) {
        try { await firstValueFrom(this.http.post(environment.apiBaseUrl+'/staff-pin/logout',{})); }
        catch { /* Clear local credentials even when offline. */ }
      }
      this.clearStaff();
    } else await supabaseAuth.signOut({ scope: 'local' }); // Other devices stay signed in.
    this.applySession(null);
    this.tenantService.clear();
    await this.router.navigateByUrl(redirectTo);
  }

  /** Ends every sign-in of this person, on this device and all others. */
  async signOutEverywhere(): Promise<AuthActionResult> {
    const staff = !!this.staffToken();
    try {
      await firstValueFrom(this.http.post(
        environment.apiBaseUrl + (staff ? '/staff-pin' : '/sign-ins') + '/sign-out-everywhere', {}));
    } catch {
      return { success: false, error: 'Could not sign out everywhere. Check your connection and try again.' };
    }
    if (staff) this.clearStaff();
    else {
      // Stops the other devices renewing their sessions.
      const { error } = await supabaseAuth.signOut({ scope: 'global' });
      if (error) await supabaseAuth.signOut({ scope: 'local' });
    }
    this.applySession(null);
    this.tenantService.clear();
    await this.router.navigateByUrl('/login');
    return { success: true };
  }

  async requestPasswordReset(email: string): Promise<AuthActionResult> {
    const redirectTo = `${window.location.origin}/reset-password`;
    const { error } = await supabaseAuth.resetPasswordForEmail(email, {
      redirectTo
    });

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true };
  }

  async updatePassword(newPassword: string): Promise<AuthActionResult> {
    const { error } = await supabaseAuth.updateUser({
      password: newPassword
    });

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true };
  }

  async getAccessToken(): Promise<string | null> {
    if (this.staffToken()) return this.staffToken();
    const current = this._session();
    if (current && !this.isExpiring(current)) {
      return current.access_token;
    }

    // Renews an expired session first, for example after the computer was asleep.
    const { data, error } = await supabaseAuth.getSession();
    if (error && current) return current.access_token;
    this.applySession(data.session);
    return data.session?.access_token ?? null;
  }

  /**
   * Replaces a token the API refused. Returns null when the session has really ended, and throws
   * when the sign-in service cannot be reached.
   */
  async renewAccessToken(refused: string | null): Promise<string | null> {
    if (this.staffToken()) return null;
    const current = this._session();
    if (!current) return null;
    // Another request may already have renewed it.
    if (current.access_token !== refused && !this.isExpiring(current)) return current.access_token;

    const { data, error } = await supabaseAuth.refreshSession();
    if (error && isAuthRetryableFetchError(error)) throw error;
    // Another tab may have renewed the session first, which makes this renewal fail.
    const session = data.session ?? (await supabaseAuth.getSession()).data.session;
    if (!session || session.access_token === refused) return null;
    this.applySession(session);
    return session.access_token;
  }

  private isExpiring(session: Session): boolean {
    return !!session.expires_at && session.expires_at - EXPIRY_MARGIN_SECONDS <= Date.now() / 1000;
  }

  fetchCurrentUserFromApi(): Promise<ApiMeResponse> {
    return firstValueFrom(
      this.http.get<ApiMeResponse>(`${environment.apiBaseUrl}/auth/me`)
    );
  }

  private applySession(session: Session | null): void {
    if (this._user()?.id && this._user()?.id !== session?.user.id) this.tenantService.clear();
    this._session.set(session);
    this._user.set(session?.user ?? null);
  }
}
