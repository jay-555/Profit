import { CurrencyPipe } from '@angular/common';
import { playAlertTone } from '../../shared/alert-tone';
import { Component, computed, effect, inject, Injector, input, NgZone, OnDestroy, signal, untracked } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, Subject, auditTime, EMPTY, expand, firstValueFrom, map, of, reduce, take, startWith, switchMap, timeout, timer } from 'rxjs';
import { ActiveBill, ActiveBillPage, OrderDetails, OrderHeader, OrderQuote, OrderScope } from '../../core/models/order.models';
import { KitchenTicket } from '../orders/kot-dispatch.component';
import { OrdersService } from '../../core/tenant/orders.service';
import { ChannelOrder, ChannelOrdersService } from '../../core/tenant/channel-orders.service';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { PermissionService } from '../../core/auth/permission.service';
import { AuthService } from '../../core/auth/auth.service';
import { QuickBillComponent, QuickBillOrder } from '../ticket/quick-bill.component';

import { ScopedRefresh } from '../../core/tenant/scoped-refresh';
import { LiveTablesRealtimeService, RealtimeAccess } from '../../core/tenant/live-tables-realtime.service';
import { kitchenProgress } from '../live-tables/session-summary';
import { oneRowPerTable } from './older-table-rows';

const statuses: Record<string,string> = {
  empty: 'No active items', draft: 'Draft', 'awaiting-kitchen': 'Awaiting kitchen', 'in-kitchen': 'In kitchen',
  ready: 'Ready', served: 'Served', 'payment-due': 'To collect', 'partially-paid': 'Partially paid',
  paid: 'Paid', billing: 'Billing started', 'awaiting-accept': 'Waiting to accept',
  accepted: 'Accepted', 'ready_for_pickup': 'Ready for pickup'
};

type OrderStage = 'all' | 'not-sent' | 'in-kitchen' | 'ready' | 'served' | 'to-collect';
const STAGES: readonly { id: OrderStage; label: string; states: readonly string[] | null }[] = [
  { id: 'all', label: 'All active', states: null },
  { id: 'not-sent', label: 'Not sent', states: ['draft'] },
  { id: 'in-kitchen', label: 'In kitchen', states: ['awaiting-kitchen', 'in-kitchen'] },
  { id: 'ready', label: 'Ready', states: ['ready'] },
  { id: 'served', label: 'Served', states: ['served'] },
  { id: 'to-collect', label: 'To collect', states: ['payment-due', 'partially-paid'] }
];
const inStage = (row: ActiveBill, stage: OrderStage) => {
  const states = STAGES.find(item => item.id === stage)?.states;
  return !states || states.includes(row.status);
};
/** 30 orders a page: far above what one outlet has open at once. */
const MAX_PAGES = 20;

@Component({
  selector: 'app-active-bills',
  standalone: true,
  providers: [LiveTablesRealtimeService],
  imports: [CurrencyPipe, RouterLink, QuickBillComponent],
  templateUrl: './active-bills.component.html',
  styleUrl: './active-bills.component.css'
})
export class ActiveBillsComponent implements OnDestroy {
  readonly userId = input<string | null>(null);
  private readonly injector = inject(Injector);
  private readonly changes = new Subject<void>();
  private readonly pendingChange = signal(false);
  readonly scope = input.required<OrderScope>();
  readonly canReadBilling = input(false);
  readonly canFindCustomers = input(false);
  readonly canManageTables = input(false);
  readonly canCheckout = input(false);
  private readonly orders = inject(OrdersService);
  private readonly channelsApi = inject(ChannelOrdersService);
  private readonly floor = inject(LiveTablesService);
  private readonly router = inject(Router);
  private readonly permissions = inject(PermissionService);
  private readonly auth = inject(AuthService);
  private readonly zone = inject(NgZone);
  readonly query = signal('');
  /** Where an open order has got to. Counted and filtered here, over every open order. */
  readonly stage = signal<OrderStage>('all');
  readonly paymentDue = computed(() => this.canReadBilling() && this.stage() === 'to-collect');
  readonly typeFilter = signal<'all' | 'dine-in' | 'takeaway' | 'delivery' | 'swiggy' | 'zomato'>('all');
  readonly channelOrders = signal<ChannelOrder[]>([]);
  readonly channelAlert = signal('');
  readonly channelError = signal('');
  readonly channelBusy = signal(false);
  readonly menuChoices = signal<{ id: string; name: string }[]>([]);
  readonly simulatedFeed = signal(false);
  private seenReceived = new Set<string>();
  private channelsReady = false;
  private readonly access = inject(RealtimeAccess);
  private readonly channelReads = new ScopedRefresh();
  private readonly channelScope = computed(() => ({
    user: this.userId(), tenant: this.scope().tenantId, outlet: this.scope().outletId
  }), { equal: (a, b) => a.user === b.user && a.tenant === b.tenant && a.outlet === b.outlet });
  readonly channelWarning = signal('');
  private destroyed = false;
  private readonly onVisible = () => {
    if (!document.hidden && !this.userId()) void this.loadChannels();
  };
  readonly selectedId = signal<string | null>(null);
  readonly panelError = signal('');
  readonly panelBusy = signal(false);
  readonly rounds = signal<{order: OrderHeader; details: OrderDetails | null; kot: number}[]>([]);
  /** What the selected order owes with tax. Null when it cannot be worked out, so the total before tax is shown and named as such. */
  readonly quote = signal<OrderQuote | null>(null);
  readonly tables = signal<LiveTable[]>([]);
  readonly coupon = signal('');
  readonly couponNotice = signal('');
  readonly audit = signal<string[]>([]);
  readonly tickets = signal<KitchenTicket[]>([]);
  readonly roundTickets = signal<Record<string, KitchenTicket[]>>({});
  readonly customerPhone = signal('');
  readonly panelTool = signal<'move' | 'merge' | 'coupon' | null>(null);
  readonly canEditCustomer = computed(() => this.permissions.hasAllPermissions(['guests:read', 'guests:manage']));
  private readonly revision = signal(0);
  readonly canCancel = computed(() => this.permissions.hasPermission('orders:cancel'));
  readonly canCheckoutBill = computed(() => this.permissions.hasPermission('billing:checkout'));
  readonly canServe = computed(() => this.permissions.hasPermission('kot:update_status'));
  readonly canHandleChannel = computed(() => this.permissions.hasPermission('orders:create'));
  private panelGeneration = 0;
  constructor(){
    effect(cleanup => {
      const scope = this.scope(), user = this.userId();
      if (!user) return;
      const invalidate = () => {
        if (this.scope() === scope && this.userId() === user) this.pendingChange.set(true);
      };
      const live = this.injector.get(LiveTablesRealtimeService);
      const refreshChannels = () => {
        if (this.scope() !== scope || this.userId() !== user) return;
        invalidate();
        if (!document.hidden) void this.loadChannels();
      };
      const stop = untracked(() => live.connect(scope.tenantId, scope.outletId, user,
        refreshChannels, refreshChannels, invalidate, invalidate));
      cleanup(() => { stop(); this.pendingChange.set(false); });
    });
    effect(() => {
      if (!this.pendingChange() || this.panelBusy() || this.channelBusy()) return;
      this.pendingChange.set(false);
      this.changes.next();
    });
    let previous: ActiveBill | null = null;
    effect(() => {
      const row = this.selected();
      const same = !!row && previous?.id === row.id && previous.sessionId === row.sessionId;
      const unchanged = same && JSON.stringify(previous) === JSON.stringify(row);
      previous = row;
      if (!unchanged) untracked(() => void this.loadPanel(row, same));
    });
    effect(() => {
      this.channelScope();
      untracked(() => {
        this.channelReads.reset();
        this.seenReceived.clear();
        this.channelsReady = false;
        this.channelBusy.set(false);
        this.channelOrders.set([]);
        this.simulatedFeed.set(false);
        this.channelAlert.set('');
        this.channelWarning.set('');
        this.channelError.set('');
        this.menuChoices.set([]);
        void this.loadChannels();
      });
    });
    document.addEventListener('visibilitychange', this.onVisible);
    effect(cleanup => {
      // External feeds can change without a local order event.
      const delay = this.access.online() ? 30_000 : 4_000;
      const poll = this.zone.runOutsideAngular(() => setInterval(() => {
        if (!document.hidden) this.zone.run(() => void this.loadChannels());
      }, delay));
      cleanup(() => clearInterval(poll));
    });
  }
  ngOnDestroy() {
    this.panelGeneration++;
    this.changes.complete();
    this.destroyed = true;
    this.channelReads.reset();
    document.removeEventListener('visibilitychange', this.onVisible);
  }
  private readonly request = computed(() => ({
    scope: this.scope(), query: this.query().trim(), revision: this.revision()
  }));
  private readonly response = toSignal(toObservable(this.request).pipe(switchMap(request => timer(request.query ? 200 : 0).pipe(
    switchMap(() => this.changes.pipe(
      auditTime(100), startWith(undefined),
      switchMap(() => this.wholeTables(request.scope, request.query).pipe(
        catchError(() => of(null))
      ))
    )),
    map((page: ActiveBillPage | null) => {
      if (!page) return {request, page: null, failed: true};
      if (!Array.isArray(page.rows) || (page.nextCursor !== null && typeof page.nextCursor !== 'string'))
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
  /** The list as the server pages it, read to the end so the counts and filters miss nothing. */
  private allOpen(scope: OrderScope, query: string) {
    const read = (cursor: string | null) => this.orders.activeBills(scope, query, false, cursor).pipe(map(page => {
      if (!page || !Array.isArray(page.rows) || (page.nextCursor !== null && typeof page.nextCursor !== 'string'))
        throw new Error('Invalid active bills response');
      return page;
    }));
    return read(null).pipe(
      expand(page => page.nextCursor ? read(page.nextCursor) : EMPTY),
      take(MAX_PAGES),
      reduce((all, page): ActiveBillPage => ({ rows: [...all.rows, ...page.rows], nextCursor: page.nextCursor }),
        { rows: [], nextCursor: null } as ActiveBillPage)
    );
  }
  /** A search by order number finds one KOT of an older table. Its other KOTs are read too, or the table would look cheaper than it is. */
  private wholeTables(scope: OrderScope, query: string) {
    return this.allOpen(scope, query).pipe(switchMap(found => {
      if (!query || !found.rows.some(row => !row.consolidated)) return of(found);
      const visits = new Set(found.rows.map(row => row.sessionId));
      return this.allOpen(scope, '').pipe(map(all => ({ ...found, rows: all.rows.filter(row => visits.has(row.sessionId)) })));
    }));
  }
  private readonly typedRows = computed(() => {
    const bills = oneRowPerTable(this.current()?.page?.rows ?? []);
    const channels = this.channelOrders();
    const bySession = new Map(channels.filter(order => order.sessionId).map(order => [order.sessionId!, order]));
    const pending = channels.filter(order => order.status === 'received').map(order => this.pendingRow(order));
    const annotated = bills.map(row => {
      const match = bySession.get(row.sessionId);
      return match ? { ...row, channel: match.channel, externalOrderId: match.externalOrderId, channelStatus: match.status, channelOrderId: match.id, unmappedCount: match.unmappedCount } : row;
    });
    const rows = [...pending, ...annotated];
    const type = this.typeFilter();
    if (type === 'all') return rows;
    if (type === 'swiggy' || type === 'zomato') return rows.filter(row => row.channel === type);
    return rows.filter(row => row.type === type);
  });
  readonly stages = computed(() => {
    const rows = this.typedRows();
    return STAGES.filter(stage => stage.id !== 'to-collect' || this.canReadBilling())
      .map(stage => ({ ...stage, count: rows.filter(row => inStage(row, stage.id)).length }));
  });
  readonly visibleRows = computed(() => {
    const stage = this.paymentDue() ? 'to-collect' : this.stage() === 'to-collect' ? 'all' : this.stage();
    return this.typedRows().filter(row => inStage(row, stage));
  });
  /** An accepted Swiggy or Zomato order becomes a bill row with a new id, so it is found by the channel's too. */
  readonly selected = computed(() => this.visibleRows().find(row => row.id === this.selectedId() || row.channelOrderId === this.selectedId()) ?? null);
  /** Only true past the page limit, which no outlet should reach. */
  readonly cutShort = computed(() => !!this.current()?.page?.nextCursor);
  readonly hasDraft = computed(() => this.rounds().some(round => round.order.status === 'draft'));
  readonly panelSubtotal = computed(() => this.rounds().reduce((sum, round) => sum + (round.details?.subtotal ?? 0), 0));

  search(query: string) { this.query.set(query); }
  filter(due: boolean) { this.stage.set(due ? 'to-collect' : 'all'); }
  closePanel() { this.selectedId.set(null); }
  filterType(type: 'all' | 'dine-in' | 'takeaway' | 'delivery' | 'swiggy' | 'zomato') { this.typeFilter.set(type); }
  refresh() { this.revision.update(value => value + 1); void this.loadChannels(); }
  channelLabel(channel: string | null | undefined) { return channel === 'zomato' ? 'Zomato' : channel === 'swiggy' ? 'Swiggy' : ''; }
  pendingRow(order: ChannelOrder): ActiveBill {
    return {
      id: order.id, sessionId: order.sessionId ?? '', orderId: order.id, orderNumber: order.externalOrderId,
      invoiceNumber: null, tables: this.channelLabel(order.channel), customerName: order.customerName, type: 'delivery',
      status: 'awaiting-accept', amount: order.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) || null,
      amountKind: 'estimate', updatedAt: order.receivedAt, consolidated: true, channel: order.channel,
      externalOrderId: order.externalOrderId, channelStatus: order.status, channelOrderId: order.id, unmappedCount: order.unmappedCount
    };
  }
  selectedChannel() {
    const row = this.selected();
    return this.channelOrders().find(order => order.id === row?.channelOrderId || order.id === row?.id) ?? null;
  }
  loadChannels(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    const key = this.channelScope();
    return this.channelReads.run(current => this.readChannels(() => current() && key === this.channelScope()));
  }

  private async readChannels(current: () => boolean) {
    try {
      const list = await firstValueFrom(this.channelsApi.list(this.scope()).pipe(timeout(15_000)));
      if (!current()) return;
      if (!Array.isArray(list?.orders)) throw new Error('Invalid channel response');
      const orders = list.orders;
      const incoming = orders.filter(order => order.status === 'received');
      const fresh = incoming.filter(order => !this.seenReceived.has(order.id));
      if (this.channelsReady && fresh.length) {
        const first = fresh[0];
        this.channelAlert.set(`New ${this.channelLabel(first.channel)} order ${first.externalOrderId}`);
        this.playAlert();
      }
      incoming.forEach(order => this.seenReceived.add(order.id));
      this.channelsReady = true;
      this.channelOrders.set(orders);
      this.simulatedFeed.set(!!list?.simulatedFeed);
      this.channelWarning.set('');
    } catch (error) {
      if (!current()) return;
      const status = (error as { status?: number })?.status;
      if (status === 401 || status === 403) {
        this.channelOrders.set([]);
        this.channelAlert.set('');
        this.simulatedFeed.set(false);
        this.channelWarning.set('Channel access changed. Check your outlet and permissions.');
        return;
      }
      this.channelWarning.set(this.channelsReady
        ? 'Channel orders may be out of date. Retrying automatically.'
        : 'Could not load channel orders. Retrying automatically.');
    }
  }
  playAlert() { playAlertTone(); }
  private async channelAction(
    send: () => Promise<unknown>, message: string, decision?: 'accept' | 'reject'
  ): Promise<void> {
    if (!this.canHandleChannel() || this.channelBusy() || this.channelWarning()) return;
    const scope = this.channelScope();
    const current = () => !this.destroyed && this.channelScope() === scope;
    this.channelBusy.set(true);
    this.channelError.set('');
    try {
      await send();
      if (!current()) return;
      if (decision) this.channelAlert.set('');
      await this.loadChannels();
      if (current() && decision === 'accept') this.revision.update(value => value + 1);
    } catch (error) {
      if (!current()) return;
      const detail = decision === 'accept' ? (error as { error?: { detail?: string } })?.error?.detail : null;
      this.channelError.set(detail || message);
    } finally {
      if (current()) this.channelBusy.set(false);
    }
  }

  async simulate(channel: 'swiggy' | 'zomato') {
    await this.channelAction(() => firstValueFrom(this.channelsApi.simulate(this.scope(), channel, true)),
      'The sample aggregator order could not be received.');
  }
  async acceptChannel() {
    const order = this.selectedChannel();
    if (order) await this.channelAction(() => firstValueFrom(this.channelsApi.accept(this.scope(), order.id)),
      'The aggregator order could not be accepted.', 'accept');
  }
  async rejectChannel() {
    const order = this.selectedChannel();
    if (order) await this.channelAction(() => firstValueFrom(this.channelsApi.reject(this.scope(), order.id)),
      'The aggregator order could not be rejected.', 'reject');
  }
  async readyChannel() {
    const order = this.selectedChannel();
    if (order) await this.channelAction(() => firstValueFrom(this.channelsApi.ready(this.scope(), order.id)),
      'The aggregator order could not be marked ready for pickup.');
  }
  async mapChannelItem(itemId: string, menuItemId: string) {
    const order = this.selectedChannel();
    if (order && menuItemId) await this.channelAction(
      () => firstValueFrom(this.channelsApi.mapItem(this.scope(), order.id, itemId, menuItemId)),
      'The item could not be mapped to a menu dish.');
  }
  async loadMenuChoices() {
    if (this.menuChoices().length) return;
    const key = this.channelScope();
    try {
      const items = await firstValueFrom(this.channelsApi.menuItems(this.scope()));
      if (this.destroyed || key !== this.channelScope()) return;
      this.menuChoices.set((Array.isArray(items) ? items : []).filter(item => !item.archivedAt && item.isAvailable !== false).map(item => ({ id: item.id, name: item.name })));
    } catch { if (key === this.channelScope()) this.menuChoices.set([]); }
  }
  progress(row: ActiveBill) {
    // Older APIs combined ready and served. Only an explicitly served row is unambiguous.
    if (row.servedCount == null) return row.status === 'served' && row.sentCount ? row.sentCount + ' served' : '';
    return kitchenProgress(row.sentCount, row.readyCount, row.servedCount, row.missingTicket);
  }
  label(status: string) { return statuses[status] ?? 'Open'; }
  paymentAction(row: ActiveBill) {
    return this.canReadBilling() && (row.status === 'payment-due' || row.status === 'partially-paid');
  }
  place(row: ActiveBill) {
    if (row.channel) return this.channelLabel(row.channel);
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
  /** The number printed on the KOT and shown on the order screen. */
  roundLabel(round: {order: OrderHeader; kot: number}) {
    return round.order.status === 'draft' ? 'Not sent' : `KOT ${round.kot}`;
  }
  /** An issued bill already has its amount. Before that, the amount with tax, or without it when the server cannot say. */
  readonly panelTotal = computed(() => {
    const row = this.selected(), quote = this.quote();
    if (!row || row.amount === null) return null;
    if (row.amountKind === 'due') return { amount: row.amount, label: row.paymentPending ? 'Balance due' : 'To collect' };
    if (quote) return { amount: quote.totalMinor / 100, label: 'Total' };
    // Some KOTs of an older table already have a bill with tax and some do not, so the sum is neither.
    return { amount: row.amount, label: this.billed(row) ? 'Estimate' : 'Total before tax' };
  });
  roundStatus(round: {order: OrderHeader; details: OrderDetails | null}) {
    if (round.order.status === 'draft') return 'Not sent';
    if (round.details && !round.details.items.length) return 'No active items';
    const tickets = this.roundTickets()[round.order.id] ?? [];
    if (!tickets.length) return 'Sent';
    const ready = tickets.filter(ticket => ticket.status === 'ready').length;
    const served = tickets.filter(ticket => ticket.status === 'served').length;
    if (served === tickets.length) return 'Served';
    if (ready === tickets.length) return 'Ready';
    return kitchenProgress(tickets.length, ready, served);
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
  async loadPanel(row = this.selected(), background = false) {
    if (!row) {
      this.panelGeneration++; this.panelBusy.set(false); this.rounds.set([]); this.customerPhone.set('');
      this.tickets.set([]); this.roundTickets.set({}); this.panelTool.set(null); this.quote.set(null); return;
    }
    if (row.status === 'awaiting-accept') {
      this.panelGeneration++; this.rounds.set([]); this.quote.set(null); this.customerPhone.set(this.selectedChannel()?.customerPhone ?? '');
      await this.loadMenuChoices();
      return;
    }
    const generation = ++this.panelGeneration;
    this.panelError.set('');
    if (!background) {
      this.panelBusy.set(true); this.audit.set([]); this.customerPhone.set('');
      this.panelTool.set(null); this.rounds.set([]); this.tickets.set([]); this.roundTickets.set({}); this.quote.set(null);
    }
    try {
      const page = await firstValueFrom(this.orders.list(this.scope(), row.sessionId, 0, 50));
      const rounds = [];
      let sent = 0;
      // The server lists the newest first. KOTs are numbered from the first one sent, and a cancelled KOT keeps its number.
      for (const order of [...page.orders].reverse()) {
        const kot = order.status === 'draft' ? 0 : ++sent;
        if (order.status === 'cancelled') continue;
        const details = await firstValueFrom(this.orders.details(this.scope(), order.id)).catch(() => null);
        rounds.push({ order, details, kot });
      }
      const quote = await this.askTotal(row);
      if (generation !== this.panelGeneration) return;
      this.rounds.set(rounds);
      this.quote.set(quote);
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
      const latest = [...rounds].reverse().find(round => round.order.status === 'confirmed' || round.order.status === 'draft');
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
      this.quote.set(null);
      this.tickets.set([]);
      this.roundTickets.set({});
    } finally {
      if (generation === this.panelGeneration) this.panelBusy.set(false);
    }
  }
  private billed(row: ActiveBill) { return row.status === 'partially-paid' || row.status === 'payment-due' || row.status === 'billing'; }
  /** Only before a bill is made: a quote knows nothing of discounts or payments. */
  private async askTotal(row: ActiveBill) {
    if (row.amountKind !== 'estimate' || this.billed(row) || !this.canReadBilling() || !this.canCheckoutBill()) return null;
    const quote = await firstValueFrom(this.orders.quote(this.scope(), row.sessionId).pipe(timeout(10000))).catch(() => null);
    return quote && [quote.subtotalMinor, quote.taxMinor, quote.roundingMinor, quote.totalMinor].every(Number.isSafeInteger) ? quote : null;
  }
  async cancelLine(round: {order: OrderHeader}) {
    if (!this.canCancelLine(round)) return;
    await this.openSection(this.selected()?.invoiceNumber ? 'billing' : 'cart');
  }
  /** The order whose bill is about to be printed, in a window over this list. */
  readonly printOrder = signal<QuickBillOrder | null>(null);
  readonly printNotice = signal('');
  readonly billScope = computed(() => {
    const user = this.auth.user()?.id, s = this.scope();
    return user ? { tenantId: s.tenantId, outletId: s.outletId, userId: user } : null;
  });
  canPrint(row: ActiveBill) {
    return this.canReadBilling() && this.canCheckoutBill() && !!this.billScope() && !!row.sessionId && row.status !== 'draft' && row.status !== 'awaiting-accept';
  }
  /** One-tap settle, for staff who may take the payment and close the bill. Others keep the full screen. */
  canSettle(row: ActiveBill) {
    return this.canPrint(row) && this.permissions.hasAllPermissions(['billing:read', 'billing:checkout', 'payments:collect', 'billing:settle']);
  }
  async openPrint(row: ActiveBill, settle = false) {
    if (!this.canPrint(row)) return;
    this.printNotice.set('');
    const order: QuickBillOrder = { sessionId: row.sessionId, label: this.panelPlace(row), tableId: null, type: row.type, settle };
    this.printOrder.set(order);
    if (row.type !== 'dine-in') return;
    // Only needed to free the table once the bill is settled, so the bill does not wait for it.
    const floor = await firstValueFrom(this.floor.get(this.scope().tenantId, this.scope().outletId)).catch(() => []);
    const table = (Array.isArray(floor) ? floor : []).find(t => t.sessionId === row.sessionId && t.status === 'occupied');
    if (table && this.printOrder() === order) this.printOrder.set({ ...order, tableId: table.tableId });
  }
  closePrint() { this.printOrder.set(null); this.refresh(); }
  billPaid(order: QuickBillOrder) { this.printNotice.set(`${order.label}: bill settled.`); this.closePrint(); }
  billPrinted(order: QuickBillOrder) { this.printNotice.set(`${order.label}: bill sent to the printer.`); this.closePrint(); }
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
    return oneRowPerTable(this.current()?.page?.rows ?? []).filter(item => item.sessionId !== row?.sessionId && item.type === row?.type);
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
