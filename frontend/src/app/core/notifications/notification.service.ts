import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, NgZone, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import { SKIP_UNAUTHORIZED_REDIRECT } from '../http/error.interceptor';
import { LIVE_TABLES_HUB_BUILDER, retryDelay } from '../tenant/live-tables-realtime.service';
import { OutletSelectionService } from '../tenant/outlet-selection.service';
import { TenantService } from '../tenant/tenant.service';
import { NotificationSounds, SoundName } from './notification-sounds';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'critical';
export type NotificationGroup = 'orders' | 'kitchen' | 'service' | 'billing' | 'stock';

export interface NotificationItem {
  id: number;
  kind: string;
  priority: NotificationPriority;
  group: NotificationGroup;
  title: string;
  body: string | null;
  link: string;
  createdAt: string;
  read: boolean;
  resolved: boolean;
}

export interface NotificationSettings {
  volume: number;
  muted: boolean;
  groups: Record<NotificationGroup, { sound: boolean; popup: boolean }>;
}

export const NOTIFICATION_GROUPS: readonly { id: NotificationGroup; label: string; detail: string }[] = [
  { id: 'orders', label: 'New orders', detail: 'QR and online orders waiting for a yes or no' },
  { id: 'kitchen', label: 'Kitchen', detail: 'New tickets, cancellations and delays' },
  { id: 'service', label: 'Floor service', detail: 'Food ready to serve and tables given to you' },
  { id: 'billing', label: 'Billing', detail: 'Bill requests, approvals and refunds' },
  { id: 'stock', label: 'Stock', detail: 'Low and out of stock' }
];

export function defaultSettings(): NotificationSettings {
  return {
    volume: 80, muted: false,
    groups: Object.fromEntries(NOTIFICATION_GROUPS.map(group => [group.id, { sound: true, popup: true }])) as NotificationSettings['groups']
  };
}

export function soundFor(item: Pick<NotificationItem, 'kind' | 'priority' | 'group'>): SoundName | null {
  if (item.priority === 'low') return null;
  if (item.priority === 'critical') return 'order';
  if (item.priority === 'normal') return 'soft';
  if (item.kind.endsWith('.cancelled')) return 'cancel';
  if (item.group === 'service') return 'ready';
  return item.group === 'billing' ? 'billing' : 'kitchen';
}

const RANK: Record<NotificationPriority, number> = { low: 0, normal: 1, high: 2, critical: 3 };
/** How long a pop-up stays. A critical one stays until it is closed or dealt with. */
const POPUP_MS: Record<NotificationPriority, number> = { low: 0, normal: 6_000, high: 15_000, critical: 0 };
export const RING_EVERY_MS = 10_000;
/** The live connection says when to look. This is the safety net for when it is down. */
const POLL_MS = 15_000;
const OFFLINE_POLL_MS = 6_000;
/** Before the database update is in, there is nothing to fetch. */
const UNAVAILABLE_POLL_MS = 5 * 60_000;

type Scope = { tenantId: string; outletId: string; userId: string; key: string };

/**
 * The signed-in person's alerts at the chosen outlet, kept current on every page. It decides what pops up and what
 * sounds, and keeps ringing for a critical alert until somebody deals with it or this person silences it.
 */
@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly tenant = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly zone = inject(NgZone);
  private readonly buildHub = inject(LIVE_TABLES_HUB_BUILDER);
  readonly sounds = inject(NotificationSounds);

  /** False until the server says alerts are set up. The older alerts stay on until then. */
  readonly available = signal(false);
  readonly items = signal<readonly NotificationItem[]>([]);
  readonly popups = signal<readonly NotificationItem[]>([]);
  readonly settings = signal<NotificationSettings>(defaultSettings());
  readonly unread = computed(() => this.items().filter(item => !item.read && !item.resolved).length);
  /** Critical alerts still waiting for someone, which keep ringing. */
  readonly ringing = computed(() => this.items().filter(item => item.priority === 'critical' && !item.read && !item.resolved));

  private readonly scope = computed<Scope | null>(() => {
    const tenantId = this.tenant.activeTenantId?.();
    const outlet = this.outlets.selected?.();
    const userId = this.auth.user?.()?.id;
    if (!tenantId || !outlet?.isActive || outlet.tenantId !== tenantId || !userId) return null;
    return { tenantId, outletId: outlet.id, userId, key: [userId, tenantId, outlet.id].join(':') };
  }, { equal: (a, b) => a?.key === b?.key });

  private known: Set<number> | null = null;
  private generation = 0;
  private live = false;
  private loading = false;
  private again = false;
  private poll: ReturnType<typeof setTimeout> | undefined;
  private ring: ReturnType<typeof setInterval> | undefined;
  private readonly popupTimers = new Map<number, ReturnType<typeof setTimeout>>();

  constructor() {
    effect(cleanup => {
      const scope = this.scope();
      untracked(() => {
        this.reset();
        if (!scope) return;
        void this.refresh();
        const disconnect = this.connect(scope);
        cleanup(() => { disconnect(); this.reset(); });
      });
    });
    effect(cleanup => {
      const ringing = this.ringing().length > 0;
      untracked(() => {
        if (!ringing) return;
        this.zone.runOutsideAngular(() => { this.ring = setInterval(() => this.zone.run(() => this.ringAgain()), RING_EVERY_MS); });
        cleanup(() => clearInterval(this.ring));
      });
    });
  }

  /** Reads the alerts again now. Calls made while one is running are folded into one more read. */
  async refresh(): Promise<void> {
    const scope = this.scope();
    if (!scope) return;
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    const seq = this.generation;
    clearTimeout(this.poll);
    try {
      const feed = await firstValueFrom(this.http.get<{ available: boolean; items: NotificationItem[]; settings: NotificationSettings }>(
        this.url(), this.options(scope)).pipe(timeout(15_000)));
      if (seq !== this.generation) return;
      this.available.set(feed?.available === true);
      if (feed?.available === true && Array.isArray(feed.items)) {
        this.settings.set(feed.settings ?? defaultSettings());
        this.apply(feed.items);
      }
    } catch {
      // The last list is better than an empty one; the next check tries again.
    } finally {
      if (seq === this.generation) {
        this.loading = false;
        if (this.again) { this.again = false; void this.refresh(); }
        else this.schedule();
      }
    }
  }

  /** Marks alerts read, which also stops them ringing for this person. Other people's screens are not affected. */
  async markRead(ids: readonly number[]): Promise<void> {
    const scope = this.scope();
    const unread = this.items().filter(item => ids.includes(item.id) && !item.read).map(item => item.id);
    unread.forEach(id => this.closePopup(id));
    ids.forEach(id => this.closePopup(id));
    if (!scope || !unread.length) return;
    this.items.update(items => items.map(item => unread.includes(item.id) ? { ...item, read: true } : item));
    await firstValueFrom(this.http.post(this.url() + '/read', { ids: unread }, this.options(scope)).pipe(timeout(15_000)))
      .catch(() => undefined);
  }

  markAllRead(): Promise<void> {
    return this.markRead(this.items().filter(item => !item.read).map(item => item.id));
  }

  closePopup(id: number): void {
    clearTimeout(this.popupTimers.get(id));
    this.popupTimers.delete(id);
    if (this.popups().some(item => item.id === id)) this.popups.update(list => list.filter(item => item.id !== id));
  }

  /** Saves the choices for this person. The screen shows them at once, and says so if they could not be saved. */
  async saveSettings(settings: NotificationSettings): Promise<boolean> {
    const scope = this.scope();
    this.settings.set(settings);
    if (!scope) return false;
    try {
      await firstValueFrom(this.http.put(this.url() + '/settings', settings, this.options(scope)).pipe(timeout(15_000)));
      return true;
    } catch { return false; }
  }

  private apply(items: NotificationItem[]): void {
    const known = this.known;
    this.known = new Set(items.map(item => item.id));
    this.items.set(items);
    const waiting = new Set(items.filter(item => !item.read && !item.resolved).map(item => item.id));
    this.popups().filter(item => !waiting.has(item.id)).forEach(item => this.closePopup(item.id));
    // On opening the app only what still needs an answer is raised, not the day's history.
    const fresh = items.filter(item => waiting.has(item.id) && (known ? !known.has(item.id) : item.priority === 'critical'));
    if (fresh.length) this.announce(fresh);
  }

  private announce(fresh: NotificationItem[]): void {
    const settings = this.settings();
    const ranked = [...fresh].sort((a, b) => RANK[b.priority] - RANK[a.priority]);
    const shown = ranked.filter(item => item.priority !== 'low' && settings.groups[item.group]?.popup !== false);
    for (const item of shown.slice(0, 4).reverse()) {
      this.popups.update(list => [item, ...list.filter(other => other.id !== item.id)].slice(0, 4));
      if (POPUP_MS[item.priority]) this.popupTimers.set(item.id, setTimeout(() => this.closePopup(item.id), POPUP_MS[item.priority]));
    }
    // One sound for a batch, the most urgent one, so five tickets at once don't play over each other.
    const loudest = ranked.find(item => !settings.muted && settings.groups[item.group]?.sound !== false && soundFor(item));
    if (loudest) {
      this.sounds.play(soundFor(loudest)!, settings.volume);
      if (RANK[loudest.priority] >= RANK.high) navigator.vibrate?.(loudest.priority === 'critical' ? [300, 120, 300] : 200);
    }
    if (document.hidden) shown.slice(0, 3).forEach(item => void this.systemNotification(item));
  }

  private ringAgain(): void {
    const settings = this.settings();
    if (settings.muted || !this.ringing().some(item => settings.groups[item.group]?.sound !== false)) return;
    this.sounds.play('order', settings.volume);
    navigator.vibrate?.([300, 120, 300]);
  }

  /** A notification from the phone or computer itself, for when the app is open but not on screen. */
  private async systemNotification(item: NotificationItem): Promise<void> {
    try {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      const options = {
        body: item.body ?? undefined, tag: `pos-${item.id}`, icon: 'icons/icon-192.png',
        // Tells the app's service worker where a tap should go.
        data: { onActionClick: { default: { operation: 'navigateLastFocusedOrOpen', url: item.link } } }
      };
      const worker = await navigator.serviceWorker?.getRegistration();
      if (worker) await worker.showNotification(item.title, options);
      else new Notification(item.title, options);
    } catch { /* The pop-up in the app still shows. */ }
  }

  private connect(scope: Scope): () => void {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const connection = this.buildHub()
      .withUrl(environment.apiBaseUrl.replace(/\/api\/?$/, '') + '/hubs/live-tables', {
        accessTokenFactory: async () => (await this.auth.getAccessToken()) ?? ''
      })
      .withAutomaticReconnect()
      .configureLogging(6 /* none */)
      .build();
    const subscribe = async () => {
      // False means the server has live updates switched off, so the timer does the work.
      this.live = await connection.invoke<boolean>('Subscribe', scope.tenantId, scope.outletId) === true;
      failures = 0;
      void this.refresh();
    };
    const start = async () => {
      if (stopped) return;
      try { await connection.start(); await subscribe(); }
      catch {
        this.live = false;
        await connection.stop().catch(() => undefined);
        if (!stopped) retry = setTimeout(() => void start(), Math.max(retryDelay(failures++), failures > 5 ? UNAVAILABLE_POLL_MS : 0));
      }
    };
    connection.on('NotificationsChanged', () => void this.refresh());
    connection.onreconnecting(() => { this.live = false; });
    connection.onreconnected(() => void subscribe().catch(() => undefined));
    connection.onclose(() => { this.live = false; if (!stopped) retry = setTimeout(() => void start(), retryDelay(failures++)); });
    this.zone.runOutsideAngular(() => void start());
    return () => {
      stopped = true;
      clearTimeout(retry);
      this.live = false;
      void connection.stop().catch(() => undefined);
    };
  }

  private schedule(): void {
    const wait = !this.available() && this.known === null ? UNAVAILABLE_POLL_MS : this.live ? POLL_MS : OFFLINE_POLL_MS;
    this.zone.runOutsideAngular(() => { this.poll = setTimeout(() => this.zone.run(() => void this.refresh()), wait); });
  }

  private reset(): void {
    this.generation++;
    this.loading = false;
    this.again = false;
    this.known = null;
    clearTimeout(this.poll);
    this.popupTimers.forEach(timer => clearTimeout(timer));
    this.popupTimers.clear();
    this.available.set(false);
    this.items.set([]);
    this.popups.set([]);
  }

  private url(): string { return environment.apiBaseUrl + '/tenants/current/notifications'; }
  private options(scope: Scope) {
    return {
      headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId },
      context: new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT, true)
    };
  }
}
