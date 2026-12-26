import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

/** Chrome's offer to install, which TypeScript does not describe. */
export interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const INSTALL_DISMISSED_KEY = 'profit.install.dismissed';

/** An iPhone or iPad. A recent iPad says it is a Mac, but a Mac has no touch screen. */
export function isAppleTouch(userAgent: string, touchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);
}

/** Whether this device can put the app on its home screen, and how. */
@Injectable({ providedIn: 'root' })
export class InstallService {
  private readonly window = inject(DOCUMENT).defaultView!;
  private readonly offer = signal<InstallPromptEvent | null>(null);
  private readonly installed = signal(this.standalone());
  /** iPhones have no install button: the person uses the Share menu. */
  readonly manual = isAppleTouch(this.window.navigator.userAgent, this.window.navigator.maxTouchPoints);
  readonly canPrompt = computed(() => !!this.offer());
  readonly available = computed(() => !this.installed() && (this.canPrompt() || this.manual));
  readonly dismissed = signal(this.readDismissed());

  constructor() {
    const offered = (event: Event) => { event.preventDefault(); this.offer.set(event as InstallPromptEvent); };
    const done = () => { this.installed.set(true); this.offer.set(null); };
    this.window.addEventListener('beforeinstallprompt', offered);
    this.window.addEventListener('appinstalled', done);
    inject(DestroyRef).onDestroy(() => {
      this.window.removeEventListener('beforeinstallprompt', offered);
      this.window.removeEventListener('appinstalled', done);
    });
  }

  /** Shows the browser's own install question. Each offer can be used once. */
  async install(): Promise<void> {
    const offer = this.offer();
    if (!offer) return;
    this.offer.set(null);
    await offer.prompt();
  }

  /** "Not now" on the sign-in screen. The account menu keeps its Install app row. */
  dismiss(): void {
    this.dismissed.set(true);
    try { this.window.localStorage.setItem(INSTALL_DISMISSED_KEY, '1'); } catch { /* It is offered again next time. */ }
  }

  private standalone(): boolean {
    return this.window.matchMedia('(display-mode: standalone)').matches ||
      (this.window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  }

  private readDismissed(): boolean {
    try { return this.window.localStorage.getItem(INSTALL_DISMISSED_KEY) === '1'; } catch { return false; }
  }
}
