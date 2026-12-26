import { Injectable, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import { supabaseAuth } from '../config/supabase.client';

export interface Passkey { id: string; name: string; addedAt: string; lastUsedAt: string | null; }

const DONE_KEY = 'profit.passkey.asked.';

/** Why a passkey step failed, in words for the person. Empty when they simply closed the prompt. */
export function passkeyProblem(error: unknown): string {
  const failure = error as { name?: string; code?: string };
  if (failure?.name === 'NotAllowedError' || failure?.code === 'ERROR_CEREMONY_ABORTED') return '';
  switch (failure?.code) {
    case 'webauthn_credential_exists':
    case 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED':
      return 'This device already has a passkey for your account.';
    case 'webauthn_credential_not_found': return 'That passkey was removed. Sign in with your password.';
    case 'webauthn_challenge_expired': return 'That took too long. Try again.';
    case 'too_many_passkeys': return 'You have reached the limit. Remove a passkey you no longer use first.';
    default: return 'The passkey didn’t work on this device. Use your password instead.';
  }
}

/**
 * Fingerprint, face or screen-lock sign-in for email accounts. The sign-in service keeps the public keys.
 * A passkey belongs to one web address, so it only appears where that address is configured.
 */
@Injectable({ providedIn: 'root' })
export class PasskeyService {
  private availability: Promise<boolean> | null = null;
  /** The account being offered a passkey, or null. */
  readonly offering = signal<string | null>(null);

  /** True when this browser can use passkeys and they are switched on for the project. */
  available(): Promise<boolean> {
    this.availability ??= this.check();
    return this.availability;
  }

  private async check(): Promise<boolean> {
    if (!window.PublicKeyCredential) return false;
    try {
      const response = await fetch(new URL('/auth/v1/settings', environment.supabase.url),
        { headers: { apikey: environment.supabase.anonKey } });
      return response.ok && (await response.json() as { passkeys_enabled?: boolean }).passkeys_enabled === true;
    } catch {
      this.availability = null; // Offline: ask again next time.
      return false;
    }
  }

  /** After a password sign-in: suggest a passkey, once per account on this browser. */
  async offer(): Promise<void> {
    if (!await this.available()) return;
    const user = (await supabaseAuth.getSession()).data.session?.user.id;
    if (user && !this.asked(user)) this.offering.set(user);
  }

  /** Remembers not to suggest it again here. */
  settle(user = this.offering()): void {
    if (user) {
      try { localStorage.setItem(DONE_KEY + user, '1'); } catch { /* Storage is blocked. */ }
    }
    this.offering.set(null);
  }

  private asked(user: string): boolean {
    try { return localStorage.getItem(DONE_KEY + user) !== null; } catch { return true; }
  }

  async add(): Promise<void> {
    const { error } = await supabaseAuth.registerPasskey();
    if (error) throw error;
  }

  async list(): Promise<Passkey[]> {
    const { data, error } = await supabaseAuth.passkey.list();
    if (error) throw error;
    return (data ?? []).map(key => ({
      id: key.id, name: key.friendly_name || 'Passkey', addedAt: key.created_at, lastUsedAt: key.last_used_at ?? null
    }));
  }

  async rename(id: string, name: string): Promise<void> {
    const { error } = await supabaseAuth.passkey.update({ passkeyId: id, friendlyName: name });
    if (error) throw error;
  }

  async remove(id: string): Promise<void> {
    const { error } = await supabaseAuth.passkey.delete({ passkeyId: id });
    if (error) throw error;
  }
}
