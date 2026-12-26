import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { supabaseAuth } from '../config/supabase.client';

export interface Enrolment { factorId: string; qrCode: string; secret: string; }

/** The optional authenticator-app step. The sign-in service checks the codes; our server decides when one is needed. */
@Injectable({ providedIn: 'root' })
export class SecondStepService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiBaseUrl + '/second-step';
  /** Set when the server refused a change until the code is entered. */
  readonly asking = signal(false);

  /** True when this account has an authenticator and this session has not used it yet. */
  async needsCode(): Promise<boolean> {
    const { data } = await supabaseAuth.mfa.getAuthenticatorAssuranceLevel();
    return data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2';
  }

  async enabled(): Promise<boolean> {
    return (await firstValueFrom(this.http.get<{ enabled: boolean }>(this.url))).enabled;
  }

  async factorId(): Promise<string | null> {
    const { data, error } = await supabaseAuth.mfa.listFactors();
    if (error) throw new Error(error.message);
    return data.totp[0]?.id ?? null;
  }

  /** Starts adding an authenticator app. It counts only once a code from it is confirmed. */
  async enrol(): Promise<Enrolment> {
    // A set-up that was abandoned half way would block the next one.
    const { data: factors } = await supabaseAuth.mfa.listFactors();
    for (const factor of factors?.all ?? []) {
      if (factor.status === 'unverified') await supabaseAuth.mfa.unenroll({ factorId: factor.id });
    }
    const { data, error } = await supabaseAuth.mfa.enroll({ factorType: 'totp' });
    if (error) throw new Error(error.message);
    return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
  }

  async verify(factorId: string, code: string): Promise<void> {
    const { error } = await supabaseAuth.mfa.challengeAndVerify({ factorId, code });
    if (error) throw new Error('That code didn’t work. Enter the newest one from your authenticator app.');
  }

  async turnOn(): Promise<void> {
    await firstValueFrom(this.http.put(this.url, { enabled: true }));
  }

  async turnOff(factorId: string): Promise<void> {
    await firstValueFrom(this.http.put(this.url, { enabled: false }));
    const { error } = await supabaseAuth.mfa.unenroll({ factorId });
    if (error) throw new Error(error.message);
  }
}
