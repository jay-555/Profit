import { DestroyRef, Injectable, NgZone, computed, effect, inject, untracked } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import type { Subscription } from 'rxjs';
import { AuthService } from './auth.service';
import { SharedDeviceService } from './shared-device.service';
import { TILL_ACTIVE_KEY, TILL_RESUME_KEY, TillService } from './till.service';

const CHECK_MS = 5_000;
/** For a shared computer that is not a till. */
const SHARED_IDLE_MINUTES = 5;
/** Screens that are watched rather than touched, so they stay up. Going anywhere else from an idle one locks. */
const ALWAYS_ON = /^\/(kitchen|print-station)(\/|\?|$)/;
/** Screens worth returning to after unlocking: the floor and whatever order was open. */
const RESUMABLE = /^\/(pos|ticket|orders|waiter|live-tables|guest-orders)(\/|\?|$)/;
const ACTIVITY = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const;

function read(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function write(key: string, value: string): void { try { localStorage.setItem(key, value); } catch { /* The till still locks by this tab's clock. */ } }

/**
 * Locks a till nobody has touched for its idle time, or a shared computer someone signed in to with a PIN, and backs "Switch user". Locking ends the session on the server;
 * the unsent order stays on the till for whoever signs in next. Activity is shared between tabs.
 */
@Injectable({ providedIn: 'root' })
export class TillLockService {
  private readonly auth = inject(AuthService);
  private readonly tills = inject(TillService);
  private readonly sharedDevice = inject(SharedDeviceService);
  /** Minutes without a touch before it locks, or null when this browser doesn't lock. */
  private readonly idleMinutes = computed(() => this.tills.till()?.idleMinutes ??
    (this.sharedDevice.shared() && this.auth.isStaffSession() ? SHARED_IDLE_MINUTES : null));
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastSeen = 0;
  private locking = false;
  private leaving: Subscription | null = null;
  private readonly touched = () => this.stamp();
  private readonly woke = () => { if (document.visibilityState === 'visible') void this.check(); };

  constructor() {
    effect(() => {
      const watch = this.idleMinutes() !== null && this.auth.isAuthenticated();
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
    this.leaving = this.router.events.subscribe(event => {
      if (event instanceof NavigationStart && !ALWAYS_ON.test(event.url) && this.auth.isAuthenticated() && this.idle(Date.now())) void this.lock();
    });
    void this.check();
  }

  private stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    this.leaving?.unsubscribe();
    this.leaving = null;
    for (const name of ACTIVITY) window.removeEventListener(name, this.touched, { capture: true });
    document.removeEventListener('visibilitychange', this.woke);
  }

  private stamp(): void {
    const now = Date.now();
    // Do not let the first touch after sleeping reset the clock before the lock is checked.
    // On a kitchen screen the clock stays run out, so whoever touched it can't walk on into someone else's sign-in.
    if (this.timer && this.idle(now)) { void this.check(); return; }
    this.lastSeen = now;
    write(TILL_ACTIVE_KEY, String(now));
  }

  private idle(now: number): boolean {
    const minutes = this.idleMinutes();
    const last = Math.max(Number(read(TILL_ACTIVE_KEY)) || 0, this.lastSeen);
    return minutes !== null && now - last >= minutes * 60_000;
  }

  async check(): Promise<void> {
    if (this.locking || this.idleMinutes() === null || !this.auth.isAuthenticated()) return;
    // While the page is still loading the router has no address yet; a kitchen screen that reloads must come back up.
    const url = this.router.navigated === false ? window.location.pathname : this.router.url;
    if (!ALWAYS_ON.test(url) && this.idle(Date.now())) await this.zone.run(() => this.lock());
  }

  async lock(): Promise<void> {
    if (this.locking) return;
    this.locking = true;
    try {
      const url = this.router.url;
      // Elsewhere the next person starts at their own first screen.
      if (this.tills.till() && RESUMABLE.test(url)) write(TILL_RESUME_KEY, url);
      await this.auth.logout();
    } finally { this.locking = false; }
  }
}
