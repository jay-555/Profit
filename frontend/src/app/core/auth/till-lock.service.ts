import { DestroyRef, Injectable, NgZone, effect, inject, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from './auth.service';
import { TILL_ACTIVE_KEY, TILL_RESUME_KEY, TillService } from './till.service';

const CHECK_MS = 5_000;
/** Screens that are watched rather than touched, so they never lock. */
const ALWAYS_ON = /^\/(kitchen|print-station)(\/|\?|$)/;
/** Screens worth returning to after unlocking: the floor and whatever order was open. */
const RESUMABLE = /^\/(pos|ticket|orders|waiter|live-tables|guest-orders)(\/|\?|$)/;
const ACTIVITY = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const;

function read(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function write(key: string, value: string): void { try { localStorage.setItem(key, value); } catch { /* The till still locks by this tab's clock. */ } }

/**
 * Locks a till nobody has touched for its idle time, and backs "Switch user". Locking ends the session on the server;
 * the unsent order stays on the till for whoever signs in next. Activity is shared between tabs.
 */
@Injectable({ providedIn: 'root' })
export class TillLockService {
  private readonly auth = inject(AuthService);
  private readonly tills = inject(TillService);
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastSeen = 0;
  private locking = false;
  private readonly touched = () => this.stamp();
  private readonly woke = () => { if (document.visibilityState === 'visible') void this.check(); };

  constructor() {
    effect(() => {
      const watch = !!this.tills.till() && this.auth.isAuthenticated();
      untracked(() => watch ? this.start() : this.stop());
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  private start(): void {
    if (this.timer) return;
    // A computer that slept or was closed comes back already past its idle time, so check before counting the reload as activity.
    if (!read(TILL_ACTIVE_KEY)) this.stamp();
    this.lastSeen = Number(read(TILL_ACTIVE_KEY)) || Date.now();
    this.zone.runOutsideAngular(() => {
      for (const name of ACTIVITY) window.addEventListener(name, this.touched, { capture: true, passive: true });
      document.addEventListener('visibilitychange', this.woke);
      this.timer = setInterval(() => void this.check(), CHECK_MS);
    });
    void this.check();
  }

  private stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    for (const name of ACTIVITY) window.removeEventListener(name, this.touched, { capture: true });
    document.removeEventListener('visibilitychange', this.woke);
  }

  private stamp(): void {
    const now = Date.now();
    // Do not let the first touch after sleeping reset the clock before the lock is checked.
    if (this.timer && this.expired(now)) { void this.check(); return; }
    this.lastSeen = now;
    write(TILL_ACTIVE_KEY, String(now));
  }

  private expired(now: number): boolean {
    const till = this.tills.till();
    const last = Math.max(Number(read(TILL_ACTIVE_KEY)) || 0, this.lastSeen);
    return !!till && !ALWAYS_ON.test(this.router.url) && now - last >= till.idleMinutes * 60_000;
  }

  async check(): Promise<void> {
    if (this.locking || !this.tills.till() || !this.auth.isAuthenticated()) return;
    if (ALWAYS_ON.test(this.router.url)) {
      this.lastSeen = Date.now();
      write(TILL_ACTIVE_KEY, String(this.lastSeen));
      return;
    }
    if (this.expired(Date.now())) await this.zone.run(() => this.lock());
  }

  async lock(): Promise<void> {
    if (this.locking) return;
    this.locking = true;
    try {
      const url = this.router.url;
      if (RESUMABLE.test(url)) write(TILL_RESUME_KEY, url);
      await this.auth.logout();
    } finally { this.locking = false; }
  }
}
