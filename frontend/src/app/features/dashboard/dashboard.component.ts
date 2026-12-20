import { AuthService } from '../../core/auth/auth.service';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { CurrencyPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { environment } from '../../../environments/environment';
import { PermissionService } from '../../core/auth/permission.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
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
  credit_card: 'Credit card'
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
  readonly canRead = computed(() => this.owner() || this.permissions.hasAllPermissions([
    'tenant:read', 'reports:read', 'billing:read'
  ]));
  readonly summary = signal<DashboardSummary | null>(null);
  readonly collectedMinor = computed(() =>
    this.summary()?.tenderMix.reduce((sum, entry) => sum + entry.amountMinor, 0) ?? 0
  );
  readonly checklistOpen = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');

  private readonly realtime=inject(LiveTablesRealtimeService);
  private readonly auth=inject(AuthService);
  constructor() {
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
      this.summary.set(null);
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
