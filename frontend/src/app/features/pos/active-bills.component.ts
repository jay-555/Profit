import { CurrencyPipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, firstValueFrom, map, of, startWith, switchMap, timer } from 'rxjs';
import { ActiveBill, ActiveBillPage, OrderDetails, OrderHeader, OrderScope } from '../../core/models/order.models';
import { KitchenTicket } from '../orders/kot-dispatch.component';
import { OrdersService } from '../../core/tenant/orders.service';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { PermissionService } from '../../core/auth/permission.service';

const statuses: Record<string,string> = {
  draft: 'Draft', 'awaiting-kitchen': 'Awaiting kitchen', 'in-kitchen': 'In kitchen',
  ready: 'Ready', served: 'Served', 'payment-due': 'To collect', 'partially-paid': 'Partially paid',
  paid: 'Paid', billing: 'Billing started'
};

@Component({
  selector: 'app-active-bills',
  standalone: true,
  imports: [CurrencyPipe, RouterLink],
  templateUrl: './active-bills.component.html',
  styleUrl: './active-bills.component.css'
})
export class ActiveBillsComponent {
  readonly scope = input.required<OrderScope>();
  readonly canReadBilling = input(false);
  readonly canFindCustomers = input(false);
  readonly canManageTables = input(false);
  readonly canCheckout = input(false);
  private readonly orders = inject(OrdersService);
  private readonly floor = inject(LiveTablesService);
  private readonly router = inject(Router);
  private readonly permissions = inject(PermissionService);
  readonly query = signal('');
  readonly paymentDue = signal(false);
  readonly typeFilter = signal<'all' | 'dine-in' | 'takeaway' | 'delivery'>('all');
  readonly selectedId = signal<string | null>(null);
  readonly panelError = signal('');
  readonly panelBusy = signal(false);
  readonly rounds = signal<{order: OrderHeader; details: OrderDetails | null}[]>([]);
  readonly tables = signal<LiveTable[]>([]);
  readonly coupon = signal('');
  readonly couponNotice = signal('');
  readonly audit = signal<string[]>([]);
  readonly tickets = signal<KitchenTicket[]>([]);
  readonly roundTickets = signal<Record<string, KitchenTicket[]>>({});
  readonly customerPhone = signal('');
  readonly panelTool = signal<'move' | 'merge' | 'coupon' | null>(null);
  readonly canEditCustomer = computed(() => this.permissions.hasAllPermissions(['guests:read', 'guests:manage']));
  private readonly cursors = signal<(string | null)[]>([null]);
  private readonly revision = signal(0);
  readonly canCancel = computed(() => this.permissions.hasPermission('orders:cancel'));
  readonly canCheckoutBill = computed(() => this.permissions.hasPermission('billing:checkout'));
  readonly canServe = computed(() => this.permissions.hasPermission('kot:update_status'));
  private panelGeneration = 0;
  constructor(){
    effect(() => {
      const row = this.selected();
      untracked(() => { if (row) void this.loadPanel(row); else { this.panelGeneration++; this.rounds.set([]); this.customerPhone.set(''); } });
    });
  }
  private readonly request = computed(() => ({
    scope: this.scope(), query: this.query().trim(), due: this.canReadBilling() && this.paymentDue(),
    cursor: this.cursors().at(-1) ?? null, revision: this.revision()
  }));
  private readonly response = toSignal(toObservable(this.request).pipe(switchMap(request => timer(request.query ? 200 : 0).pipe(
    switchMap(() => this.orders.activeBills(request.scope, request.query, request.due, request.cursor)),
    map((page: ActiveBillPage) => {
      if (!Array.isArray(page?.rows) || (page.nextCursor !== null && typeof page.nextCursor !== 'string'))
        throw new Error('Invalid active bills response');
      return {request, page, failed: false};
    }),
    catchError(() => of({request, page: null, failed: true})),
    startWith({request, page: null, failed: false})
  ))));
  readonly current = computed(() => {
    const result = this.response();
    return result?.request === this.request() ? result : null;
  });
  readonly visibleRows = computed(() => {
    const rows = this.current()?.page?.rows ?? [];
    const type = this.typeFilter();
    return type === 'all' ? rows : rows.filter(row => row.type === type);
  });
  readonly selected = computed(() => this.visibleRows().find(row => row.id === this.selectedId()) ?? this.visibleRows()[0] ?? null);
  readonly canGoBack = computed(() => this.cursors().length > 1);
  readonly hasDraft = computed(() => this.rounds().some(round => round.order.status === 'draft'));
  readonly panelSubtotal = computed(() => this.rounds().reduce((sum, round) => sum + (round.details?.subtotal ?? 0), 0));

  search(query: string) { this.cursors.set([null]); this.query.set(query); }
  filter(due: boolean) { this.cursors.set([null]); this.paymentDue.set(due); }
  filterType(type: 'all' | 'dine-in' | 'takeaway' | 'delivery') { this.typeFilter.set(type); }
  refresh() { this.cursors.set([null]); this.revision.update(value => value + 1); }
  next() {
    const cursor = this.current()?.page?.nextCursor;
    if (cursor) this.cursors.update(pages => [...pages, cursor]);
  }
  previous() { if (this.canGoBack()) this.cursors.update(pages => pages.slice(0, -1)); }
  label(status: string) { return statuses[status] ?? 'Open'; }
  paymentAction(row: ActiveBill) {
    return this.canReadBilling() && (row.status === 'payment-due' || row.status === 'partially-paid');
  }
  place(row: ActiveBill) {
    return row.type === 'delivery' ? (row.tables || 'Delivery') : row.type === 'takeaway' ? (row.tables || 'Takeaway') : (row.tables || 'Dine-in');
  }
  panelPlace(row: ActiveBill) {
    if (row.type === 'delivery') return row.tables || 'Delivery';
    if (row.type === 'takeaway') return row.tables || 'Takeaway';
    const table = row.tables?.trim();
    if (!table) return 'Dine-in';
    return /^table\b/i.test(table) ? table : `Table ${table}`;
  }
  guestLine(row: ActiveBill) {
    return [row.customerName || 'Walk-in', this.customerPhone()].filter(Boolean).join(' · ');
  }
  tone(status: string) {
    if (status === 'served' || status === 'paid') return 'served';
    if (status === 'ready') return 'ready';
    if (status === 'payment-due' || status === 'partially-paid' || status === 'billing') return 'bill';
    return 'prep';
  }
  roundLabel(round: {order: OrderHeader}, index: number) {
    if (round.order.status === 'draft') return 'Not sent';
    const kot = this.rounds().slice(0, index + 1).filter(item => item.order.status !== 'draft').length;
    return `KOT ${kot}`;
  }
  lineStatus(round: {order: OrderHeader}) {
    if (round.order.status === 'draft') return 'Not sent';
    const tickets = this.roundTickets()[round.order.id] ?? [];
    if (!tickets.length) return 'Sent';
    if (tickets.every(ticket => ticket.status === 'served')) return 'Served';
    if (tickets.every(ticket => ticket.status === 'ready' || ticket.status === 'served')) return 'Ready';
    return 'Cooking';
  }
  lineTone(round: {order: OrderHeader}) {
    const status = this.lineStatus(round);
    if (status === 'Served') return 'served';
    if (status === 'Ready') return 'ready';
    return 'prep';
  }
  canCancelLine(round: {order: OrderHeader}) {
    if (round.order.status === 'draft') return this.canCancel();
    return this.canCancel() || !!this.selected()?.invoiceNumber;
  }
  toggleTool(tool: 'move' | 'merge' | 'coupon') {
    this.panelTool.update(current => current === tool ? null : tool);
  }

  async select(row: ActiveBill) {
    this.selectedId.set(row.id);
    await this.loadPanel(row);
  }
  async loadPanel(row = this.selected()) {
    if (!row) { this.panelGeneration++; this.rounds.set([]); this.customerPhone.set(''); return; }
    const generation = ++this.panelGeneration;
    this.panelBusy.set(true); this.panelError.set(''); this.audit.set([]); this.customerPhone.set('');
    this.panelTool.set(null); this.rounds.set([]); this.tickets.set([]); this.roundTickets.set({});
    try {
      const page = await firstValueFrom(this.orders.list(this.scope(), row.sessionId, 0, 50));
      const rounds = [];
      for (const order of page.orders.filter(item => item.status !== 'cancelled')) {
        const details = await firstValueFrom(this.orders.details(this.scope(), order.id)).catch(() => null);
        rounds.push({ order, details });
      }
      if (generation !== this.panelGeneration) return;
      this.rounds.set(rounds);
      const ticketsByOrder: Record<string, KitchenTicket[]> = {};
      if (this.permissions.hasPermission('kot:read')) {
        for (const round of rounds.filter(item => item.order.status === 'confirmed')) {
          const kitchen = await firstValueFrom(this.orders.kitchenTickets(this.scope(), round.order.id)).catch(() => []);
          ticketsByOrder[round.order.id] = Array.isArray(kitchen) ? kitchen as KitchenTicket[] : [];
        }
      }
      if (generation !== this.panelGeneration) return;
      this.roundTickets.set(ticketsByOrder);
      this.tickets.set(Object.values(ticketsByOrder).flat());
      const latest = rounds.find(round => round.order.status === 'confirmed' || round.order.status === 'draft');
      if (latest) {
        const events = await firstValueFrom(this.orders.events(this.scope(), latest.order.id)).catch(() => null);
        if (generation !== this.panelGeneration) return;
        this.audit.set(events?.events.slice(0, 8).map(event => event.eventType) ?? []);
      }
      if (this.canFindCustomers()) {
        const linked = await firstValueFrom(this.floor.readSessionCustomer(this.scope(), row.sessionId)).catch(() => null);
        if (generation !== this.panelGeneration) return;
        this.customerPhone.set(linked?.customer?.phone ?? '');
      }
      if (row.type === 'dine-in') {
        const floor = await firstValueFrom(this.floor.get(this.scope().tenantId, this.scope().outletId)).catch(() => []);
        if (generation !== this.panelGeneration) return;
        this.tables.set(Array.isArray(floor) ? floor : []);
      }
    } catch {
      if (generation !== this.panelGeneration) return;
      this.panelError.set('Bill details could not be loaded. Refresh bills and retry.');
      this.rounds.set([]);
      this.tickets.set([]);
      this.roundTickets.set({});
    } finally {
      if (generation === this.panelGeneration) this.panelBusy.set(false);
    }
  }
  async cancelLine(round: {order: OrderHeader}) {
    if (!this.canCancelLine(round)) return;
    await this.openSection(this.selected()?.invoiceNumber ? 'billing' : 'cart');
  }
  async openSection(section: 'cart' | 'billing') {
    const row = this.selected();
    if (!row) return;
    if (section === 'billing' && this.hasDraft()) {
      this.panelError.set('Send or discard unsent items before settling this bill.');
      return;
    }
    await this.router.navigate(['/ticket/session', row.sessionId], {
      queryParams: section === 'billing' ? { outlet: this.scope().outletId, bill: 1 } : { outlet: this.scope().outletId }
    });
  }
  async applyCoupon() {
    const code = this.coupon().trim();
    this.couponNotice.set('');
    if (!this.canCheckoutBill()) {
      this.couponNotice.set('Ask a manager to apply a discount.');
      return;
    }
    if (code.length < 2) {
      this.couponNotice.set('Enter a coupon code.');
      return;
    }
    try {
      const offer = await firstValueFrom(this.orders.coupon(this.scope(), code));
      const subtotalMinor = this.rounds().reduce((sum, round) => sum + Math.round((round.details?.subtotal ?? 0) * 100), 0);
      if (offer.minSubtotalMinor > subtotalMinor) {
        this.couponNotice.set('This bill is below the coupon minimum.');
        return;
      }
      this.couponNotice.set(`Coupon ${offer.code} is ready. Opening the bill to preview the discounted total.`);
      const row = this.selected();
      if (row) await this.router.navigate(['/ticket/session', row.sessionId], {
        queryParams: { outlet: this.scope().outletId, bill: 1, coupon: offer.code }
      });
    } catch (error) {
      const detail = error && typeof error === 'object' && 'error' in error ? (error as { error?: { detail?: string; code?: string } }).error : null;
      if (detail?.code === 'coupon_inactive' || detail?.detail === 'This coupon is no longer active.')
        this.couponNotice.set('This coupon is no longer active.');
      else if (detail?.detail) this.couponNotice.set(detail.detail);
      else this.couponNotice.set('Coupon code was not found for this outlet.');
    }
  }
  async moveSelected(destinationId: string) {
    const row = this.selected();
    const source = this.tables().find(table => table.sessionId === row?.sessionId && table.status === 'occupied');
    const destination = this.tables().find(table => table.tableId === destinationId && table.status === 'available');
    if (!row || row.type !== 'dine-in' || !source || !destination || !this.canManageTables()) return;
    this.panelBusy.set(true);
    try {
      await firstValueFrom(this.floor.groupChange(this.scope().tenantId, this.scope().outletId, source, 'transfer', destination));
      this.refresh();
    } catch {
      this.panelError.set('The table could not be moved. Refresh and retry.');
    } finally {
      this.panelBusy.set(false);
    }
  }
  async mergeSelected(targetSessionId: string) {
    const row = this.selected();
    if (!row || !targetSessionId || targetSessionId === row.sessionId) return;
    this.panelBusy.set(true);
    try {
      if (row.type === 'takeaway') {
        if (!this.canManageTables()) throw new Error('denied');
        await firstValueFrom(this.orders.mergeTakeaway(this.scope(), row.sessionId, targetSessionId));
      } else {
        const source = this.tables().find(table => table.sessionId === row.sessionId && table.status === 'occupied');
        const destination = this.tables().find(table => table.sessionId === targetSessionId && table.status === 'occupied');
        if (!source || !destination || !this.canManageTables()) throw new Error('denied');
        await firstValueFrom(this.floor.groupChange(this.scope().tenantId, this.scope().outletId, source, 'merge', destination));
      }
      this.refresh();
    } catch {
      this.panelError.set('These bills could not be merged. Ask a manager if you do not have table access.');
    } finally {
      this.panelBusy.set(false);
    }
  }
  mergeTargets() {
    const row = this.selected();
    return (this.current()?.page?.rows ?? []).filter(item => item.sessionId !== row?.sessionId && item.type === row?.type);
  }
  freeTables() {
    return this.tables().filter(table => table.status === 'available');
  }
  async openCustomer() {
    const row = this.selected();
    if (!row) return;
    await this.router.navigate(['/ticket/session', row.sessionId], {
      queryParams: { outlet: this.scope().outletId }
    });
  }
  async markServed(ticket: KitchenTicket) {
    if (!this.canServe() || ticket.status !== 'ready') return;
    this.panelBusy.set(true);
    try {
      await firstValueFrom(this.orders.serveTicket(this.scope(), ticket.id, ticket.version));
      await this.loadPanel();
    } catch {
      this.panelError.set('The ticket could not be marked served. Refresh and retry.');
    } finally {
      this.panelBusy.set(false);
    }
  }
}
