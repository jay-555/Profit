import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Session, User } from '@supabase/supabase-js';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { supabaseClient } from '../config/supabase.client';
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

  private initPromise: Promise<void> | null = null;

  readonly session = this._session.asReadonly();
  readonly user = this._user.asReadonly();
  readonly isInitialized = this._isInitialized.asReadonly();
  readonly isAuthenticated = computed(() => this._session() !== null);

  initialize(): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      const { data } = await supabaseClient.auth.getSession();
      this.applySession(data.session);

      supabaseClient.auth.onAuthStateChange((_event, session) => {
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
    const { data, error } = await supabaseClient.auth.signUp({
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
    const { data, error } = await supabaseClient.auth.signInWithPassword({
      email: credentials.email,
      password: credentials.password
    });

    if (error) {
      return { success: false, error: error.message };
    }

    this.applySession(data.session);
    return { success: true };
  }

  async logout(redirectTo = '/login'): Promise<void> {
    await supabaseClient.auth.signOut();
    this.applySession(null);
    this.tenantService.clear();
    await this.router.navigateByUrl(redirectTo);
  }

  async requestPasswordReset(email: string): Promise<AuthActionResult> {
    const redirectTo = `${window.location.origin}/reset-password`;
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
      redirectTo
    });

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true };
  }

  async updatePassword(newPassword: string): Promise<AuthActionResult> {
    const { error } = await supabaseClient.auth.updateUser({
      password: newPassword
    });

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true };
  }

  async getAccessToken(): Promise<string | null> {
    const current = this._session();
    if (current?.access_token) {
      return current.access_token;
    }

    const { data } = await supabaseClient.auth.getSession();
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
