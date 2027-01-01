import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { OrderHeader } from '../../core/models/order.models';
import { OrdersService } from '../../core/tenant/orders.service';
import { KotDispatchComponent } from '../orders/kot-dispatch.component';
import { OrderBillComponent } from '../orders/order-bill.component';
import { OrderKitchenStatusComponent } from '../orders/order-kitchen-status.component';

const LABEL: Record<string, string> = { draft: 'Not sent', confirmed: 'To bill', completed: 'Paid' };

/**
 * Bills a table opened before one-bill checkout, inside the bill dialog. The database fixes how a table is billed when it
 * opens, so these can only be billed one KOT at a time. Nothing here is needed once no such table is open.
 */
@Component({
  selector: 'app-older-table-bill',
  standalone: true,
  imports: [OrderBillComponent, OrderKitchenStatusComponent, KotDispatchComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (loading()) { <p class="ot-muted" role="status">Loading the KOTs on this table…</p> }
    @else if (error()) {
      <p class="ot-note" role="alert">{{ error() }}</p>
      <button type="button" class="ot-btn" (click)="load()">Try again</button>
    } @else if (!orders().length) {
      <p class="ot-note">There is nothing to bill on this table yet.</p>
    } @else {
      <p class="ot-note">This table was opened before one-bill checkout, so each KOT is billed on its own.</p>
      <div class="ot-list" role="group" aria-label="KOTs on this table">
        @for (o of orders(); track o.id) {
          <button type="button" class="ot-btn" [attr.data-order]="o.id" [attr.aria-pressed]="o.id === selectedId()" (click)="select(o.id)">
            {{ name(o) }} · {{ label(o.status) }}
          </button>
        }
      </div>
      @for (o of shown(); track o.id) {
        @if (o.status === 'draft') {
          <p class="ot-muted">These items were never sent to the kitchen. Close this bill and send them from the ticket, or remove them.</p>
          @if (canRemove()) {
            @if (removing()) {
              <p class="ot-note" role="alert">Remove these unsent items? This cannot be undone.</p>
              <button type="button" class="ot-btn" data-action="confirm-remove" [disabled]="busy()" (click)="remove(o)">Yes, remove them</button>
              <button type="button" class="ot-btn" [disabled]="busy()" (click)="removing.set(false)">Keep them</button>
            } @else {
              <button type="button" class="ot-btn" data-action="remove-draft" (click)="removing.set(true)">Remove unsent items</button>
            }
          } @else { <p class="ot-muted">Ask a manager to remove them.</p> }
          @if (removeError()) { <p class="ot-note" role="alert">{{ removeError() }}</p> }
        } @else {
          @if (o.status === 'confirmed' && canReadKitchen()) {
            <app-order-kitchen-status [scope]="scope()" [orderId]="o.id" [revision]="kitchenRevision()"
              (checked)="kitchenChecked.set($event)" (verified)="kitchenSent.set($event)" (allServed)="kitchenServed.set($event)" />
            @if (canSend() && kitchenChecked() && !kitchenSent()) {
              <app-kot-dispatch [scope]="scope()" [orderId]="o.id" [version]="o.version" (dispatched)="sent()" />
            }
          }
          <app-order-bill [scope]="scope()" [orderId]="o.id" [version]="o.version" [completed]="o.status === 'completed'"
            [tableSession]="takeaway() ? null : session()" [takeawaySession]="takeaway() ? session() : null"
            [canCheckout]="can('billing:checkout')" [canCollect]="can('payments:collect')" [canComplete]="canComplete()"
            [canReadKitchen]="canReadKitchen()" [kitchenReady]="canReadKitchen() && kitchenServed()" (orderCompleted)="completed(o)" />
        }
      }
    }
  `,
  styles: [`
    :host { display: grid; gap: 12px; }
    .ot-list { display: flex; flex-wrap: wrap; gap: 8px; }
    .ot-muted { color: var(--ink-secondary, #5E6480); margin: 0; }
    .ot-note { background: var(--status-warning-bg); border-radius: 10px; padding: 8px 10px; margin: 0; }
    .ot-btn { min-height: 44px; border: 1px solid var(--border-strong); border-radius: 12px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; padding: 0 16px; justify-self: start; }
    .ot-btn[aria-pressed='true'] { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; }
    .ot-btn:disabled { opacity: .55; cursor: not-allowed; }
  `],
})
export class OlderTableBillComponent implements OnInit {
  readonly scope = input.required<{ tenantId: string; outletId: string; userId: string }>();
  readonly session = input.required<string>();
  /** A takeaway or delivery order: the server closes it with its last KOT, so there is no table to free. */
  readonly takeaway = input(false);
  /** A KOT was paid or removed, so the ticket behind the dialog is out of date. */
  readonly changed = output<void>();

  private readonly api = inject(OrdersService);
  private readonly permissions = inject(PermissionService);
  private alive = true;
  constructor() { inject(DestroyRef).onDestroy(() => { this.alive = false; }); }

  readonly orders = signal<OrderHeader[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly selectedId = signal<string | null>(null);
  /** One entry at most, so choosing another KOT builds its bill from scratch. */
  readonly shown = computed(() => this.orders().filter(o => o.id === this.selectedId()));
  readonly busy = signal(false);
  readonly removing = signal(false);
  readonly removeError = signal('');
  readonly kitchenRevision = signal(0);
  readonly kitchenChecked = signal(false);
  readonly kitchenSent = signal(false);
  readonly kitchenServed = signal(false);
  readonly canReadKitchen = computed(() => this.can('kot:read'));
  readonly canSend = computed(() => this.can('kot:create'));
  readonly canRemove = computed(() => this.can('orders:cancel'));
  readonly canComplete = computed(() => this.permissions.hasAllPermissions(['billing:checkout', 'payments:collect', 'orders:update']));

  can(permission: Parameters<PermissionService['hasPermission']>[0]) { return this.permissions.hasPermission(permission); }
  /** The numbers printed on the KOTs. Filled when the table is read. */
  private readonly numbers = new Map<string, number>();
  name(order: OrderHeader) { return order.status === 'draft' ? 'New items' : `KOT ${this.numbers.get(order.id)}`; }
  label(status: string) { return LABEL[status] ?? status; }

  /** Resolves when the first read of the table's KOTs has finished. */
  ready: Promise<void> = Promise.resolve();
  ngOnInit() { this.ready = this.load(); }

  async load() {
    this.loading.set(true); this.error.set('');
    try {
      const all: OrderHeader[] = [];
      for (let more = true; more;) {
        const page = await firstValueFrom(this.api.list(this.scope(), this.session(), all.length).pipe(timeout(15000)));
        if (!this.alive) return;
        all.push(...page.orders);
        more = page.hasMore && page.orders.length > 0;
      }
      // The server lists the newest first. Staff bill from the first KOT, and a cancelled one keeps its number.
      all.reverse();
      this.numbers.clear();
      for (const o of all) if (o.status !== 'draft') this.numbers.set(o.id, this.numbers.size + 1);
      this.orders.set(all.filter(o => o.status !== 'cancelled'));
      this.pickNext();
    } catch {
      if (this.alive) this.error.set('Could not load the KOTs on this table. Try again.');
    } finally { if (this.alive) this.loading.set(false); }
  }

  /** Starts on a KOT that still has to be billed, so nothing is missed. */
  private pickNext() {
    const list = this.orders();
    this.select((list.find(o => o.status === 'confirmed') ?? list.find(o => o.status === 'draft') ?? list[0])?.id ?? null);
  }

  select(id: string | null) {
    if (id === this.selectedId()) return;
    this.kitchenChecked.set(false); this.kitchenSent.set(false); this.kitchenServed.set(false);
    this.removing.set(false); this.removeError.set('');
    this.selectedId.set(id);
  }

  sent() { this.kitchenChecked.set(false); this.kitchenRevision.update(n => n + 1); this.changed.emit(); }

  /** Kept on screen after payment so staff can read the change and reprint. A paid takeaway may already be closed on the server. */
  completed(order: OrderHeader) {
    this.orders.update(list => list.map(o => o.id === order.id ? { ...o, status: 'completed', version: o.version + 1 } : o));
    this.changed.emit();
  }

  async remove(order: OrderHeader) {
    if (this.busy()) return;
    this.busy.set(true); this.removeError.set('');
    try {
      await firstValueFrom(this.api.cancel(this.scope(), order.id, order.version, 'Unsent items removed while billing').pipe(timeout(15000)));
      if (!this.alive) return;
      this.orders.update(list => list.filter(o => o.id !== order.id));
      this.pickNext();
      this.changed.emit();
    } catch (e) {
      if (!this.alive) return;
      const info = extractApiErrorInfo(e);
      this.removeError.set(info.status === 409 ? info.message : 'Could not remove these items. Check your connection and try again.');
    } finally { if (this.alive) this.busy.set(false); }
  }
}
