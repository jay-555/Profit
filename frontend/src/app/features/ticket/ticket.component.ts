import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PermissionService } from '../../core/auth/permission.service';
import { AuthService } from '../../core/auth/auth.service';
import { MenuCategory, MenuItem } from '../../core/models/menu.models';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { LiveTable, LiveTablesService, TakeawaySession, validTakeaway } from '../../core/tenant/live-tables.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { ModalComponent } from '../../shared/ui/modal.component';
import { ToastService } from '../../shared/ui/toast.service';
import { CustomDish, estimatedTotal, validCustomization } from '../orders/order-customization';
import { EffectivePrices, browseMenu, browseWaiterMenu } from '../orders/order-menu';
import { lineFor, lineTotal, needsChoice, repeatRound } from './ticket-cart';
import { TicketStore } from './ticket.store';

/** Quick notes for the kitchen. One tap fills the note; staff can still type anything. */
export const NOTE_CHIPS = ['No onion', 'Less spicy', 'Extra spicy', 'No sugar', 'Pack separately'] as const;

const KITCHEN_LABEL: Record<string, string> = { not_sent: 'Not sent', queued: 'Sent to kitchen', preparing: 'Preparing', ready: 'Ready', served: 'Served' };

interface Choice { dish: CustomDish; variantId: string | null; optionIds: string[]; quantity: number; notes: string; }

/** One screen for a table: pick dishes, see what was already sent, send, then go to the bill. */
@Component({
  selector: 'app-ticket',
  standalone: true,
  imports: [ModalComponent, RouterLink, CurrencyPipe, DatePipe],
  providers: [TicketStore, LiveTablesRealtimeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './ticket.component.html',
  styleUrl: './ticket.component.css',
})
export class TicketComponent {
  readonly store = inject(TicketStore);
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly floor = inject(LiveTablesService);
  private readonly realtime = inject(LiveTablesRealtimeService);
  private readonly toast = inject(ToastService);
  private readonly permissions = inject(PermissionService);
  private readonly tenant = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  readonly session = computed(() => this.params().get('sessionId') ?? '');
  readonly noteChips = NOTE_CHIPS;

  readonly scope = computed(() => {
    const t = this.tenant.activeTenant(), o = this.outlets.selected(), u = this.auth.user();
    return t && o?.isActive && o.tenantId === t.tenantId && u ? { tenantId: t.tenantId, outletId: o.id, userId: u.id } : null;
  }, { equal: (a, b) => a === b || (!!a && !!b && a.tenantId === b.tenantId && a.outletId === b.outletId && a.userId === b.userId) });

  readonly canSee = computed(() => this.permissions.hasAllPermissions(['orders:read', 'menu:read', 'tables:read']));
  readonly canSend = computed(() => this.permissions.hasAllPermissions(['orders:create', 'kot:create']));
  readonly canBill = computed(() => this.permissions.hasPermission('billing:read'));

  readonly dishes = signal<CustomDish[]>([]);
  readonly categories = signal<{ id: string; name: string }[]>([]);
  readonly table = signal<LiveTable | null>(null);
  readonly takeaway = signal<TakeawaySession | null>(null);
  readonly menuError = signal('');
  readonly menuLoading = signal(false);
  readonly category = signal('');
  readonly search = signal('');
  readonly choice = signal<Choice | null>(null);
  readonly skipped = signal<string[]>([]);

  readonly visible = computed(() => {
    const q = this.search().trim().toLowerCase(), c = this.category();
    return this.dishes().filter(d => (!c || d.categoryId === c) && d.name.toLowerCase().includes(q));
  });
  readonly lastRound = computed(() => this.store.ticket()?.rounds.at(-1));
  readonly sentSubtotal = computed(() => this.store.ticket()?.subtotal ?? 0);
  readonly grandTotal = computed(() => this.sentSubtotal() + this.store.total());
  readonly choiceValid = computed(() => {
    const c = this.choice();
    return !!c && validCustomization(c.dish, c.variantId, c.optionIds, c.quantity, c.notes);
  });
  readonly choiceTotal = computed(() => {
    const c = this.choice();
    return c ? estimatedTotal(c.dish, c.variantId, c.optionIds, c.quantity) : 0;
  });
  readonly title = computed(() => {
    const t = this.table(), k = this.takeaway();
    return t ? t.label : k ? `Takeaway token ${k.tokenNumber}` : 'Table';
  });
  readonly subtitle = computed(() => {
    const t = this.table(), k = this.takeaway();
    if (t) return `${t.areaName}${t.guestCount ? ` · ${t.guestCount} guests` : ''}`;
    return k?.customerName ?? '';
  });
  readonly billLink = computed(() => ['/pos/session', this.session()]);

  readonly lineTotal = lineTotal;
  kitchenLabel = (status: string) => KITCHEN_LABEL[status] ?? status;

  constructor() {
    effect(() => {
      const scope = this.scope(), session = this.session();
      if (!scope || !session || !this.canSee()) return;
      untracked(() => {
        void this.store.open(scope, session);
        this.loadMenu(scope, session);
        const stop = this.realtime.connect(scope.tenantId, scope.outletId, scope.userId, () => void this.store.refresh(),
          () => void this.store.refresh(), () => void this.store.refresh(), () => void this.store.refresh());
        this.destroyRef.onDestroy(stop);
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
      floor: this.floor.get(scope.tenantId, scope.outletId),
      takeaways: this.floor.readTakeaways(scope).pipe(catchError(() => of([] as TakeawaySession[]))),
    }).subscribe({
      next: r => {
        try {
          const menu = browseWaiterMenu(r.categories, r.items, scope, r.prices);
          this.dishes.set(menu.items);
          this.categories.set(menu.categories.map(c => ({ id: c.id, name: c.name })));
        } catch { this.menuError.set('Menu prices could not be checked. Reload to try again.'); }
        this.table.set(r.floor.find(t => t.sessionId === session && t.status === 'occupied') ?? null);
        this.takeaway.set((Array.isArray(r.takeaways) ? r.takeaways : []).find(t => validTakeaway(t) && t.sessionId === session) ?? null);
        this.menuLoading.set(false);
      },
      error: () => { this.menuLoading.set(false); this.menuError.set('The menu could not be loaded. Reload to try again.'); },
    });
  }

  // ---- adding dishes ----
  tapDish(dish: CustomDish) {
    if (!dish.available || this.store.locked()) return;
    if (needsChoice(dish)) { this.openChoice(dish); return; }
    this.store.add(lineFor(dish, null, []));
  }
  openChoice(dish: CustomDish) {
    const variant = dish.variants.find(v => v.isAvailable)?.id ?? null;
    this.choice.set({ dish, variantId: dish.variants.length ? variant : null, optionIds: [], quantity: 1, notes: '' });
  }
  pickVariant(id: string) { this.choice.update(c => c && { ...c, variantId: id }); }
  toggleOption(groupId: string, optionId: string, single: boolean) {
    this.choice.update(c => {
      if (!c) return c;
      const group = c.dish.groups.find(g => g.id === groupId);
      const inGroup = new Set(group?.options.map(o => o.id));
      const has = c.optionIds.includes(optionId);
      let ids = c.optionIds;
      if (single) ids = [...ids.filter(i => !inGroup.has(i)), optionId];
      else ids = has ? ids.filter(i => i !== optionId) : [...ids, optionId];
      return { ...c, optionIds: ids };
    });
  }
  chosen(id: string) { return this.choice()?.optionIds.includes(id) ?? false; }
  choiceQuantity(delta: number) { this.choice.update(c => c && { ...c, quantity: Math.min(99, Math.max(1, c.quantity + delta)) }); }
  choiceNotes(value: string) { this.choice.update(c => c && { ...c, notes: value.slice(0, 500) }); }
  confirmChoice() {
    const c = this.choice();
    if (!c || !this.choiceValid()) return;
    this.store.add(lineFor(c.dish, c.variantId, c.optionIds, c.quantity, c.notes));
    this.choice.set(null);
  }

  // ---- the new items ----
  step(lineId: string, quantity: number) { this.store.setQuantity(lineId, quantity); }
  addNoteChip(lineId: string, current: string, chip: string) {
    const parts = current.split(',').map(s => s.trim()).filter(Boolean);
    this.store.setNote(lineId, parts.includes(chip) ? parts.filter(p => p !== chip).join(', ') : [...parts, chip].join(', '));
  }
  hasChip(current: string, chip: string) { return current.split(',').map(s => s.trim()).includes(chip); }
  repeatLast() {
    const result = repeatRound(this.lastRound(), this.dishes());
    this.store.addMany(result.lines);
    this.skipped.set(result.skipped);
  }

  // ---- sending ----
  async send(print: boolean) {
    const outcome = await this.store.send(print);
    this.afterSend(outcome, print);
  }
  async retry() { this.afterSend(await this.store.retry(), true); }
  private afterSend(outcome: string, print: boolean) {
    this.skipped.set([]);
    if (outcome === 'sent') this.toast.success(print ? 'Sent to kitchen. Print queued.' : 'Sent to kitchen.');
    // A price change means the menu on screen is old, so reload it before the next try.
    if (outcome === 'refused' && ['price_changed', 'item_unavailable'].includes(this.store.refusal())) {
      const scope = this.scope();
      if (scope) this.loadMenu(scope, this.session());
    }
  }
  reload() { void this.store.refresh(); const s = this.scope(); if (s) this.loadMenu(s, this.session()); }
}
