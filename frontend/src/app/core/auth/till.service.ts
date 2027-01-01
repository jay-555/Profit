import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

/** What this computer remembers once an owner or manager has set it up as a till. */
export interface StoredTill { id: string; token: string; outletId: string; name: string; idleMinutes: number; }
export interface TillPerson { memberId: string; name: string; firstSignIn: boolean;
  /** False until they choose their first PIN; their setup code is enough for that. */
  hasPin: boolean;
  /** Length of the PIN they have now, so the last digit signs them in. */
  pinDigits: number;
  /** Set when they must choose a PIN to sign in: how long it has to be. */
  newPinDigits: number | null; }
export interface TillScreen {
  id: string; name: string; outletId: string; outletName: string; restaurantName: string; idleMinutes: number; staff: TillPerson[];
}
export interface TillSession { userId: string; token: string; employeeId: string; }

export const TILL_KEY = 'profit.till';
/** When someone last touched this till, and the screen to return to after unlocking it. */
export const TILL_ACTIVE_KEY = 'profit.till.active';
export const TILL_RESUME_KEY = 'profit.till.resume';

function readTill(): StoredTill | null {
  try {
    const value = JSON.parse(localStorage.getItem(TILL_KEY) ?? 'null') as StoredTill | null;
    return value && typeof value.id === 'string' && typeof value.token === 'string' && typeof value.outletId === 'string' &&
      Number.isFinite(value.idleMinutes) ? value : null;
  } catch { return null; }
}

/**
 * Who unsent items on this device belong to. On a till they belong to the till, so an order typed by one person is
 * still there for the next; it is recorded under whoever sends it.
 */
export function deviceOrderOwner(userId: string): string {
  const till = readTill();
  return till ? 'till-' + till.id : userId;
}

/** The screen to go back to after unlocking, once. */
export function takeResumeUrl(): string | null {
  try {
    const url = localStorage.getItem(TILL_RESUME_KEY);
    localStorage.removeItem(TILL_RESUME_KEY);
    return url?.startsWith('/') && !url.startsWith('//') ? url : null;
  } catch { return null; }
}

@Injectable({ providedIn: 'root' })
export class TillService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiBaseUrl + '/tills';
  private readonly stored = signal<StoredTill | null>(readTill());
  /** Null on a computer that is not a till. */
  readonly till = this.stored.asReadonly();

  constructor() {
    // Another tab may set this computer up, or remove it.
    window.addEventListener('storage', event => { if (event.key === TILL_KEY) this.stored.set(readTill()); });
  }

  register(till: StoredTill): void {
    localStorage.setItem(TILL_KEY, JSON.stringify(till));
    this.stored.set(till);
  }

  forget(): void {
    try { localStorage.removeItem(TILL_KEY); } catch { /* Nothing was stored. */ }
    this.stored.set(null);
  }

  private headers(): Record<string, string> {
    return { 'X-Till-Token': this.stored()?.token ?? '' };
  }

  async screen(): Promise<TillScreen> {
    const screen = await firstValueFrom(this.http.get<TillScreen>(this.url + '/current', { headers: this.headers() }));
    const till = this.stored();
    // The name, outlet or lock time may have been changed from another computer.
    if (till) this.register({ ...till, name: screen.name, outletId: screen.outletId, idleMinutes: screen.idleMinutes });
    return screen;
  }

  signIn(body: { memberId: string; pin: string | null; setupCode: string | null; newPin: string | null }): Promise<TillSession> {
    return firstValueFrom(this.http.post<TillSession>(this.url + '/sign-in', body, { headers: this.headers() }));
  }
}
