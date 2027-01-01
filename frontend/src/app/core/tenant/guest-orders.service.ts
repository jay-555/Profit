import { ScopedRefresh } from './scoped-refresh';
import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, NgZone, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { playAlertTone } from '../../shared/alert-tone';
import { AuthService } from '../auth/auth.service';
import { GUEST_ORDER_ACCESS } from '../auth/desk-access';
import { PermissionService } from '../auth/permission.service';
import { NotificationService } from '../notifications/notification.service';
import { SKIP_UNAUTHORIZED_REDIRECT } from '../http/error.interceptor';
import { RealtimeAccess } from './live-tables-realtime.service';
import { OutletSelectionService } from './outlet-selection.service';
import { TenantService } from './tenant.service';

export interface GuestOrderLine {
  itemName: string;
  variantName: string | null;
  optionNames: string[];
  quantity: number;
  notes: string | null;
  unitPrice: number;
}

export interface WaitingGuestOrder {
  id: string;
  tableId: string | null;
  tableLabel: string;
  /** The visit the order belongs to, or null when the table was free. */
  sessionId: string | null;
  subtotal: number;
  createdAt: string;
  expiresAt: string;
  /** Why it cannot be accepted now, or null when it can. */
  problem: string | null;
  lines: GuestOrderLine[];
}

/** Guests are waiting at the table, so new orders are looked for often. */
const POLL_MS = 15_000;
/** Outlets that do not use QR ordering are only checked now and then, in case it is switched on. */
const IDLE_POLL_MS = 120_000;

/**
 * Keeps the list of guest orders waiting for staff at the selected outlet, on every page.
 * It checks on its own timer because live updates may be switched off, and pages without them get none.
 */
@Injectable({ providedIn: 'root' })
export class GuestOrdersService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly tenant = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly permissions = inject(PermissionService);
  private readonly realtime = inject(RealtimeAccess);
  private readonly zone = inject(NgZone);
  private readonly notifications = inject(NotificationService);

  readonly enabled = signal(false);
  readonly orders = signal<readonly WaitingGuestOrder[]>([]);
  /** When the list was last read, or null before the first answer for this outlet. */
  readonly checkedAt = signal<number | null>(null);
  readonly failed = signal(false);

  private readonly scope = computed(() => {
    const tenantId = this.tenant.activeTenantId();
    const outlet = this.outlets.selected();
    const userId = this.auth.user()?.id;
    if (!tenantId || !outlet?.isActive || outlet.tenantId !== tenantId || !userId || !this.permissions.hasPermission('orders:read')) return null;
    return { tenantId, outletId: outlet.id, key: [userId, tenantId, outlet.id].join(':') };
  }, { equal: (a, b) => a?.key === b?.key });
  /** Whether this person may accept and decline. Only they are alerted. */
  readonly canDecide = computed(() => GUEST_ORDER_ACCESS.every(permission => this.permissions.hasPermission(permission)));

  private known: Set<string> | null = null;
  private readonly reads = new ScopedRefresh();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect(cleanup => {
      this.scope();
      cleanup(() => {
        this.reads.reset();
        clearTimeout(this.timer);
      });
      untracked(() => {
        this.known = null;
        this.enabled.set(false); this.orders.set([]); this.checkedAt.set(null); this.failed.set(false);
        void this.refresh();
      });
    });
    effect(() => {
      this.realtime.kitchenEvents();
      untracked(() => { if (this.enabled()) void this.refresh(); });
    });
  }

  /** Reads the list again now. The next background check is counted from here. */
  refresh(): Promise<void> {
    return this.reads.run(current => this.read(current));
  }

  private async read(current: () => boolean): Promise<void> {
    clearTimeout(this.timer);
    const scope = this.scope();
    if (!scope) return;
    try {
      const desk = await firstValueFrom(this.http.get<{ enabled: boolean; orders: WaitingGuestOrder[] }>(this.url(), {
        headers: this.headers(scope), context: new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT, true)
      }).pipe(timeout(15_000)));
      if (!current() || this.scope() !== scope) return;
      const orders = Array.isArray(desk?.orders) ? desk.orders : [];
      this.enabled.set(desk?.enabled === true || orders.length > 0);
      this.orders.set(orders);
      this.checkedAt.set(Date.now());
      this.failed.set(false);
      this.soundForNew(orders);
    } catch {
      if (!current() || this.scope() !== scope) return;
      // Keep the last list: it is better than telling staff that nobody is waiting.
      this.failed.set(true);
    }
    this.zone.runOutsideAngular(() => {
      this.timer = setTimeout(() => this.zone.run(() => void this.refresh()), this.enabled() ? POLL_MS : IDLE_POLL_MS);
    });
  }

  async accept(orderId: string, print: boolean): Promise<void> {
    await this.decide(orderId, 'accept', { print });
  }

  async decline(orderId: string, reason: string): Promise<void> {
    await this.decide(orderId, 'decline', { reason });
  }

  private async decide(orderId: string, action: 'accept' | 'decline', body: object): Promise<void> {
    const scope = this.scope();
    if (!scope) throw new Error('Choose an outlet first.');
    await firstValueFrom(this.http.post(`${this.url()}/${encodeURIComponent(orderId)}/${action}`, body, {
      headers: this.headers(scope), context: new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT, true)
    }).pipe(timeout(20_000)));
    if (this.scope() !== scope) return;
    // An older list could otherwise restore an order the operator just handled.
    this.reads.reset();
    clearTimeout(this.timer);
    this.zone.runOutsideAngular(() => {
      this.timer = setTimeout(() => this.zone.run(() => void this.refresh()), POLL_MS);
    });
    this.orders.update(orders => orders.filter(order => order.id !== orderId));
  }

  private soundForNew(orders: readonly WaitingGuestOrder[]): void {
    const previous = this.known;
    this.known = new Set(orders.map(order => order.id));
    // The alert centre rings for these itself; this beep is for a database that doesn't have it yet.
    if (previous && !this.notifications.available() && this.canDecide() && orders.some(order => !previous.has(order.id))) playAlertTone();
  }

  private url(): string { return environment.apiBaseUrl + '/tenants/current/guest-orders'; }
  private headers(scope: { tenantId: string; outletId: string }) {
    return { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId };
  }
}
