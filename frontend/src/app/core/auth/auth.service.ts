import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { Session, User } from '@supabase/auth-js';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { supabaseAuth } from '../config/supabase.client';
import { ApiMeResponse, AuthActionResult, AuthCredentials } from '../models/auth.models';
import { TenantService } from '../tenant/tenant.service';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly tenantService = inject(TenantService);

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

  initialize(): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      const { data } = await supabaseAuth.getSession();
      try {
        const raw=sessionStorage.getItem(this.staffKey);
        if(raw) this.applyStaff(JSON.parse(raw));
        else this.applySession(data.session);
      } catch { this.applySession(data.session); }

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
      const messages: Record<string, string> = {
        invalid_credentials: 'Email or password is incorrect. Check both, or reset your password.',
        email_not_confirmed: 'Open your confirmation or invitation email before signing in.',
        over_request_rate_limit: 'Too many sign-in attempts. Wait a minute and try again.'
      };
      return { success: false, error: messages[error.code ?? ''] ??
        (error.status === 0 ? 'Cannot reach sign-in. Check your connection and try again.' : error.message) };
    }

    this.applySession(data.session);
    return { success: true };
  }

  private applyStaff(staff: {token:string; userId:string; employeeId:string}) {
    if(!staff.token.startsWith('pin_') || !staff.userId) throw Error('Invalid staff session');
    this.tenantService.clear();
    this._session.set(null);
    this.staffToken.set(staff.token);
    this._user.set({id:staff.userId, email:staff.employeeId, aud:'authenticated',
      created_at:'', app_metadata:{}, user_metadata:{}});
  }

  async loginStaff(employeeId:string, pin:string, setupCode:string, newPin:string):Promise<AuthActionResult> {
    const key='profit.staff.device.'+employeeId;
    const device=setupCode || localStorage.getItem(key);
    if (!device) return {success:false,error:'Use First sign-in on this browser. Ask your owner for a setup code.'};
    const result=await firstValueFrom(this.http.post<{token:string; userId:string; device:string}>(
      environment.apiBaseUrl+'/staff-pin/login',{employeeId,pin,device,newPin:newPin || null}));
    localStorage.setItem(key,result.device);
    const staff={employeeId,token:result.token,userId:result.userId};
    sessionStorage.setItem(this.staffKey,JSON.stringify(staff));
    this.applyStaff(staff);
    return {success:true};
  }

  async logout(redirectTo = '/login'): Promise<void> {
    if (this.staffToken()) {
      if (!redirectTo.includes('reason=expired')) {
        try { await firstValueFrom(this.http.post(environment.apiBaseUrl+'/staff-pin/logout',{})); }
        catch { /* Clear local credentials even when offline. */ }
      }
      sessionStorage.removeItem(this.staffKey);
      this.staffToken.set(null);
    } else await supabaseAuth.signOut();
    this.applySession(null);
    this.tenantService.clear();
    await this.router.navigateByUrl(redirectTo);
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
    if (current?.access_token) {
      return current.access_token;
    }

    const { data } = await supabaseAuth.getSession();
    this.applySession(data.session);
    return data.session?.access_token ?? null;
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
