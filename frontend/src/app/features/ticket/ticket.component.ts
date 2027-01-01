import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterRenderEffect, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ScopedRefresh } from '../../core/tenant/scoped-refresh';
import { catchError, firstValueFrom, forkJoin, of, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PermissionService } from '../../core/auth/permission.service';
import { AuthService } from '../../core/auth/auth.service';
import { KitchenStation, MenuCategory, MenuItem } from '../../core/models/menu.models';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { DeliverySession, DiningCustomer, LiveTable, LiveTablesService, TakeawaySession, normalizeDeliveryAddress, validDelivery, validTakeaway } from '../../core/tenant/live-tables.service';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { SendQueueListComponent } from './send-queue-banner.component';
import { QuickBillComponent, QuickBillOrder } from './quick-bill.component';
import { TableBillComponent } from './table-bill.component';
import { ReturnFinderComponent } from '../billing/return-finder.component';
import { BillSummaryComponent, QuoteLine } from './bill-summary.component';
import { SettleNextStore } from './settle-next';
import { DeliveryCustomer, DeliveryCustomerComponent } from './delivery-customer.component';
import { TicketCustomerComponent } from './ticket-customer.component';
import { ModalComponent } from '../../shared/ui/modal.component';
import { ToastService } from '../../shared/ui/toast.service';
import { CustomDish, estimatedTotal, validCustomization } from '../orders/order-customization';
import { AreaDishPrice, EffectivePrices, OrderPlace, OrderTypeDishPrice, browseWaiterMenu, menuAt } from '../orders/order-menu';
import { CartLine, MAX_NOTE, MAX_ORDER_NOTE, MAX_QUANTITY, NOTE_OPTIONS, allergyOrderNote, lineFor, lineTotal, needsChoice, newId, openItemLine, parseOpenPrice } from './ticket-cart';
import { dishForEnter, rankSearchMatches } from './ticket-search';
import { CANCEL_REASONS, CancelReason, TicketLine, TicketRound } from './ticket.models';
import { TicketStore } from './ticket.store';


/** The category id of the Favourites entry; real categories are UUIDs. */
const FAVOURITES = 'favourites';
const KITCHEN_LABEL: Record<string, string> = { not_sent: 'Not sent', queued: 'Sent to kitchen', preparing: 'Preparing', ready: 'Ready', served: 'Served' };

interface CancelDraft {
  line: TicketLine;
  operationId: string;
  quantity: number;
  reason: CancelReason | '';
  note: string;
  outcome: 'no_charge' | 'charge';
  employeeId: string;
  pin: string;
  error: string;
  busy: boolean;
  unknown: boolean;
}
interface Choice { dish: CustomDish; variantId: string | null; optionIds: string[]; quantity: number; notes: string; /** Typed price of an open price dish. */ price: string; }

/** One screen for a table: pick dishes, see what was already sent, send, then go to the bill. */
import { HeldOrder, MAX_HELD, heldCount, heldKey, heldPlace, heldTotal, loadHeld, saveHeld } from './held-orders';
import { SendQueue } from './send-queue';
import { deviceOrderOwner } from '../../core/auth/till.service';
import { CART_STORAGE } from './ticket-cart';
import { describe as describeError } from './ticket-errors';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { HeaderSlot, InDeskHeaderDirective } from '../../shared/ui/header-slot';
import { OrdersService } from '../../core/tenant/orders.service';

interface PastOpenItem { name: string; price: number; }

@Component({
  selector: 'app-ticket',
  standalone: true,
  imports: [NgTemplateOutlet, ModalComponent, RouterLink, CurrencyPipe, DatePipe, QuickBillComponent, TableBillComponent, SendQueueListComponent, DeliveryCustomerComponent, TicketCustomerComponent, InDeskHeaderDirective, BillSummaryComponent, ReturnFinderComponent],
  providers: [TicketStore, LiveTablesRealtimeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './ticket.component.html',
  styleUrls: ['./ticket.component.css', './ticket-menu.css', './ticket-head.css'],
})
export class TicketComponent {
  readonly store = inject(TicketStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly floor = inject(LiveTablesService);
  private readonly realtime = inject(LiveTablesRealtimeService);
  private readonly toast = inject(ToastService);
  readonly queue = inject(SendQueue);
  private readonly permissions = inject(PermissionService);
  private readonly tenant = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly orders = inject(OrdersService);
  readonly headerSlot = inject(HeaderSlot);

  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  readonly session = computed(() => this.params().get('sessionId') ?? '');
  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  /** The free table a new order was opened from on Live tables. It starts out chosen; staff can still pick another. */
  readonly tableId = computed(() => this.session() ? '' : this.query().get('table') ?? '');
  readonly tableNotice = signal('');
  /** Nothing has gone to the kitchen yet. The table or token is chosen on the ticket, before the first KOT. */
  readonly newOrder = computed(() => !this.session());
  readonly orderType = signal<'dine-in' | 'takeaway' | 'delivery'>('dine-in');
  readonly deliveryPhone = signal('');
  readonly deliveryName = signal('');
  readonly deliveryAddress = signal('');
  readonly deliveryReady = computed(() => {
    const customer = normalizeDiningCustomer(this.deliveryPhone(), this.deliveryName());
    return !!customer?.name && !!normalizeDeliveryAddress(this.deliveryAddress());
  });
  setDelivery(to: DeliveryCustomer) { this.deliveryPhone.set(to.phone); this.deliveryName.set(to.name); this.deliveryAddress.set(to.address); }
  readonly pickedTable = signal('');
  readonly floorTables = signal<LiveTable[]>([]);
  readonly openTables = computed(() => this.floorTables().filter(t => t.status === 'available' || (t.status === 'occupied' && !!t.sessionId)));
  /** How many takeaways are open, or null when takeaway cannot be used here. */
  readonly openTakeaways = signal<number | null>(null);
  readonly canTakeaway = computed(() => this.openTakeaways() !== null && this.permissions.hasPermission('tables:manage'));
  readonly starting = signal(false);
  /** Phones and small tablets show the ticket as a sheet over the menu. */
  readonly sheetOpen = signal(false);
  /** The table the first KOT goes to. When the floor could not be read, the table this order was opened from still works. */
  private readonly targetTable = computed<Pick<LiveTable, 'tableId' | 'label' | 'status' | 'sessionId'> | null>(() => {
    const id = this.pickedTable();
    if (!id) return null;
    return this.openTables().find(t => t.tableId === id)
      ?? (id === this.tableId() && !this.floorTables().length ? { tableId: id, label: '', status: 'available', sessionId: null } : null);
  });
  readonly readyToSend = computed(() => this.store.canSend() && !this.starting() && !this.visitClosed() &&
    (!this.newOrder() || (this.orderType() === 'takeaway' ? this.canTakeaway()
      : this.orderType() === 'delivery' ? this.canDeliver() && this.deliveryReady()
      : !!this.targetTable())));
  readonly noteOptions = NOTE_OPTIONS;
  /** The Notes dialog: `lineId` null means the note for the whole order. */
  readonly noteDraft = signal<{ lineId: string | null; heading: string; text: string } | null>(null);

  /** The price dialog for an open price line already in the cart. */
  readonly priceDraft = signal<{ lineId: string; name: string; text: string } | null>(null);
  /** The Open item dialog: custom name, price and quantity. The kitchen station is filled in behind the scenes. */
  readonly openItemDraft = signal<{ name: string; price: string; quantity: number; stationId: string } | null>(null);
  /** Open items used before at this outlet, offered for one-tap adding. */
  readonly pastOpenItems = signal<PastOpenItem[]>([]);
  readonly openItemSearch = signal('');
  readonly matchingOpenItems = computed(() => {
    const text = this.openItemSearch().trim().toLowerCase();
    return this.pastOpenItems().filter(p => p.name.toLowerCase().includes(text));
  });
  readonly openItemError = signal('');

  readonly scope = computed(() => {
    const t = this.tenant.activeTenant(), o = this.outlets.selected(), u = this.auth.user();
    return t && o?.isActive && o.tenantId === t.tenantId && u ? { tenantId: t.tenantId, outletId: o.id, userId: u.id } : null;
  }, { equal: (a, b) => a === b || (!!a && !!b && a.tenantId === b.tenantId && a.outletId === b.outletId && a.userId === b.userId) });

  readonly canSee = computed(() => this.permissions.hasAllPermissions(['orders:read', 'menu:read', 'tables:read']));
  readonly canSend = computed(() => this.permissions.hasAllPermissions(['orders:create', 'kot:create']));
  readonly canAddOpenItem = computed(() => this.canSend() && this.permissions.hasPermission('orders:open_item') && !this.store.locked());
  readonly canCancel = computed(() => this.permissions.hasPermission('orders:update') && !!this.store.ticket()?.sessionOpen && !this.store.ticket()?.billIssued);
  readonly canCancelAlone = computed(() => this.permissions.hasPermission('orders:cancel'));
  readonly canBill = computed(() => this.permissions.hasPermission('billing:read'));
  readonly canSeeCustomer = computed(() => this.permissions.hasAllPermissions(['guests:read', 'tables:read']));
  /** Dishes given back on a paid bill, in a window over the order. */
  readonly canReturn = computed(() => this.canBill() && this.permissions.hasPermission('billing:checkout') && this.permissions.hasPermission('payments:collect'));
  readonly returning = signal(false);
  readonly canManageCustomer = computed(() => this.permissions.hasPermission('guests:manage'));
  /** The linked customer's allergy note, from the Customer button. */
  readonly customerAllergy = signal<string | null>(null);
  /**
   * Offered as the whole-order note while nothing has gone to the kitchen yet, so the first KOT carries it. Staff choose;
   * it is never added on its own.
   */
  readonly allergyOffer = computed(() => {
    const note = this.customerAllergy(), cart = this.store.cart();
    if (!note || !cart.lines.length || this.sentRounds().length || this.store.locked()) return null;
    return (cart.orderNote ?? '').toLowerCase().includes(note.toLowerCase()) ? null : note;
  });
  addAllergyNote(note: string) {
    this.store.setOrderNote(allergyOrderNote(this.store.cart().orderNote ?? '', note));
  }
  /** Keeps the takeaway heading in step with the customer chosen on the ticket. */
  customerChanged(customer: DiningCustomer | null) {
    this.takeaway.update(t => t && { ...t, customerName: customer?.name ?? null });
    this.delivery.update(d => d && { ...d, customerName: customer?.name ?? null, customerPhone: customer?.phone ?? null });
  }

  private readonly menu = signal<{ items: CustomDish[]; areaPrices: AreaDishPrice[]; orderPrices: OrderTypeDishPrice[] }>({ items: [], areaPrices: [], orderPrices: [] });
  readonly categories = signal<{ id: string; name: string }[]>([]);
  readonly table = signal<LiveTable | null>(null);
  readonly takeaway = signal<TakeawaySession | null>(null);
  readonly delivery = signal<DeliverySession | null>(null);
  readonly canDeliver = computed(() => this.permissions.hasPermission('tables:manage') && this.canManageCustomer());
  readonly counterOrder = computed(() => !!this.takeaway() || !!this.delivery());
  /** Where this order is served, which decides its prices. Null until the floor and takeaway lists have loaded. */
  private readonly place = computed<OrderPlace | null>(() => {
    if (this.newOrder()) {
      const orderType = this.orderType();
      if (orderType !== 'dine-in') return { areaId: null, packed: true, orderType };
      return { areaId: this.floorTables().find(t => t.tableId === this.pickedTable())?.areaId ?? null, packed: false };
    }
    if (this.counterOrder()) return { areaId: null, packed: true, orderType: this.delivery() ? 'delivery' : 'takeaway' };
    const areaId = this.store.ticket()?.areaId ?? this.table()?.areaId;
    return areaId ? { areaId, packed: false } : null;
  }, { equal: (a, b) => a?.areaId === b?.areaId && a?.packed === b?.packed && a?.orderType === b?.orderType });
  /** The menu at this order's prices. */
  readonly dishes = computed(() => menuAt(this.menu().items, this.place() ?? { areaId: null, packed: false }, this.menu().areaPrices, this.menu().orderPrices));
  readonly menuError = signal('');
  readonly menuLoading = signal(false);
  readonly category = signal('');
  /** The outlet's shared favourite dishes. Hidden until the database is set up for them. */
  readonly favouritesAvailable = signal(false);
  readonly favouriteIds = signal<ReadonlySet<string>>(new Set());
  /** While on, tapping a dish stars it and adds nothing to the order. */
  readonly editingFavourites = signal(false);
  readonly canEditFavourites = computed(() => this.permissions.hasPermission('menu:manage'));
  readonly favouriteCount = computed(() => this.dishes().filter(d => this.favouriteIds().has(d.id)).length);
  private readonly savingFavourites = new Set<string>();
  /** True after staff pick a category, so a late favourites reply does not jump the menu. */
  private categoryChosen = false;
  readonly search = signal('');
  /** Enter opened a size, options or price dialog; clear the search after that dish is added. */
  private pendingSearchAdd = false;
  readonly choice = signal<Choice | null>(null);
  readonly cancelDraft = signal<CancelDraft | null>(null);
  readonly cancelReasons = CANCEL_REASONS;

  /** How many dishes each category holds, shown beside its name. */
  readonly categoryCounts = computed(() => {
    const counts = new Map<string, number>();
    for (const d of this.dishes()) counts.set(d.categoryId, (counts.get(d.categoryId) ?? 0) + 1);
    return counts;
  });
  /** True when a waiting dish, or its size, has sold out or left the menu since it was added. */
  lineGone(l: CartLine): boolean {
    if (l.openItem || !this.dishes().length) return false;
    const dish = this.dishes().find(d => d.id === l.menuItemId);
    return !dish || !dish.available || (!!l.variantId && !dish.variants.some(v => v.id === l.variantId && v.isAvailable));
  }
  /** What the dish card shows. A dish sold in sizes has no price of its own, so its lowest size price shows. */
  tilePrice(d: CustomDish): number {
    const sizes = d.variants.filter(v => v.isAvailable);
    return sizes.length ? Math.min(...sizes.map(v => v.price)) : d.price;
  }
  readonly visible = computed(() => {
    const q = this.search().trim().toLowerCase(), c = this.category();
    // A search looks through the whole menu, so a dish is found whichever category is picked.
    if (!q && c === FAVOURITES) return this.dishes().filter(d => this.favouriteIds().has(d.id));
    if (q) return rankSearchMatches(this.dishes(), q);
    return this.dishes().filter(d => !c || d.categoryId === c);
  });
  readonly sentRounds = computed(() => (this.store.ticket()?.rounds ?? []).filter(r => r.status !== 'draft'));
  /** Older items left on this table by the previous screens that were never sent to the kitchen. */
  readonly olderRounds = computed(() => (this.store.ticket()?.rounds ?? []).filter(r => r.status === 'draft' && r.lines.length));
  readonly sentSubtotal = computed(() => this.store.ticket()?.subtotal ?? 0);
  readonly olderSubtotal = computed(() => this.olderRounds().reduce((sum, r) => sum + r.lines.reduce((t, l) => t + l.lineTotal, 0), 0));
  readonly grandTotal = computed(() => this.sentSubtotal() + this.olderSubtotal() + this.store.total());
  readonly choiceValid = computed(() => {
    const c = this.choice();
    return !!c && (!c.dish.openPrice || parseOpenPrice(c.price) !== null) && validCustomization(c.dish, c.variantId, c.optionIds, c.quantity, c.notes);
  });
  readonly choiceTotal = computed(() => {
    const c = this.choice();
    if (!c) return 0;
    const dish = c.dish.openPrice ? { ...c.dish, price: parseOpenPrice(c.price) ?? 0 } : c.dish;
    return estimatedTotal(dish, c.variantId, c.optionIds, c.quantity);
  });
  /** A running table keeps the Point of Sale heading and layout; its table shows in the row, like on a new order. */
  readonly posLayout = computed(() => this.newOrder() || !!this.table());
  readonly title = computed(() => {
    const t = this.table(), k = this.takeaway(), d = this.delivery();
    return t ? t.label : k ? `Takeaway token ${k.tokenNumber}` : d ? `Delivery ${d.tokenNumber}` : this.newOrder() ? 'New order' : 'Table';
  });
  readonly subtitle = computed(() => {
    const t = this.table(), k = this.takeaway(), d = this.delivery();
    if (t) return `${t.areaName}${t.guestCount ? ` · ${t.guestCount} ${t.guestCount === 1 ? 'guest' : 'guests'}` : ''}`;
    if (d) return [d.customerName, d.address].filter(Boolean).join(' · ');
    return k?.customerName ?? '';
  });
  readonly billOpen = signal(false);
  /** The total with tax is for staff who can take payment, until the bill is made. */
  readonly showBilling = computed(() => this.canSettleBill() && !this.store.ticket()?.billIssued);
  /** The printed bill's own total for staff who take payment. Waiters keep seeing the order's total. */
  readonly printedTotalMinor = computed(() => this.canSettleBill() && this.store.ticket()?.billIssued ? this.store.ticket()?.billTotalMinor ?? null : null);
  private readonly settleNext = inject(SettleNextStore);
  private readonly summary = viewChild(BillSummaryComponent);
  /** What the payment button will collect, once it is known. */
  readonly settleMinor = computed(() => this.printedTotalMinor() ?? this.summary()?.quote()?.totalMinor ?? null);
  /** A dine-in table with food still to be served: the bill can be printed, but no money is taken yet. */
  readonly serveFirst = computed(() => !this.newOrder() && !this.counterOrder()
    && !!this.store.ticket()?.rounds.some(r => r.status === 'confirmed' && r.lines.some(l => l.kitchenStatus !== 'served')));
  /** Takeaway and delivery can be paid before the food is served, so one tap sends the KOT and opens the payment. */
  readonly canPayAtOnce = computed(() => this.showBilling() && !!this.scope()
    && (this.newOrder() ? this.canSend() && this.orderType() !== 'dine-in' : !this.table() && (!!this.takeaway() || !!this.delivery())));
  readonly quoteLines = computed<QuoteLine[]>(() => this.store.cart().lines.map(l =>
    ({ menuItemId: l.openItem ? null : l.menuItemId, unitMinor: Math.round(l.unitPrice * 100), quantity: l.quantity })));
  /** "Table total" only when the amount is a table's own: everything sent on it plus what is not sent yet. */
  readonly totalName = computed(() => this.table() || (this.newOrder() && this.orderType() === 'dine-in' && this.pickedTableRow()) ? 'Table total' : 'Total');
  readonly beforeTaxMinor = computed(() => Math.round(this.grandTotal() * 100));
  readonly quoteRevision = computed(() => { const t = this.store.ticket(); return `${t?.ticketVersion ?? 0}:${t?.subtotal ?? 0}:${this.billRevision()}`; });
  /** New orders set aside on this device. */
  readonly held = signal<readonly HeldOrder[]>([]);
  readonly heldListOpen = signal(false);
  readonly heldCount = heldCount;
  readonly heldPlace = heldPlace;
  readonly heldTotal = heldTotal;
  readonly billRevision = signal(0);
  /** The order whose bill is about to be printed, in the short window. Kept as it was opened. */
  readonly printOrder = signal<QuickBillOrder | null>(null);
  readonly canPrintBill = computed(() => this.permissions.hasAllPermissions(['billing:read', 'billing:checkout']));
  readonly canSettleBill = computed(() => this.permissions.hasAllPermissions(['billing:read', 'billing:checkout', 'payments:collect', 'billing:settle']));
  /** Something was sent and not cancelled. Without it there is no bill to make. */
  readonly hasBill = computed(() => this.sentRounds().some(r => r.lines.length > 0));
  readonly canPrintNow = computed(() => !this.newOrder() && !this.store.locked() && !!this.store.ticket()?.sessionOpen && this.hasBill());
  /** A running table with every dish cancelled, or none sent. It owes nothing, so it can be freed from here. */
  readonly canFreeTable = computed(() => !this.newOrder() && !!this.table() && !!this.store.ticket()?.sessionOpen && !this.store.ticket()?.billIssued && !this.hasBill()
    && !this.olderRounds().length && !this.store.cart().lines.length && !this.store.locked() && this.permissions.hasPermission('tables:manage'));
  readonly freeingTable = signal(false);
  /** The visit was paid or closed while this screen was open. */
  readonly visitClosed = computed(() => !this.newOrder() && !!this.store.ticket() && !this.store.ticket()!.sessionOpen && !this.billOpen() && !this.printOrder());
  private lastTable: { session: string; table: LiveTable } | null = null;
  readonly closedTableLabel = computed(() => { this.store.ticket(); this.floorTables(); return this.lastTable?.session === this.session() ? this.lastTable.table.label : ''; });
  /** One tap sends the dishes and opens the payment. */
  readonly paysWithDishes = computed(() => this.canPayAtOnce() && !!this.store.cart().lines.length);
  readonly canSettleNow = computed(() => this.paysWithDishes() ? this.readyToSend() : this.canPrintNow() && !this.serveFirst());
  /** New dishes, or an order with nothing in the kitchen yet: the next step is the KOT. After that it is the bill. */
  readonly sending = computed(() => !!this.store.cart().lines.length || !this.hasBill());
  /** Why the next step cannot be taken yet, in one line under the buttons. */
  readonly waitingFor = computed(() => {
    if (this.canFreeTable()) return 'Every dish was cancelled. Nothing to bill.';
    if (this.newOrder() && this.orderType() === 'delivery' && !this.deliveryReady()) return 'Add the customer and address to send this delivery.';
    return !this.sending() && this.canSettleBill() && this.serveFirst() ? 'You can settle after the food is served.' : '';
  });
  /** Opened from a "Bill printed" table on the floor: go straight to the cash panel, once. */
  private billAsked = false;
  readonly guestCount = computed(() => this.table()?.guestCount ?? null);
  readonly canEditGuests = computed(() => this.permissions.hasPermission('orders:create') && !!this.store.ticket()?.sessionOpen && !this.store.ticket()?.billIssued);
  readonly waiters = signal<{ memberId: string; name: string; role: string }[]>([]);
  readonly pendingWaiter = signal<string | null>(null);
  readonly waiterMemberId = computed(() => this.store.ticket()?.waiterMemberId ?? this.table()?.waiterMemberId ?? this.pendingWaiter());
  readonly waiterName = computed(() => this.store.ticket()?.waiterName ?? this.table()?.waiterName ?? this.waiters().find(w => w.memberId === this.pendingWaiter())?.name ?? null);
  readonly canAssignWaiter = computed(() => this.permissions.hasPermission('orders:create') && !this.takeaway() && !this.delivery()
    && (!this.newOrder() || this.orderType() === 'dine-in')
    && (!this.store.ticket() || (!!this.store.ticket()?.sessionOpen && !this.store.ticket()?.billIssued)));
  /** Guests and customer picked before the first KOT. They are saved as soon as the order has its table or token. */
  readonly pendingGuests = signal<number | null>(null);
  readonly pendingCustomer = signal<DiningCustomer | null>(null);
  readonly pickedTableRow = computed(() => this.floorTables().find(t => t.tableId === this.pickedTable()) ?? null);
  /** A running table already has its guests, so a new round cannot change them from here. */
  readonly newGuests = computed(() => {
    const table = this.pickedTableRow();
    return table?.status === 'occupied' ? table.guestCount ?? 1 : this.pendingGuests() ?? 1;
  });
  changePendingGuests(delta: number) {
    const next = this.newGuests() + delta;
    if (next >= 1 && next <= (this.pickedTableRow()?.seats ?? 99)) this.pendingGuests.set(next);
  }
  /** What the first KOT could not carry. Anything that does not save is said, so staff can add it on the running order. */
  private async saveDetails(scope: { tenantId: string; outletId: string }, session: string, guests: number | null, customer: DiningCustomer | null, waiter: string | null) {
    const failed: string[] = [];
    if (waiter && !(await this.store.setWaiter(waiter))) failed.push('waiter');
    if (guests !== null && !(await this.store.setGuests(guests))) failed.push('guests');
    if (customer) {
      try { await firstValueFrom(this.floor.attachCustomer(scope, session, customer)); }
      catch { failed.push('customer'); }
    }
    if (failed.length) this.toast.error(`Sent, but the ${failed.join(', ')} could not be saved. Add ${failed.length > 1 ? 'them' : 'it'} on the order.`);
  }
  /** Open orders, shown on the header's Orders button. Only read when that header is in use. */
  readonly openOrders = signal<string | null>(null);
  private readonly openOrderReads = new ScopedRefresh();
  private loadOpenOrders(scope: { tenantId: string; outletId: string }) {
    return this.openOrderReads.run(async current => {
      try {
        const page = await firstValueFrom(this.orders.activeBills(scope, '', false, null).pipe(timeout(15_000)));
        if (current() && this.scope() === scope && Array.isArray(page?.rows)) {
          this.openOrders.set(page.rows.length + (page.nextCursor ? '+' : ''));
        }
      } catch {
        if (current() && this.scope() === scope) this.openOrders.set(null);
      }
    });
  }
  /** "+ New order" while one is being typed keeps it: it is held, and a blank one takes its place. */
  startNewOrder() {
    if (!this.newOrder()) { void this.router.navigate(['/pos']); return; }
    this.hold();
  }
  /**
   * Picking a table on a new order. A running table opens its own order, so staff see what was sent and what is owed.
   * The floor is read again for a free one, because a waiter may have opened it since this screen loaded.
   */
  pickTable(tableId: string) {
    this.pickedTable.set(tableId);
    const scope = this.scope();
    if (!tableId || !scope || this.openRunningTable()) return;
    this.floor.get(scope.tenantId, scope.outletId).pipe(catchError(() => of(null))).subscribe(floor => {
      if (!floor || this.scope() !== scope || !this.newOrder()) return;
      this.floorTables.set(floor);
      if (this.pickedTable() === tableId) this.openRunningTable();
    });
  }
  /** Moves a new order, with any dishes typed, to the running order of its chosen table. */
  private openRunningTable(): boolean {
    const table = this.pickedTableRow(), outlet = this.scope()?.outletId;
    if (!this.newOrder() || this.orderType() !== 'dine-in' || table?.status !== 'occupied' || !table.sessionId || this.store.locked() || this.starting()) return false;
    const dishes = this.store.cart().lines.length, left = [...(this.pendingCustomer() ? ['customer'] : []), ...(this.pendingWaiter() ? ['waiter'] : [])];
    if (!this.store.assign({ session: table.sessionId }) && dishes) this.toast.info(`Table ${table.label} has a KOT to check first. Your new dishes are kept under New order.`);
    // The table already has its own customer and waiter, so opening it never replaces them.
    if (left.length) this.toast.info(`Table ${table.label} is already running. The ${left.join(' and ')} you chose ${left.length > 1 ? 'were' : 'was'} not added to it.`);
    void this.router.navigate(['/ticket/session', table.sessionId], { queryParams: { outlet } });
    return true;
  }
  /** Picking another table on a running order goes to that table. Dishes not sent yet stay with the table they were added on. */
  openTableFromPicker(tableId: string) {
    const next = this.openTables().find(t => t.tableId === tableId), here = this.table(), outlet = this.scope()?.outletId;
    if (!next || next.tableId === here?.tableId || this.store.locked()) return;
    if (this.store.cart().lines.length) this.toast.info(`The dishes not sent yet are kept on table ${here?.label ?? ''}.`);
    void (next.sessionId ? this.router.navigate(['/ticket/session', next.sessionId], { queryParams: { outlet } })
      : this.router.navigate(['/pos'], { queryParams: { table: next.tableId } }));
  }
  showHeld() {
    if (this.newOrder()) this.heldListOpen.set(true);
    else void this.router.navigate(['/pos'], { queryParams: { held: 1 } });
  }
  async changeGuests(delta: number) {
    const next = (this.guestCount() ?? 1) + delta;
    const seats = this.table()?.seats ?? 99;
    if (next < 1 || next > seats) return;
    if (await this.store.setGuests(next)) this.table.update(t => t && { ...t, guestCount: next });
  }
  async changeWaiter(memberId: string) {
    const next = memberId || null;
    if (!this.store.ticket()?.sessionId) { this.pendingWaiter.set(next); return; }
    if (await this.store.setWaiter(next)) {
      const name = this.waiters().find(w => w.memberId === next)?.name ?? null;
      this.table.update(t => t && { ...t, waiterMemberId: next, waiterName: name });
      this.pendingWaiter.set(null);
    }
  }
  private async loadWaiters() {
    const scope = this.scope();
    if (!scope || !this.permissions.hasPermission('orders:read')) return;
    try { this.waiters.set(await firstValueFrom(this.storeWaiters(scope))); }
    catch { this.waiters.set([]); }
  }
  private storeWaiters(scope: { tenantId: string; outletId: string }) {
    return this.http.get<{ memberId: string; name: string; role: string }[]>(
      environment.apiBaseUrl + '/tenants/current/dining/waiters',
      { headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId } });
  }
  readonly billLink = computed(() => ['/ticket/session', this.session()]);
  readonly pendingCoupon = signal<string | null>(null);

  readonly lineTotal = lineTotal;
  reasonLabel = (code: string) => CANCEL_REASONS.find(r => r.code === code)?.label ?? code;
  /** One status for a whole KOT. Dishes that differ each show their own. */
  sharedStatus(round: TicketRound): TicketLine['kitchenStatus'] | null {
    const first = round.lines[0]?.kitchenStatus;
    return first && round.lines.every(l => l.kitchenStatus === first) ? first : null;
  }
  kitchenLabel = (status: string) => KITCHEN_LABEL[status] ?? status;

  private readonly priceInput = viewChild<ElementRef<HTMLInputElement>>('priceInput');
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private readonly storage = inject(CART_STORAGE);
  private readonly confirm = inject(ConfirmService);
  private readonly billDialog = viewChild<TableBillComponent>('dialogBill');
  private returningAfterSettle = false;
  /** Captured at settle time so a later floor refresh cannot send takeaway back to Live tables. */
  private settleReturn: 'dine-in' | 'takeaway' | 'delivery' | null = null;

  constructor() {
    // Staff can type the price as soon as its dialog opens; a suggested price is selected so typing replaces it.
    afterRenderEffect(() => this.priceInput()?.nativeElement.select());
    effect(cleanup => {
      const scope = this.scope(), session = this.session(), tableId = this.tableId();
      if (!scope || !this.canSee()) return;
      untracked(() => {
        this.pickedTable.set(tableId); this.pendingWaiter.set(null);
        if (tableId) this.orderType.set('dine-in');
        if (session) void this.store.open(scope, session); else if (tableId) void this.store.openTable(scope, tableId); else void this.store.openNew(scope);
        this.favouritesAvailable.set(false); this.favouriteIds.set(new Set()); this.editingFavourites.set(false);
        this.category.set(''); this.categoryChosen = false;
        this.heldListOpen.set(false);
        this.pendingGuests.set(null); this.pendingCustomer.set(null); this.openOrders.set(null);
        this.held.set(loadHeld(this.storage, this.heldStoreKey(scope)));
        this.loadMenu(scope, session);
        void this.loadWaiters();
        const refresh = () => {
          if (this.scope() !== scope) return;
          void this.store.refresh();
          if (this.headerSlot.active()) void this.loadOpenOrders(scope);
          if (this.billOpen() || this.printOrder()) this.billRevision.update(n => n + 1);
        };
        const stop = this.realtime.connect(scope.tenantId, scope.outletId, scope.userId, refresh, refresh, refresh, refresh);
        cleanup(() => { stop(); this.openOrderReads.reset(); });
      });
    });
    effect(() => {
      const scope = this.scope();
      if (scope && this.canSee() && this.headerSlot.active()) untracked(() => void this.loadOpenOrders(scope));
    });
    // "Held" pressed on a running order opens the list on the new order.
    effect(() => {
      if (this.query().get('held') === '1' && this.newOrder() && this.held().length) untracked(() => this.heldListOpen.set(true));
    });
    // Open the payment asked for on the new order screen, once this order's ticket is here.
    effect(() => {
      const session = this.session(), ticket = this.store.ticket();
      if (!session || !ticket?.sessionOpen || ticket.sessionId !== session || !this.scope()) return;
      // The place decides how the order is closed after payment, so wait for it.
      if (!this.table() && !this.takeaway() && !this.delivery()) return;
      untracked(() => { if (this.settleNext.take(session)) this.openPrint(true); });
    });
    effect(() => {
      const wanted = this.query().get('bill') === '1', ticket = this.store.ticket();
      if (!wanted || this.billAsked || !this.session() || !ticket?.sessionOpen || !this.canBill() || !this.scope()) return;
      untracked(() => {
        this.billAsked = true;
        this.billOpen.set(true);
        const coupon = this.query().get('coupon');
        if (coupon) this.pendingCoupon.set(coupon);
        // Drop the flags so closing the bill and refreshing the page does not open it again.
        const url = this.router.parseUrl(this.router.url);
        let changed = false;
        if ('bill' in url.queryParams) { delete url.queryParams['bill']; changed = true; }
        if ('coupon' in url.queryParams) { delete url.queryParams['coupon']; changed = true; }
        if (changed) void this.router.navigateByUrl(url, { replaceUrl: true });
      });
    });
    // Waiting items cost what this place pays: packing on takeaway and delivery, and the table's area prices.
    effect(() => {
      const dishes = this.dishes(), placed = !!this.place();
      this.store.cart(); this.store.locked();
      if (placed) untracked(() => this.store.reprice(dishes));
    });
    // The first KOT opened the table: move to the running table's own address so a refresh keeps working.
    effect(() => {
      const started = this.store.startedSession(), outlet = this.scope()?.outletId;
      if (started) untracked(() => {
        // A new order saves its details first, then moves itself.
        if (this.newOrder() && this.starting()) return;
        const go = () => void this.router.navigate(['/ticket/session', started], { replaceUrl: true, queryParams: { outlet } });
        const scope = this.scope(), guests = this.pendingGuests(), customer = this.pendingCustomer(), waiter = this.pendingWaiter();
        if (scope && (guests !== null || customer || waiter)) void this.saveDetails(scope, started, guests, customer, waiter).then(go); else go();
      });
    });
  }

  private loadMenu(scope: { tenantId: string; outletId: string }, session: string) {
    this.menuLoading.set(true); this.menuError.set('');
    const headers = { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId };
    const base = environment.apiBaseUrl + '/tenants/current';
    forkJoin({
      categories: this.http.get<MenuCategory[]>(base + '/menu/categories', { headers }),
      items: this.http.get<MenuItem[]>(base + '/menu/items', { headers, params: { outletId: scope.outletId } }),
      prices: this.http.get<EffectivePrices>(base + '/orders/effective-prices', { headers }),
      // The floor only names the table. If it cannot be read the menu and the ticket still work.
      floor: this.floor.get(scope.tenantId, scope.outletId).pipe(catchError(() => of(null as LiveTable[] | null))),
    }).subscribe({
      next: r => {
        if (this.scope() !== scope || this.session() !== session) return;
        try {
          const menu = browseWaiterMenu(r.categories, r.items, scope, r.prices);
          this.menu.set({ items: menu.items, areaPrices: r.prices.areaPrices ?? [], orderPrices: r.prices.orderPrices ?? [] });
          this.categories.set(menu.categories.map(c => ({ id: c.id, name: c.name })));
        } catch { this.menuError.set('Menu prices could not be checked. Reload to try again.'); }
        const tableId = this.tableId();
        const floor = r.floor ?? [];
        this.floorTables.set(floor);
        if (this.newOrder()) {
          this.floor.readTakeaways(scope).pipe(catchError(() => of(null))).subscribe(list => this.openTakeaways.set(Array.isArray(list) ? list.length : null));
        }
        // Until its first KOT an order only has a table picked, so nothing about the screen changes with it.
        this.table.set(session ? floor.find(t => t.sessionId === session && t.status === 'occupied') ?? (this.billOpen() || this.printOrder() ? this.table() : null)
          : null);
        const here = session ? this.table() : tableId && this.pickedTable() === tableId ? floor.find(t => t.tableId === tableId) : undefined;
        this.store.setLabel(here?.label ?? '');
        // Another device may have opened this table already, or it may be waiting to be cleaned.
        if (session && here) this.lastTable = { session, table: here };
        // Dishes already typed for the table go to the order that is now running on it.
        if (!session && here?.status === 'occupied' && here.sessionId) this.store.assign({ session: here.sessionId });
        if (!session && here?.status === 'occupied' && here.sessionId) void this.router.navigate(['/ticket/session', here.sessionId], { replaceUrl: true, queryParams: { outlet: scope.outletId } });
        else if (!session && here && here.status !== 'available') this.tableNotice.set('This table is being cleaned. Mark it ready from the floor before taking an order.');
        else this.tableNotice.set('');
        // A session that is not on a table may be a takeaway. Only then ask for takeaways, so outlets without takeaway never see a 404.
        const keepTakeaway = this.billOpen() || this.printOrder() ? this.takeaway() : null;
        this.takeaway.set(keepTakeaway);
        const keepDelivery = this.billOpen() || this.printOrder() ? this.delivery() : null;
        this.delivery.set(keepDelivery);
        if (session && !this.table()) {
          this.floor.readTakeaways(scope).pipe(catchError(() => of([] as TakeawaySession[]))).subscribe(list => {
            if (this.scope() !== scope || this.session() !== session) return;
            const found = (Array.isArray(list) ? list : []).find(t => validTakeaway(t) && t.sessionId === session) ?? null;
            // Keep the token on screen while the paid confirmation is still open.
            this.takeaway.set(found ?? keepTakeaway);
          });
          this.floor.readDeliveries(scope).pipe(catchError(() => of([] as DeliverySession[]))).subscribe(list => {
            if (this.scope() !== scope || this.session() !== session) return;
            const found = (Array.isArray(list) ? list : []).find(t => validDelivery(t) && t.sessionId === session) ?? null;
            this.delivery.set(found ?? keepDelivery);
          });
        }
        this.menuLoading.set(false);
      },
      error: (e: { status?: number; url?: string | null }) => {
        if (this.scope() !== scope || this.session() !== session) return;
        this.menuLoading.set(false);
        // Say which call failed so a permission gap on one role can be found without guessing.
        const path = (e?.url ?? '').split('?')[0].replace(/^.*\/tenants\/current\//, '');
        const why = e?.status === 403 ? ' This login is not allowed to read it.' : '';
        this.menuError.set('The menu could not be loaded. Reload to try again.' + (e?.status ? ` (${e.status}${path ? ' ' + path : ''}).` + why : ''));
      },
    });
    this.loadFavourites(scope);
  }

  // ---- adding dishes ----
  pickCategory(id: string) { this.categoryChosen = true; this.category.set(id); this.search.set(''); }
  /** Editing starts on the whole menu, so there is something to star. */
  toggleEditFavourites() {
    const editing = !this.editingFavourites();
    this.editingFavourites.set(editing);
    if (editing && this.category() === FAVOURITES) this.pickCategory('');
  }
  async toggleFavourite(dish: CustomDish) {
    const scope = this.scope();
    if (!scope || !this.canEditFavourites() || this.savingFavourites.has(dish.id)) return;
    const add = !this.favouriteIds().has(dish.id);
    this.setFavourite(dish.id, add);
    this.savingFavourites.add(dish.id);
    const url = environment.apiBaseUrl + '/tenants/current/menu/favourites/' + encodeURIComponent(dish.id);
    const options = { headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId } };
    try {
      await firstValueFrom(add ? this.http.put(url, null, options) : this.http.delete(url, options));
    } catch {
      if (this.scope() === scope) this.setFavourite(dish.id, !add);
      this.toast.error('Favourites could not be saved. Try again.');
    } finally { this.savingFavourites.delete(dish.id); }
  }
  private setFavourite(id: string, on: boolean) {
    this.favouriteIds.update(ids => { const next = new Set(ids); if (on) next.add(id); else next.delete(id); return next; });
  }
  /** Favourites are an extra: if they cannot be read the menu works without them. */
  private loadFavourites(scope: { tenantId: string; outletId: string }) {
    const headers = { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId };
    this.http.get<{ available: boolean; itemIds: string[] }>(environment.apiBaseUrl + '/tenants/current/menu/favourites', { headers })
      .pipe(catchError(() => of(null))).subscribe(r => {
        if (this.scope()?.outletId !== scope.outletId || this.scope()?.tenantId !== scope.tenantId) return;
        const available = r?.available === true && Array.isArray(r.itemIds);
        this.favouritesAvailable.set(available);
        this.favouriteIds.set(new Set(available ? r.itemIds : []));
        if (!available) { this.editingFavourites.set(false); if (this.category() === FAVOURITES) this.category.set(''); }
        // Open on Favourites when this outlet has some, unless staff already picked a category.
        else if (!this.categoryChosen && r.itemIds.length) this.category.set(FAVOURITES);
      });
  }
  tapDish(dish: CustomDish) {
    if (this.editingFavourites()) { void this.toggleFavourite(dish); return; }
    if (!dish.available || this.store.locked()) return;
    if (needsChoice(dish)) { this.openChoice(dish); return; }
    this.store.add(lineFor(dish, null, []));
  }
  /** Enter adds the exact short-code hit, or the only name match, then clears the search for the next code. */
  addFromSearch(event: Event) {
    event.preventDefault();
    if (this.editingFavourites() || !this.canSend() || this.store.locked()) return;
    const dish = dishForEnter(this.visible(), this.search());
    if (!dish?.available) return;
    this.pendingSearchAdd = true;
    this.tapDish(dish);
    if (!this.choice()) this.finishSearchAdd();
  }
  closeChoice() {
    this.choice.set(null);
    this.pendingSearchAdd = false;
  }
  private finishSearchAdd() {
    this.pendingSearchAdd = false;
    this.search.set('');
    // Wait until a choice dialog has closed; the native dialog restores focus to its last control otherwise.
    setTimeout(() => this.searchInput()?.nativeElement.focus());
  }
  openChoice(dish: CustomDish) {
    const variant = dish.variants.find(v => v.isAvailable)?.id ?? null;
    this.choice.set({ dish, variantId: dish.variants.length ? variant : null, optionIds: [], quantity: 1, notes: '',
      price: dish.openPrice && dish.price > 0 ? String(dish.price) : '' });
  }
  pickVariant(id: string) { this.choice.update(c => c && { ...c, variantId: id }); }
  toggleOption(groupId: string, optionId: string, single: boolean) {
    this.choice.update(c => {
      if (!c) return c;
      const group = c.dish.groups.find(g => g.id === groupId);
      const inGroup = new Set(group?.options.map(o => o.id));
      const has = c.optionIds.includes(optionId);
      let ids = c.optionIds;
      // One-of groups replace the earlier pick; an optional one can also be unticked.
      if (single) ids = has && !group?.minSelections ? ids.filter(i => i !== optionId) : [...ids.filter(i => !inGroup.has(i)), optionId];
      else ids = has ? ids.filter(i => i !== optionId) : [...ids, optionId];
      return { ...c, optionIds: ids };
    });
  }
  chosen(id: string) { return this.choice()?.optionIds.includes(id) ?? false; }
  choiceQuantity(delta: number) { this.choice.update(c => c && { ...c, quantity: Math.min(99, Math.max(1, c.quantity + delta)) }); }
  validPrice(text: string) { return parseOpenPrice(text) !== null; }
  choicePrice(value: string) { this.choice.update(c => c && { ...c, price: value }); }
  choiceNotes(value: string) { this.choice.update(c => c && { ...c, notes: value.slice(0, 500) }); }
  confirmChoice() {
    const c = this.choice();
    if (!c || !this.choiceValid()) return;
    this.store.add(lineFor(c.dish, c.variantId, c.optionIds, c.quantity, c.notes, parseOpenPrice(c.price) ?? undefined));
    this.choice.set(null);
    if (this.pendingSearchAdd) this.finishSearchAdd();
  }

  // ---- the new items ----
  step(lineId: string, quantity: number) { this.store.setQuantity(lineId, quantity); }
  /** Typed quantity: a whole number from 1 to 99. Anything else puts the old number back. */
  typeQuantity(lineId: string, input: HTMLInputElement, current: number) {
    const n = Number(input.value.trim());
    if (!Number.isInteger(n) || n < 1 || n > MAX_QUANTITY) { input.value = String(current); return; }
    this.store.setQuantity(lineId, n);
  }
  /** True when staff set this line's price: it was typed, or the dish became open price after it was added. */
  openPriceLine(line: CartLine) { return !!line.openItem || line.openPrice !== undefined || this.dishes().some(d => d.id === line.menuItemId && d.openPrice); }
  editPrice(line: CartLine) { this.priceDraft.set({ lineId: line.lineId, name: line.name, text: line.openPrice === undefined ? '' : String(line.openPrice) }); }
  priceText(text: string) { this.priceDraft.update(d => d && { ...d, text }); }
  readonly priceValid = computed(() => parseOpenPrice(this.priceDraft()?.text ?? '') !== null);
  savePrice() {
    const d = this.priceDraft(), price = parseOpenPrice(d?.text ?? '');
    if (!d || price === null) return;
    const line = this.store.cart().lines.find(l => l.lineId === d.lineId);
    const dish = this.dishes().find(x => x.id === line?.menuItemId);
    const addOns = (dish?.packingCharge ?? 0) + (dish?.groups.flatMap(g => g.options)
      .filter(o => line?.optionIds.includes(o.id)).reduce((sum, o) => sum + o.price, 0) ?? 0);
    if (line?.openItem) this.store.setOpenPrice(d.lineId, price, 0);
    else this.store.setOpenPrice(d.lineId, price, addOns);
    this.priceDraft.set(null);
  }
  async openOpenItem() {
    if (!this.canAddOpenItem()) return;
    this.openItemError.set('');
    this.openItemSearch.set('');
    this.pastOpenItems.set([]);
    this.openItemDraft.set({ name: '', price: '', quantity: 1, stationId: '' });
    const scope = this.scope();
    if (!scope) return;
    const headers = { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId };
    // The list is a shortcut only: if it cannot be read, a new item can still be typed.
    void firstValueFrom(this.http.get<PastOpenItem[]>(environment.apiBaseUrl + '/tenants/current/dining/open-items', { headers }))
      .then(items => { if (this.scope() === scope) this.pastOpenItems.set(items); })
      .catch(() => undefined);
    try {
      const stations = await firstValueFrom(this.http.get<KitchenStation[]>(
        environment.apiBaseUrl + '/tenants/current/kitchen-stations', { headers, params: { outletId: scope.outletId } }));
      const usable = stations.filter(s => s.isActive && (!s.outletId || s.outletId === scope.outletId)).sort((a, b) => a.sortOrder - b.sortOrder);
      const station = usable.find(s => s.name.trim().toLowerCase() === 'main kitchen') ?? usable[0];
      if (station) this.openItemDraft.update(d => d && { ...d, stationId: station.id });
      else this.openItemError.set('There is no active kitchen station. Add one in Setup first.');
    } catch {
      this.openItemError.set('Kitchen stations could not be loaded.');
    }
  }
  addPastOpenItem(item: PastOpenItem) {
    const stationId = this.openItemDraft()?.stationId;
    if (!stationId) return;
    this.store.add(openItemLine(item.name, item.price, 1, stationId));
    this.openItemDraft.set(null);
  }
  patchOpenItem(part: Partial<{ name: string; price: string; quantity: number; stationId: string }>) {
    this.openItemDraft.update(d => d && { ...d, ...part });
  }
  openItemQuantity(delta: number) {
    this.openItemDraft.update(d => d && { ...d, quantity: Math.min(MAX_QUANTITY, Math.max(1, d.quantity + delta)) });
  }
  readonly openItemValid = computed(() => {
    const d = this.openItemDraft();
    return !!d && d.name.trim().length > 0 && d.name.trim().length <= 200 && parseOpenPrice(d.price) !== null && !!d.stationId;
  });
  saveOpenItem() {
    const d = this.openItemDraft(), price = parseOpenPrice(d?.price ?? '');
    if (!d || price === null || !this.openItemValid()) return;
    this.store.add(openItemLine(d.name, price, d.quantity, d.stationId));
    this.openItemDraft.set(null);
  }
  openNote(lineId: string | null, name = '') {
    const text = lineId === null ? (this.store.cart().orderNote ?? '') : (this.store.cart().lines.find(l => l.lineId === lineId)?.notes ?? '');
    this.noteDraft.set({ lineId, heading: lineId === null ? 'Note for the whole order' : `Note · ${name}`, text });
  }
  noteLimit() { return this.noteDraft()?.lineId === null ? MAX_ORDER_NOTE : MAX_NOTE; }
  noteText(text: string) { this.noteDraft.update(d => d && { ...d, text: text.slice(0, this.noteLimit()) }); }
  /** Picking a quick note adds it to what is typed; picking it again does nothing. */
  pickNote(option: string) {
    const d = this.noteDraft();
    if (!d || !option) return;
    const parts = d.text.split(',').map(s => s.trim()).filter(Boolean);
    if (!parts.includes(option)) this.noteText([...parts, option].join(', '));
  }
  saveNote() {
    const d = this.noteDraft();
    if (!d) return;
    if (d.lineId === null) this.store.setOrderNote(d.text.trim()); else this.store.setNote(d.lineId, d.text.trim());
    this.noteDraft.set(null);
  }
  hasNote(text: string | undefined) { return !!text?.trim(); }

  // ---- cancelling something already sent ----
  /** Cooking has started, so the guest may still be charged and a manager must approve. */
  cooking(line: TicketLine) { return line.kitchenStatus !== 'queued' && line.kitchenStatus !== 'not_sent'; }
  needsApproval(d: CancelDraft) { return this.cooking(d.line) && !this.canCancelAlone(); }
  openCancel(line: TicketLine) {
    this.cancelDraft.set({ line, operationId: newId(), quantity: line.quantity, reason: '', note: '', outcome: 'no_charge', employeeId: '', pin: '', error: '', busy: false, unknown: false });
  }
  patchCancel(patch: Partial<CancelDraft>) { this.cancelDraft.update(d => d && !d.busy ? { ...d, ...patch } : d); }
  cancelQuantity(delta: number) {
    const d = this.cancelDraft();
    if (d) this.patchCancel({ quantity: Math.min(d.line.quantity, Math.max(1, d.quantity + delta)) });
  }
  cancelValid(d: CancelDraft) {
    if (!d.reason || (d.reason === 'other' && !d.note.trim())) return false;
    return !this.needsApproval(d) || (d.employeeId.trim().length > 0 && /^[0-9]{6}$/.test(d.pin)) || !!d.unknown;
  }
  async submitCancel() {
    const d = this.cancelDraft();
    if (!d || d.busy || !d.reason || !this.cancelValid(d)) return;
    this.cancelDraft.set({ ...d, busy: true, error: '' });
    const result = await this.store.cancelItem(d.line.itemId, {
      operationId: d.operationId, quantity: d.quantity, reasonCode: d.reason, note: d.note.trim() || null,
      outcome: this.cooking(d.line) ? d.outcome : 'no_charge',
      ...(this.needsApproval(d) ? { approverEmployeeId: d.employeeId.trim(), approverPin: d.pin } : {}),
    });
    if (result.status === 'done') { this.cancelDraft.set(null); this.toast.success('Item cancelled. The kitchen was told.'); return; }
    // A refusal created nothing, so the next try is a fresh cancel. After a lost reply the same id is kept so it can never double up.
    this.cancelDraft.update(x => x && { ...x, busy: false, error: result.message, unknown: result.status === 'unknown',
      operationId: result.status === 'unknown' ? x.operationId : newId(), pin: result.code.startsWith('approval') ? '' : x.pin });
  }

  // ---- reprinting ----
  prints(round: TicketRound) { return round.prints.reduce((sum, p) => sum + p.jobs, 0); }
  /** Printed, Print queued, Print failed, or Not printed. Always shown so a missed slip is obvious. */
  printState(round: TicketRound): 'printed' | 'queued' | 'failed' | 'not_printed' {
    if (!round.prints.length || round.prints.every(p => p.jobs === 0)) return 'not_printed';
    if (round.prints.some(p => p.lastStatus === 'failed')) return 'failed';
    if (round.prints.every(p => p.lastStatus === 'printed')) return 'printed';
    return 'queued';
  }
  printLabel(round: TicketRound) {
    const state = this.printState(round);
    if (state === 'not_printed') return 'Not printed';
    if (state === 'failed') return 'Print failed';
    if (state === 'queued') return 'Print queued';
    const jobs = Math.max(...round.prints.map(p => p.jobs));
    return jobs > 1 ? `Printed ${jobs} times` : 'Printed';
  }
  async reprint(round: TicketRound) {
    let ok = true;
    for (const p of round.prints) ok = (await this.store.reprint(p.ticketId)) && ok;
    if (ok) this.toast.success('Reprint queued.');
  }

  // ---- older items that were never sent ----
  async sendOlder(round: TicketRound, print: boolean) {
    if (await this.store.sendOlder(round.orderId, print)) this.toast.success(print ? 'Sent to kitchen. Print queued.' : 'Sent to kitchen.');
  }

  // ---- settle ----
  /** Sends the KOT for anything not sent yet, then opens the payment dialog. */
  async payNow() {
    if (!this.canPayAtOnce() || this.starting() || this.store.sendState() === 'sending') return;
    if (this.store.cart().lines.length) {
      if (!this.readyToSend()) return;
      if (this.newOrder()) { await this.sendNew(true, true); return; }
      const outcome = await this.store.send(true);
      this.afterSend(outcome, true);
      if (outcome !== 'sent') { this.notPaid(outcome); return; }
    }
    this.openPrint(true);
  }
  private notPaid(outcome: string) {
    this.toast.error(outcome === 'queued' ? 'Not paid yet. Take the payment once the order has reached the kitchen.'
      : 'The KOT was not sent, so nothing was billed or charged. Tap Settle to try again.');
  }

  // ---- hold ----
  private heldStoreKey(scope: { tenantId: string; outletId: string; userId: string }) {
    return heldKey(scope.tenantId, scope.outletId, deviceOrderOwner(scope.userId));
  }
  private keepHeld(next: readonly HeldOrder[]): boolean {
    const scope = this.scope();
    if (!scope || !saveHeld(this.storage, this.heldStoreKey(scope), next)) return false;
    this.held.set(next);
    return true;
  }
  /** The order on screen, as it would be held. */
  private snapshot(): HeldOrder {
    const table = this.orderType() === 'dine-in' ? this.floorTables().find(t => t.tableId === this.pickedTable()) : undefined;
    return { id: newId(), at: new Date().toISOString(), orderType: this.orderType(), tableId: table?.tableId ?? '', tableLabel: table?.label ?? '',
      delivery: { phone: this.deliveryPhone(), name: this.deliveryName(), address: this.deliveryAddress() }, cart: this.store.cart(),
      guests: this.pendingGuests(), customer: this.pendingCustomer(), waiter: this.pendingWaiter() };
  }
  hold() {
    if (!this.newOrder() || this.store.locked() || !this.store.cart().lines.length) return;
    if (this.held().length >= MAX_HELD) { this.toast.error('Too many held orders. Resume or discard one first.'); return; }
    if (!this.keepHeld([...this.held(), this.snapshot()])) { this.toast.error('This device could not hold the order. It is still on screen.'); return; }
    this.store.takeNew();
    this.pickedTable.set(''); this.deliveryPhone.set(''); this.deliveryName.set(''); this.deliveryAddress.set('');
    this.orderType.set('dine-in'); this.sheetOpen.set(false);
    this.pendingGuests.set(null); this.pendingCustomer.set(null); this.pendingWaiter.set(null); this.customerAllergy.set(null);
    this.toast.success('Order held on this device.');
  }
  /** Brings a held order back. Whatever is on screen is held in its place, so nothing typed is lost. */
  resume(entry: HeldOrder) {
    if (!this.newOrder() || this.store.locked()) return;
    const rest = this.held().filter(h => h.id !== entry.id);
    const next = this.store.cart().lines.length ? [...rest, this.snapshot()] : rest;
    if (!this.keepHeld(next)) { this.toast.error('This device could not swap the orders. Nothing changed.'); return; }
    this.orderType.set(entry.orderType);
    this.pendingGuests.set(entry.guests ?? null); this.pendingCustomer.set(entry.customer ?? null); this.pendingWaiter.set(entry.waiter ?? null); this.customerAllergy.set(null);
    this.deliveryPhone.set(entry.delivery.phone); this.deliveryName.set(entry.delivery.name); this.deliveryAddress.set(entry.delivery.address);
    this.pickedTable.set(this.openTables().some(t => t.tableId === entry.tableId) ? entry.tableId : '');
    this.store.putNew(entry.cart);
    this.heldListOpen.set(false); this.sheetOpen.set(true);
    this.openRunningTable();
  }
  async discardHeld(entry: HeldOrder) {
    const ok = await this.confirm.ask({ title: 'Discard this held order?', message: `${heldPlace(entry)}, ${heldCount(entry)} ${heldCount(entry) === 1 ? 'item' : 'items'}. This cannot be undone.`, confirmLabel: 'Discard', cancelLabel: 'Keep it' });
    if (ok) this.keepHeld(this.held().filter(h => h.id !== entry.id));
    if (!this.held().length) this.heldListOpen.set(false);
  }

  // ---- sending ----
  async send(print: boolean) {
    if (!this.readyToSend()) return;
    if (this.newOrder()) { await this.sendNew(print); return; }
    const outcome = await this.store.send(print);
    this.afterSend(outcome, print);
  }
  /** First KOT of a new order: start the token or take the table, send, then carry on from that order's own ticket. */
  private async sendNew(print: boolean, pay = false) {
    const scope = this.scope();
    if (!scope) return;
    this.starting.set(true); this.store.error.set('');
    try {
      let session = '';
      const table = this.orderType() === 'dine-in' ? this.targetTable() : null;
      const waiter = table ? this.pendingWaiter() : null;
      const guests = table && table.status !== 'occupied' ? this.pendingGuests() : null;
      const customer = this.orderType() === 'delivery' ? null : this.pendingCustomer();
      let label = table?.label ?? '';
      if (this.orderType() === 'takeaway') {
        const token = await this.startTakeaway(scope);
        if (!token) return;
        session = token.sessionId; label = `Takeaway ${token.tokenNumber}`;
      } else if (this.orderType() === 'delivery') {
        const order = await this.startDelivery(scope);
        if (!order) return;
        session = order.sessionId; label = `Delivery ${order.tokenNumber}`;
      } else if (table?.sessionId) session = table.sessionId;
      if (!this.store.assign(session ? { session } : { table: table!.tableId })) {
        this.store.error.set('An earlier send there is not confirmed yet. Open it from Tables first.');
        return;
      }
      this.store.setLabel(label);
      const outcome = await this.store.send(print);
      this.afterSend(outcome, print);
      if (outcome === 'refused') this.toast.error(this.store.error());
      session ||= this.store.startedSession();
      if (outcome === 'sent' && session) await this.saveDetails(scope, session, guests, customer, waiter);
      else if (outcome === 'queued' && (guests !== null || customer || waiter)) this.toast.error('Guests, customer and waiter are not saved yet. Add them on the order once it has gone.');
      if (pay) {
        if (outcome === 'sent' && session) this.settleNext.keep(session);
        else this.notPaid(outcome);
      }
      if (session) await this.router.navigate(['/ticket/session', session], { queryParams: { outlet: scope.outletId } });
      else await this.router.navigate(['/pos'], { queryParams: { table: table!.tableId } });
    } finally { this.starting.set(false); }
  }
  /** Uses the same saved retry key as the takeaway list, so a lost reply gives back the same token, never a second one. */
  private async startTakeaway(scope: { tenantId: string; outletId: string; userId: string }): Promise<TakeawaySession | null> {
    const key = ['hos_takeaway_open_v1', scope.userId, scope.tenantId, scope.outletId].join(':');
    try {
      let id = sessionStorage.getItem(key);
      if (!id) { id = newId(); sessionStorage.setItem(key, id); }
      const opened = await firstValueFrom(this.floor.openTakeaway(scope, id, null));
      if (!validTakeaway(opened)) throw new Error('Invalid takeaway');
      sessionStorage.removeItem(key);
      return opened;
    } catch (e) {
      const status = e instanceof HttpErrorResponse ? e.status : -1;
      if (status >= 400 && status < 500 && status !== 408 && status !== 409) sessionStorage.removeItem(key);
      this.store.error.set('The takeaway could not be started. Your items are still here. Try again.');
      return null;
    }
  }
  private async startDelivery(scope: { tenantId: string; outletId: string; userId: string }): Promise<DeliverySession | null> {
    const customer = normalizeDiningCustomer(this.deliveryPhone(), this.deliveryName());
    const address = normalizeDeliveryAddress(this.deliveryAddress());
    if (!customer?.name || !address) {
      this.store.error.set('Enter the customer phone, name and delivery address before sending.');
      return null;
    }
    const key = ['hos_delivery_open_v1', scope.userId, scope.tenantId, scope.outletId].join(':');
    try {
      let id = sessionStorage.getItem(key);
      if (!id) { id = newId(); sessionStorage.setItem(key, id); }
      const opened = await firstValueFrom(this.floor.openDelivery(scope, id, customer, address));
      if (!validDelivery(opened)) throw new Error('Invalid delivery');
      sessionStorage.removeItem(key);
      return opened;
    } catch (e) {
      const status = e instanceof HttpErrorResponse ? e.status : -1;
      if (status >= 400 && status < 500 && status !== 408 && status !== 409) sessionStorage.removeItem(key);
      this.store.error.set('The delivery could not be started. Your items are still here. Try again.');
      return null;
    }
  }
  async retry() { this.afterSend(await this.store.retry(), true); }
  private afterSend(outcome: string, print: boolean) {
    if (outcome === 'sent') this.toast.success(print ? 'Sent to kitchen. Print queued.' : 'Sent to kitchen.');
    if (outcome === 'queued') this.toast.success('No connection. Saved on this device; it will send by itself.');
    // A price change means the menu on screen is old, so reload it before the next try.
    if (outcome === 'refused' && ['price_changed', 'price_required', 'item_unavailable', 'not_on_sale'].includes(this.store.refusal())) {
      const scope = this.scope();
      if (scope) this.loadMenu(scope, this.session());
    }
  }
  /** Frees a table that owes nothing. */
  async freeEmptyTable() {
    const scope = this.scope(), table = this.table();
    if (!scope || !table || !this.canFreeTable() || this.freeingTable()) return;
    this.freeingTable.set(true);
    try {
      const now = await firstValueFrom(this.floor.getOne(scope.tenantId, scope.outletId, table.tableId));
      if (now.sessionId === this.session()) await firstValueFrom(this.floor.change(scope.tenantId, scope.outletId, table.tableId, 'close', now.version));
      this.toast.success(`Table ${table.label} is free.`);
      void this.router.navigateByUrl('/live-tables');
    } catch (e) { this.store.error.set(describeError(e)); }
    finally { this.freeingTable.set(false); }
  }
  /** Starts the next order on a table whose visit has closed, with any dishes typed since. */
  newOrderHere() {
    const table = this.lastTable?.session === this.session() ? this.lastTable.table : null;
    if (table && this.store.carryTo(table.tableId)) void this.router.navigate(['/pos'], { queryParams: { table: table.tableId } });
  }
  putBack(id: string) { if (this.store.putBack(id)) this.toast.success('Items are back in the cart.'); }
  reload() { void this.store.refresh(); const s = this.scope(); if (s) this.loadMenu(s, this.session()); }
  onBillSettled() {
    this.settleReturn = this.delivery() ? 'delivery' : this.takeaway() ? 'takeaway' : 'dine-in';
    this.reload();
  }

  openPrint(settle = false) {
    const table = this.table();
    this.printOrder.set({ sessionId: this.session(), label: table ? `Table ${table.label}` : this.title(), tableId: table?.tableId ?? null,
      type: table ? 'dine-in' : this.delivery() ? 'delivery' : this.takeaway() ? 'takeaway' : 'dine-in', settle });
  }
  closePrint() { this.printOrder.set(null); void this.store.refresh(); }
  billPrinted() { this.closePrint(); this.toast.success('Bill sent to the printer.'); }

  /** Closing the bill dialog after settle returns to the floor, the same as Done. */
  closeBillDialog() {
    if (this.billDialog()?.justSettled()) { this.billDialog()!.leaveNow(); return; }
    this.billOpen.set(false);
  }

  /** Dine-in goes back to Live tables; takeaway goes back to the takeaway list. */
  returnAfterSettle() {
    if (this.returningAfterSettle) return;
    this.returningAfterSettle = true;
    this.billOpen.set(false); this.printOrder.set(null);
    if (this.settleReturn === 'delivery' || this.delivery()) void this.router.navigate(['/pos'], { queryParams: { mode: 'delivery' } });
    else if (this.settleReturn === 'takeaway' || this.takeaway()) void this.router.navigate(['/pos'], { queryParams: { mode: 'takeaway' } });
    else void this.router.navigateByUrl('/live-tables');
  }
}
