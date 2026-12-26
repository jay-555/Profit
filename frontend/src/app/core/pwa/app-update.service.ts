import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, NgZone, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';

export const UPDATE_CHECK_MS = 30 * 60_000;

/**
 * Notices a new release. An installed app can stay open for days, so it asks now and then and when it comes back to
 * the front. It never reloads by itself: someone may be in the middle of an order.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
  private readonly updates = inject(SwUpdate);
  private readonly document = inject(DOCUMENT);
  readonly ready = signal(false);

  constructor() {
    if (!this.updates.isEnabled) return;
    const found = this.updates.versionUpdates.subscribe(event => { if (event.type === 'VERSION_READY') this.ready.set(true); });
    // The kept copy of the app is damaged or gone. Reloading fetches a good one.
    const broken = this.updates.unrecoverable.subscribe(() => this.ready.set(true));
    const check = () => { void this.updates.checkForUpdate().catch(() => undefined); };
    const woke = () => { if (this.document.visibilityState === 'visible') check(); };
    // A repeating timer would keep the app from ever looking stable, which the worker's registration waits for.
    const timer = inject(NgZone).runOutsideAngular(() => setInterval(check, UPDATE_CHECK_MS));
    this.document.addEventListener('visibilitychange', woke);
    inject(DestroyRef).onDestroy(() => {
      found.unsubscribe();
      broken.unsubscribe();
      clearInterval(timer);
      this.document.removeEventListener('visibilitychange', woke);
    });
  }

  reload(): void { this.document.defaultView?.location.reload(); }
}
