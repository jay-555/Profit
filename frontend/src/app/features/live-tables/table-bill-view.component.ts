import { CurrencyPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PermissionService } from '../../core/auth/permission.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { SendQueue } from '../ticket/send-queue';
import { TableBillComponent, TableBillScope } from '../ticket/table-bill.component';
import { pendingOnDevice } from '../ticket/pending-items';
import { CART_STORAGE } from '../ticket/ticket-cart';
import { DiningTicket, TicketKitchenTicket, TicketRound, normaliseTicket } from '../ticket/ticket.models';
import { TicketService } from '../ticket/ticket.service';

export interface BillViewTable { tableId: string; sessionId: string; label: string; areaName: string; guestCount: number | null; waiterName?: string | null; }

const KITCHEN: Record<string, string> = { not_sent: 'Not sent', queued: 'Sent to kitchen', preparing: 'Preparing', ready: 'Ready', served: 'Served' };

/**
 * The bill beside the floor. Opening it only reads. Printing and settling are the ticket's own Bill & Settle screen,
 * which is shown once staff tap Print bill, or straight away when the bill is already printed.
 */
@Component({
  selector: 'app-table-bill-view',
  standalone: true,
  imports: [CurrencyPipe, RouterLink, TableBillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'complementary', '[attr.aria-label]': "'Bill for table ' + table().label", '(document:keydown.escape)': 'onEscape()' },
  templateUrl: './table-bill-view.component.html',
  styleUrl: './table-bill-view.component.css',
})
export class TableBillViewComponent {
  readonly scope = input.required<TableBillScope>();
  readonly table = input.required<BillViewTable>();
  /** Changes whenever the floor reads the table again, so the items shown stay current. */
  readonly stamp = input<unknown>(null);
  readonly closed = output<void>();
  readonly settled = output<void>();
  private readonly bill = viewChild(TableBillComponent);

  private readonly tickets = inject(TicketService);
  private readonly orders = inject(OrdersService);
  private readonly http = inject(HttpClient);
  private readonly permissions = inject(PermissionService);
  private readonly storage = inject(CART_STORAGE);
  private readonly queue = inject(SendQueue);

  readonly ticket = signal<DiningTicket | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly totalMinor = signal<number | null>(null);
  /** True once the Bill & Settle screen is on show. It stays until the panel is closed. */
  readonly billing = signal(false);
  private readonly checked = signal(false);
  private read = 0;

  readonly canBill = computed(() => this.permissions.hasAllPermissions(['billing:read', 'billing:checkout']));
  readonly canServe = computed(() => this.permissions.hasPermission('kot:update_status'));
  readonly canOrder = computed(() => this.permissions.hasAllPermissions(['orders:read', 'menu:read']));
  readonly rounds = computed(() => this.ticket()?.rounds ?? []);
  /** Items still on this device, which a bill would leave out. */
  readonly pending = signal(0);
  readonly ready = computed(() => !!this.ticket() && this.checked());
  readonly taxMinor = computed(() => {
    const total = this.totalMinor(), t = this.ticket();
    return total === null || !t ? null : total - Math.round(t.subtotal * 100);
  });

  constructor() {
    effect(() => {
      this.stamp(); this.table(); this.scope();
      untracked(() => { if (!this.billing()) void this.load(); });
    });
  }

  kitchenLabel(status: string) { return KITCHEN[status] ?? status; }
  roundState(r: TicketRound) {
    const all = r.lines.map(l => l.kitchenStatus);
    return all.every(s => s === all[0]) ? all[0] ?? 'queued' : 'preparing';
  }
  readyTickets(r: TicketRound) { return r.kitchenTickets.filter(k => k.status === 'ready'); }

  private countPending(): number {
    return pendingOnDevice(this.storage, this.queue, this.scope(), this.table().sessionId);
  }

  async load() {
    const s = this.scope(), session = this.table().sessionId, mine = ++this.read;
    const stale = () => mine !== this.read;
    this.error.set('');
    this.pending.set(this.countPending());
    try {
      const ticket = await firstValueFrom(this.tickets.ticket(s, session).pipe(timeout(15000)));
      if (stale()) return;
      this.ticket.set(normaliseTicket(ticket));
    } catch {
      if (!stale()) this.error.set('The bill could not be loaded. Try again.');
      return;
    }
    // Legacy visits bill each order separately and have no session bill endpoint.
    if (!this.canBill() || this.ticket()?.billingMode === 'legacy') {
      this.totalMinor.set(null);
      this.checked.set(true);
      return;
    }
    const url = environment.apiBaseUrl + '/tenants/current/billing/sessions/' + encodeURIComponent(session) + '/';
    const options = { headers: { 'X-Tenant-Id': s.tenantId, 'X-Outlet-Id': s.outletId } };
    const get = <T>(path: string) => firstValueFrom(this.http.get<T>(url + path, options).pipe(timeout(15000)));
    try {
      const status = await get<{ status: string }>('bill-request');
      if (stale()) return;
      // A printed bill is only read by the billing screen, so it can be shown at once.
      if (status.status === 'issued' || status.status === 'settled') { this.billing.set(true); return; }
      const estimate = await get<{ confirmedPayableMinor: number | null; draftSubtotalMinor: number }>('estimate');
      if (stale()) return;
      this.totalMinor.set(estimate.draftSubtotalMinor > 0 ? null : estimate.confirmedPayableMinor);
    } catch {
      // Without a total the items still show; the billing screen explains what is wrong.
      if (!stale()) this.totalMinor.set(null);
    }
    this.checked.set(true);
  }

  startBilling() {
    this.pending.set(this.countPending());
    this.read++;
    this.billing.set(true);
  }

  /** After settle, Escape waits for the paid confirmation the same way Done does. */
  onEscape() {
    if (this.bill()?.justSettled()) { this.bill()!.leaveNow(); return; }
    this.closed.emit();
  }

  /** Confirmation finished: close the panel so the floor can refresh. */
  onLeave() { this.closed.emit(); }

  async serve(kot: TicketKitchenTicket) {
    if (!this.canServe() || this.busy()) return;
    this.busy.set(true); this.error.set('');
    try {
      await firstValueFrom(this.orders.serveTicket(this.scope(), kot.id, kot.version).pipe(timeout(15000)));
      await this.load();
    } catch {
      this.error.set('The KOT could not be marked served. Try again.');
    } finally { this.busy.set(false); }
  }
}
