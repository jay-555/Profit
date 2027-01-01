import { ScopedRefresh } from './scoped-refresh';
import { HttpClient } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom, forkJoin, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import { PermissionService } from '../auth/permission.service';
import { NotificationService } from '../notifications/notification.service';
import { ToastService } from '../../shared/ui/toast.service';
import { RealtimeAccess } from './live-tables-realtime.service';
import { OutletSelectionService } from './outlet-selection.service';
import { TenantService } from './tenant.service';

interface ReadyTicket { id: string; stationName: string; status: string; }
interface ReadyPage { tickets: ReadyTicket[]; hasMore: boolean; }
interface ReadyDetail { orderId: string; lines: { itemName: string; quantity: number }[]; }

const LIMIT = 20;

/**
 * Watches the kitchen's Ready lane for the selected outlet and tells floor staff when a new
 * ticket is ready to serve. It listens to the page's existing live connection, so it opens no
 * hub of its own, and it stays quiet on the Kitchen screen, where the cooks already see it.
 */
@Injectable({ providedIn: 'root' })
export class ReadyAlertsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly tenant = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly permissions = inject(PermissionService);
  private readonly realtime = inject(RealtimeAccess);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);

  /** Number of tickets waiting in the Ready lane, or null when unknown. */
  readonly readyCount = signal<number | null>(null);
  readonly readyMore = signal(false);

  private readonly scope = computed(() => {
    const tenantId = this.tenant.activeTenantId();
    const outlet = this.outlets.selected();
    const userId = this.auth.user()?.id;
    if (!tenantId || !outlet?.isActive || outlet.tenantId !== tenantId || !userId ||
        !this.permissions.hasPermission('kot:read')) return null;
    return { tenantId, outletId: outlet.id, key: [userId, tenantId, outlet.id].join(':') };
  }, { equal: (a, b) => a?.key === b?.key });
  private known: { key: string; ids: Set<string> } | null = null;
  private readonly reads = new ScopedRefresh();

  constructor() {
    effect(cleanup => {
      const key = this.scope()?.key;
      cleanup(() => this.reads.reset());
      if (this.known?.key !== key) {
        this.known = null;
        this.readyCount.set(null);
        this.readyMore.set(false);
      }
    });
    effect(() => {
      const scope = this.scope();
      this.realtime.kitchenEvents();
      untracked(() => {
        if (!scope) { this.known = null; this.readyCount.set(null); this.readyMore.set(false); return; }
        void this.reads.run(current => this.check(scope, current));
      });
    });
  }

  private async check(scope: { tenantId: string; outletId: string; key: string }, current: () => boolean): Promise<void> {
    const headers = { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId };
    const base = environment.apiBaseUrl + '/tenants/current/kot/tickets';
    try {
      const page = await firstValueFrom(this.http.get<ReadyPage>(base, { headers, params: { status: 'ready', offset: 0, limit: LIMIT } }).pipe(timeout(15000)));
      if (!current() || this.scope()?.key !== scope.key) return;
      if (!page || !Array.isArray(page.tickets)) return;
      const tickets = page.tickets.filter(t => t && typeof t.id === 'string' && t.status === 'ready');
      this.readyCount.set(tickets.length);
      this.readyMore.set(page.hasMore === true);
      const previous = this.known?.key === scope.key ? this.known.ids : null;
      this.known = { key: scope.key, ids: new Set(tickets.map(t => t.id)) };
      if (!previous) return;
      const fresh = tickets.filter(t => !previous.has(t.id));
      // The alert centre announces these when the database has it.
      if (!fresh.length || this.notifications.available() || this.router.url.startsWith('/kitchen')) return;
      const details = await firstValueFrom(forkJoin(fresh.slice(0, 3).map(t => this.http.get<ReadyDetail>(base + '/' + t.id, { headers }))).pipe(timeout(15000))).catch(() => null);
      if (!current() || this.scope()?.key !== scope.key) return;
      fresh.slice(0, 3).forEach((ticket, i) => this.toast.info(readyMessage(ticket, details?.[i] ?? null), 10000));
      if (fresh.length > 3) this.toast.info(`${fresh.length - 3} more orders are ready to serve.`);
    } catch {
      // A failed check keeps the last known state; the next kitchen event or poll retries.
    }
  }
}

export function readyMessage(ticket: { stationName: string }, detail: ReadyDetail | null): string {
  const lines = Array.isArray(detail?.lines) ? detail!.lines : [];
  const items = lines.slice(0, 2).map(l => `${l.quantity} × ${l.itemName}`).join(', ') + (lines.length > 2 ? ` and ${lines.length - 2} more` : '');
  const order = detail?.orderId ? ` · order ${detail.orderId.slice(0, 8)}` : '';
  return `Ready to serve from ${ticket.stationName}${order}${items ? ': ' + items : ''}`;
}
