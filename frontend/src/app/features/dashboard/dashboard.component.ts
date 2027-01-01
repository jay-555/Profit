import { AuthService } from '../../core/auth/auth.service';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { CurrencyPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, NgZone, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { environment } from '../../../environments/environment';
import { DESK_ACCESS, POS_ACCESS } from '../../core/auth/desk-access';
import { Permission } from '../../core/models/rbac.models';
import { PermissionService } from '../../core/auth/permission.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { ReadyAlertsService } from '../../core/tenant/ready-alerts.service';
import { StatusBadgeComponent } from '../../shared/ui/status-badge.component';
import { ReadinessSummaryComponent } from '../setup/readiness-summary.component';

interface DashboardHourlyPoint {
  hour: number;
  revenueMinor: number;
  ticketCount: number;
}

interface DashboardTenderMix {
  method: string;
  amountMinor: number;
  paymentCount: number;
}

interface DashboardLiveTicket {
  orderId: string;
  sessionId: string;
  outletId: string;
  outletName: string;
  tableLabel: string;
  status: string;
  kitchenStatus: string;
  totalMinor: number;
  itemCount: number;
  createdAt: string;
}

interface DashboardSummary {
  outletId: string | null;
  grossRevenueMinor: number;
  ticketCount: number;
  avgTicketMinor: number;
  occupiedTables: number;
  totalTables: number;
  openSessions: number;
  repeatGuests: number;
  totalGuests: number;
  lowStockCount: number;
  pendingKotCount: number;
  hourlyPace: DashboardHourlyPoint[];
  tenderMix: DashboardTenderMix[];
  liveTickets: DashboardLiveTicket[];
}

const TENDER_LABELS: Record<string, string> = {
  cash: 'Cash',
  upi: 'UPI',
  debit_card: 'Debit card',
  credit_card: 'Credit card', bank_transfer: 'Bank transfer', card: 'Card', netbanking: 'Net banking', wallet: 'Wallet', other_gateway: 'Online payment',
  due: 'Due Amount', other: 'Other'
};

@Component({
  selector: 'app-dashboard',
  standalone: true,
  providers: [LiveTablesRealtimeService],
  imports: [OperationsHeaderComponent, CurrencyPipe, RouterLink, ReadinessSummaryComponent, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./dashboard.component.css', './dashboard-actions.css'],
  templateUrl: './dashboard.component.html'
})
export class DashboardComponent {
  readonly tenant = inject(TenantService);
  private readonly outlet = inject(OutletSelectionService);
  private readonly http = inject(HttpClient, { optional: true });
  private readonly permissions = inject(PermissionService);
  private readonly revision = signal(0);
  readonly owner = computed(() => this.tenant.activeTenant()?.role === 'owner');
  readonly selection = computed(() => {
    const outlet = this.outlet.selected();
    return outlet?.tenantId === this.tenant.activeTenantId() ? outlet : null;
  });
  readonly switching = computed(() => !!this.outlet.loading?.() ||
    (!!this.outlet.selected() && !this.selection()));
  readonly canRead = computed(() => this.permissions.hasAllPermissions([
    'tenant:read', 'reports:read', 'billing:read'
  ]));
  readonly access = DESK_ACCESS;
  readonly posAccess = POS_ACCESS;
  readonly canSetup = computed(() => this.owner() && this.can(DESK_ACCESS.setup));
  readonly summary = signal<DashboardSummary | null>(null);
  private shownTenant: string | null = null;
  private readonly readyAlerts = inject(ReadyAlertsService);
  /** Ticks every minute so "waiting over 20 minutes" stays current between refreshes. */
  private readonly clock = signal(Date.now());
  readonly alerts = computed(() => todayAlerts(this.summary(), this.readyAlerts.readyCount(), this.clock())
    .filter(alert => this.can(alert.link === '/inventory' ? DESK_ACCESS.inventory : DESK_ACCESS.kitchen)));
  readonly collectedMinor = computed(() =>
    this.summary()?.tenderMix.reduce((sum, entry) => sum + entry.amountMinor, 0) ?? 0
  );
  readonly checklistOpen = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');

  private readonly realtime=inject(LiveTablesRealtimeService);
  private readonly auth=inject(AuthService);
  constructor() {
    const tick = inject(NgZone).runOutsideAngular(() => setInterval(() => this.clock.set(Date.now()), 60000));
    inject(DestroyRef).onDestroy(() => clearInterval(tick));
    effect(cleanup=>{
      const tenant=this.tenant.activeTenantId(), outlet=this.selection()?.id, user=this.auth.user()?.id;
      if(!tenant || !outlet || !user || !this.canRead())return;
      let pending:ReturnType<typeof setTimeout>|undefined;
      const update=()=>{
        clearTimeout(pending);
        pending=setTimeout(()=>this.refresh(),300);
      };
      const stop=this.realtime.connect(tenant,outlet,user,update,update,update,update);
      cleanup(()=>{stop();clearTimeout(pending);});
    });
    effect(onCleanup => {
      this.revision();
      const tenantId = this.tenant.activeTenantId();
      const outletId = this.selection()?.id ?? null;
      // A refresh for the same outlet keeps today's figures on screen until the new ones arrive.
      const shown = untracked(() => this.summary());
      if (!shown || shown.outletId !== outletId || !tenantId || tenantId !== this.shownTenant) this.summary.set(null);
      this.shownTenant = tenantId;
      this.error.set('');
      this.loading.set(false);
      if (!tenantId || !outletId || !this.http || this.switching() || !this.canRead()) return;

      const headers: Record<string, string> = { 'X-Tenant-Id': tenantId };
      if (outletId) headers['X-Outlet-Id'] = outletId;
      this.loading.set(true);
      const request = untracked(() => this.http!.get<DashboardSummary>(
        `${environment.apiBaseUrl}/tenants/current/dashboard/summary`, { headers }
      ).subscribe({
        next: data => {
          this.loading.set(false);
          if (data.outletId !== outletId) {
            this.error.set('The outlet changed. Refresh to load the current figures.');
            return;
          }
          this.summary.set(data);
        },
        error: (error: HttpErrorResponse) => {
          this.loading.set(false);
          this.error.set(error.status === 403
            ? 'You no longer have access to this report. Check your outlet or contact your manager.'
            : error.status === 0 ? 'Cannot reach the server. Check your connection and try again.'
            : 'The server could not load the overview (HTTP ' + error.status + '). Try again shortly.');
        }
      }));
      onCleanup(() => request.unsubscribe());
    });
  }

  can(...permissions: Permission[]): boolean {
    return this.permissions.hasAllPermissions(permissions);
  }

  refresh(): void {
    this.revision.update(value => value + 1);
  }

  tenderLabel(method: string): string {
    return TENDER_LABELS[method] ?? method;
  }

  formatHour(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  barWidth(revenueMinor: number): number {
    const points = this.summary()?.hourlyPace ?? [];
    const max = Math.max(...points.map(p => p.revenueMinor), 1);
    return Math.max(0, Math.round((revenueMinor / max) * 100));
  }
}

export const SLOW_ORDER_MINUTES = 20;
export interface TodayAlert { key: string; tone: 'success' | 'warning' | 'danger'; title: string; detail: string; link: string; action: string; }

/** Turns today's figures into the short "needs attention" list at the top of Today. */
export function todayAlerts(summary: Pick<DashboardSummary, 'liveTickets' | 'lowStockCount'> | null, liveReady: number | null, now: number): TodayAlert[] {
  if (!summary) return [];
  const alerts: TodayAlert[] = [];
  const tickets = summary.liveTickets ?? [];
  const ready = tickets.filter(t => t.kitchenStatus === 'ready');
  const readyCount = liveReady ?? ready.length;
  if (readyCount > 0) {
    const tables = tableList(ready.map(t => t.tableLabel));
    alerts.push({ key: 'ready', tone: 'success', title: `${readyCount} ${readyCount === 1 ? 'order' : 'orders'} ready to serve`,
      detail: tables || 'Waiting at the pass', link: '/kitchen', action: 'Open kitchen' });
  }
  const slow = tickets.filter(t => (t.kitchenStatus === 'queued' || t.kitchenStatus === 'preparing') &&
    now - Date.parse(t.createdAt) > SLOW_ORDER_MINUTES * 60000);
  if (slow.length) {
    alerts.push({ key: 'slow', tone: 'danger', title: `${slow.length} ${slow.length === 1 ? 'order' : 'orders'} waiting over ${SLOW_ORDER_MINUTES} min`,
      detail: tableList(slow.map(t => t.tableLabel)) || 'Check the kitchen board', link: '/kitchen', action: 'Check kitchen' });
  }
  if (summary.lowStockCount > 0) {
    alerts.push({ key: 'stock', tone: 'warning', title: `${summary.lowStockCount} ${summary.lowStockCount === 1 ? 'item' : 'items'} low on stock`,
      detail: 'Restock before the next rush', link: '/inventory', action: 'Open inventory' });
  }
  return alerts;
}

function tableList(labels: string[]): string {
  const named = labels.filter(Boolean);
  if (!named.length) return '';
  const shown = named.slice(0, 3).join(', ') + (named.length > 3 ? ` and ${named.length - 3} more` : '');
  return (named.length === 1 ? 'Table ' : 'Tables ') + shown;
}
