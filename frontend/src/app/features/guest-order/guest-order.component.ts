import { ScopedRefresh } from '../../core/tenant/scoped-refresh';
import { CurrencyPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, NgZone, OnInit, computed, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute } from '@angular/router';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { ModalComponent } from '../../shared/ui/modal.component';
import {
  GuestCart, MAX_LINES, MAX_NOTES, MAX_QUANTITY, addLine, cartTotal, emptyCart, loadCart, loadGuestKey, needsChoice, priceLine, pruneCart,
  saveCart, setNotes, setQuantity, toSubmission
} from './guest-cart';
import { GuestDishComponent } from './guest-dish.component';
import { GuestMenu, GuestMenuItem, GuestOrder, GuestOrderLine } from './guest-order.models';
import { GuestOrderService } from './guest-order.service';

const REFRESH_MS = 10_000;

const STATUS_TEXT: Record<GuestOrder['status'], string> = {
  waiting: 'Sent. Waiting for staff to accept it.',
  accepted: 'Accepted. The kitchen has your order.',
  declined: 'Not accepted.',
  expired: 'Staff did not see this order in time. Please ask a staff member.'
};

/** The page a guest gets by scanning the code on a table: the menu, their order, and what happened to it. */
@Component({
  selector: 'app-guest-order',
  standalone: true,
  imports: [CurrencyPipe, GuestDishComponent, ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guest-order.component.html',
  styleUrl: './guest-order.component.css'
})
export class GuestOrderComponent implements OnInit {
  private readonly api = inject(GuestOrderService);
  private readonly title = inject(Title);
  private readonly token = inject(ActivatedRoute).snapshot.paramMap.get('token') ?? '';
  private readonly guestKey = loadGuestKey(localStorage);

  readonly maxQuantity = MAX_QUANTITY;
  readonly maxNotes = MAX_NOTES;
  readonly statusText = STATUS_TEXT;
  readonly needsChoice = needsChoice;

  readonly menu = signal<GuestMenu | null>(null);
  readonly orders = signal<GuestOrder[]>([]);
  readonly cart = signal<GuestCart>(loadCart(localStorage, this.token));
  readonly loadError = signal<string | null>(null);
  readonly sendError = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly sending = signal(false);
  readonly cartOpen = signal(false);
  readonly choosing = signal<GuestMenuItem | null>(null);
  /** Photos that did not load, such as one behind a link that no longer works. */
  readonly brokenPhotos = signal<ReadonlySet<string>>(new Set());
  readonly search = signal('');
  readonly vegOnly = signal(false);

  readonly categories = computed(() => {
    const words = this.search().trim().toLowerCase();
    return (this.menu()?.categories ?? [])
      .map(category => ({ ...category, items: category.items.filter(item =>
        (!this.vegOnly() || item.dietaryType === 'veg' || item.dietaryType === 'vegan') && (!words || item.name.toLowerCase().includes(words))) }))
      .filter(category => category.items.length);
  });
  readonly lines = computed(() => {
    const menu = this.menu();
    return menu ? this.cart().lines.flatMap(line => priceLine(menu, line) ?? []) : [];
  });
  readonly total = computed(() => cartTotal(this.lines()));
  readonly count = computed(() => this.lines().reduce((sum, row) => sum + row.line.quantity, 0));
  readonly inCart = computed(() => {
    const counts = new Map<string, number>();
    for (const { line } of this.lines()) counts.set(line.menuItemId, (counts.get(line.menuItemId) ?? 0) + line.quantity);
    return counts;
  });
  readonly canOrder = computed(() => !!this.menu() && !this.menu()!.orderingNote);

  constructor() {
    // Outside Angular's zone, so a tick with nothing to check redraws nothing.
    const check = () => {
      if (!document.hidden && (this.retryOrders || this.orders().some(order => order.status === 'waiting'))) {
        void this.refreshOrders();
      }
    };
    const timer = inject(NgZone).runOutsideAngular(() => setInterval(check, REFRESH_MS));
    document.addEventListener('visibilitychange', check);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      this.reads.reset();
    });
  }

  async ngOnInit(): Promise<void> {
    await Promise.all([this.loadMenu(), this.refreshOrders()]);
  }

  async loadMenu(): Promise<void> {
    this.loadError.set(null);
    try {
      const menu = await this.api.menu(this.token);
      const { cart, removed } = pruneCart(menu, this.cart());
      if (removed) {
        this.setCart(cart);
        this.notice.set(removed === 1 ? 'A dish in your order is no longer available and was removed.'
          : `${removed} dishes in your order are no longer available and were removed.`);
      }
      this.menu.set(menu);
      this.title.setTitle(menu.restaurantName + ' menu');
    } catch (error) {
      this.loadError.set(extractApiErrorMessage(error));
    }
  }

  hidePhoto(id: string): void {
    this.brokenPhotos.update((ids) => new Set([...ids, id]));
  }

  dietLabel(type: string): string {
    return ({ veg: 'Veg', vegan: 'Vegan', egg: 'Contains egg', non_veg: 'Non-veg' } as Record<string, string>)[type] ?? '';
  }

  choices(line: GuestOrder['lines'][number]): string {
    return [line.variantName, ...line.optionNames].filter(Boolean).join(', ');
  }

  lowestPrice(item: GuestMenuItem): number {
    return Math.min(...item.variants.map(variant => variant.price));
  }

  showCategory(id: string): void {
    document.getElementById('guest-category-' + id)?.scrollIntoView({ block: 'start' });
  }

  pick(item: GuestMenuItem): void {
    if (needsChoice(item)) this.choosing.set(item);
    else this.add({ menuItemId: item.id, variantId: null, modifierOptionIds: [], quantity: 1, notes: null });
  }

  add(line: GuestOrderLine): void {
    const next = addLine(this.cart(), line);
    this.notice.set(next === this.cart() ? `One order can hold ${MAX_LINES} different dishes. Send this one first.` : null);
    this.setCart(next);
    this.choosing.set(null);
  }

  // Lines on screen and in the cart are matched by the line itself, because a line the menu dropped is not shown.
  changeQuantity(line: GuestOrderLine, quantity: number): void {
    this.setCart(setQuantity(this.cart(), this.cart().lines.indexOf(line), quantity));
    if (!this.cart().lines.length) this.cartOpen.set(false);
  }

  changeNotes(line: GuestOrderLine, notes: string): void {
    this.setCart(setNotes(this.cart(), this.cart().lines.indexOf(line), notes));
  }

  openCart(): void {
    this.sendError.set(null);
    this.cartOpen.set(true);
  }

  closeCart(): void {
    if (!this.sending()) this.cartOpen.set(false);
  }

  async send(): Promise<void> {
    if (this.sending() || !this.lines().length || !this.canOrder()) return;
    this.sending.set(true);
    this.sendError.set(null);
    this.notice.set(null);
    const submission = toSubmission(this.cart(), this.total());
    try {
      const order = await this.api.place(this.token, this.guestKey, submission);
      this.sent(order);
    } catch (error) {
      // The reply can be lost after the order was saved, so check before telling the guest to try again.
      await this.refreshOrders();
      const saved = this.orders().find(order => order.id === submission.requestId);
      if (saved) this.sent(saved);
      else {
        this.sendError.set(extractApiErrorMessage(error));
        // Prices, sold out dishes or the table's bill may have changed.
        if (error instanceof HttpErrorResponse && [404, 409].includes(error.status)) await this.loadMenu();
      }
    } finally {
      this.sending.set(false);
    }
  }

  private sent(order: GuestOrder): void {
    // A history request started before submission cannot include this new order.
    this.reads.reset();
    this.retryOrders = false;
    this.orders.update(orders => [order, ...orders.filter(row => row.id !== order.id)]);
    this.setCart(emptyCart());
    this.cartOpen.set(false);
    window.scrollTo({ top: 0 });
  }

  private readonly reads = new ScopedRefresh();
  private retryOrders = false;

  private refreshOrders(): Promise<void> {
    return this.reads.run(async current => {
      try {
        const orders = await this.api.orders(this.token, this.guestKey);
        if (current()) {
          this.orders.set(orders);
          this.retryOrders = false;
        }
      } catch {
        if (current()) this.retryOrders = true;
      }
    });
  }

  private setCart(cart: GuestCart): void {
    this.cart.set(cart);
    saveCart(localStorage, this.token, cart);
  }
}
