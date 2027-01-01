import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DeliverySession, DiningCustomerScope, LiveTablesService, normalizeDeliveryAddress, validDelivery } from '../../core/tenant/live-tables.service';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { apiFailureReason } from '../../core/http/error.interceptor';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { ToastService } from '../../shared/ui/toast.service';

type PanelState = 'loading' | 'ready' | 'needs-setup' | 'error';

/**
 * Delivery on the POS: start an order with a customer, phone and address, or pick up an open one.
 * Opening uses a stored operation id so a retried tap returns the same order number.
 */
@Component({
  selector: 'app-delivery-panel',
  standalone: true,
  imports: [RouterLink, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <section class="book-card delivery" aria-label="Delivery orders" [attr.aria-busy]="state() === 'loading' || opening()">
    <div class="delivery-head">
      <div><h2>Delivery</h2><p class="book-note">Each order needs a customer phone, name and address. It is billed like takeaway.</p></div>
      @if (state() === 'ready' && canOpen()) {
        <button type="button" class="book-primary" [disabled]="opening() || !canStart()" (click)="open()">{{ opening() ? 'Starting…' : pending() ? 'Retry new delivery' : '+ New delivery' }}</button>
      }
    </div>
    @switch (state()) {
      @case ('loading') { <p role="status">Loading delivery orders…</p> }
      @case ('needs-setup') { <p role="status">Delivery needs a database update before it can be used.</p> }
      @case ('error') { <p role="alert">{{ error() }}</p><button type="button" (click)="refresh()">Try again</button> }
      @default {
        @if (canOpen() && canCustomer()) {
          <label class="delivery-address">Customer phone
            <input class="desk-input" type="tel" inputmode="tel" maxlength="40" placeholder="10-digit mobile" [value]="phone()" [disabled]="opening()" (input)="phone.set($any($event.target).value)" />
          </label>
          <label class="delivery-address">Customer name
            <input class="desk-input" maxlength="120" [value]="name()" [disabled]="opening()" (input)="name.set($any($event.target).value)" />
          </label>
          <label class="delivery-address">Delivery address
            <textarea class="desk-input" maxlength="300" rows="2" [value]="address()" [disabled]="opening()" (input)="address.set($any($event.target).value)" placeholder="House, street, area"></textarea>
          </label>
        } @else if (canOpen()) {
          <p class="book-note">Ask someone with customer access to start a delivery order.</p>
        }
        @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
        <h3>Open deliveries <span>{{ rows().length }}</span></h3>
        <div class="token-grid">
          @for (t of rows(); track t.sessionId) {
            <article class="token-card">
              <a class="token-open" [routerLink]="['/ticket/session', t.sessionId]" [queryParams]="{ outlet: scope().outletId }" [attr.aria-label]="'Open delivery ' + t.tokenNumber">
                <span class="token-label">Delivery</span><strong>{{ t.tokenNumber }}</strong>
                <small>{{ t.customerName || 'Customer' }} · {{ t.openedAt | date: 'shortTime' }}</small>
                @if (t.address) { <small>{{ t.address }}</small> }
              </a>
              @if (canOpen()) { <button type="button" class="token-close" [disabled]="closing() === t.sessionId" (click)="close(t)" [attr.aria-label]="'Close delivery ' + t.tokenNumber">Close</button> }
            </article>
          } @empty { <p class="book-note">No open deliveries. Start one with New delivery.</p> }
        </div>
      }
    }
  </section>`,
  styles: [`
    .delivery { display:grid; gap:14px; }
    .delivery-head { display:flex; flex-wrap:wrap; gap:12px; align-items:flex-start; justify-content:space-between; }
    .delivery-head h2, .delivery h3, .delivery p { margin:0; }
    .delivery-head .book-primary { min-height:48px; padding:0 20px; }
    .delivery h3 { display:flex; align-items:center; gap:8px; font-size:1rem; }
    .delivery h3 span { padding:0 8px; border-radius:999px; background:var(--accent-tint); color:var(--accent-ink); font-size:.8rem; }
    .delivery-address { display:grid; gap:4px; font-weight:600; }
    .delivery-address textarea { min-height:64px; font:inherit; font-weight:400; }
    .token-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,180px),1fr)); gap:10px; }
    .token-card { display:grid; border:1px solid var(--border-hairline); border-top:4px solid var(--accent-primary); border-radius:14px; background:var(--bg-surface); overflow:hidden; }
    .token-open { display:grid; gap:2px; padding:12px 14px; color:var(--ink-primary); text-decoration:none; }
    .token-open:hover { background:var(--status-info-bg); }
    .token-label { font-size:.72rem; font-weight:700; letter-spacing:.06em; text-transform:uppercase; color:var(--accent-primary); }
    .token-open strong { font-family:var(--font-display); font-size:2rem; line-height:1.1; }
    .token-open small { color:var(--ink-secondary); }
    .token-close { min-height:36px; border:0; border-top:1px solid var(--border-hairline); background:transparent; color:var(--ink-secondary); font:inherit; font-size:.8rem; cursor:pointer; }
  `]
})
export class DeliveryPanelComponent {
  readonly scope = input.required<DiningCustomerScope>();
  readonly userId = input.required<string>();
  readonly canOpen = input(false);
  readonly canCustomer = input(false);
  private readonly api = inject(LiveTablesService);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  readonly state = signal<PanelState>('loading');
  readonly rows = signal<readonly DeliverySession[]>([]);
  readonly error = signal('');
  readonly opening = signal(false);
  readonly closing = signal<string | null>(null);
  readonly phone = signal('');
  readonly name = signal('');
  readonly address = signal('');
  readonly openedCount = signal(0);
  private readonly pendingKey = computed(() => ['hos_delivery_open_v1', this.userId(), this.scope().tenantId, this.scope().outletId].join(':'));
  readonly pending = signal(false);
  readonly canStart = computed(() => {
    return !!this.namedCustomer() && !!normalizeDeliveryAddress(this.address());
  });
  private generation = 0;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.destroyed = true; this.generation++; });
    effect(() => {
      this.scope(); this.pendingKey();
      untracked(() => { this.pending.set(!!this.readPending()); void this.refresh(); });
    });
  }

  async refresh(): Promise<void> {
    const seq = ++this.generation, scope = this.scope();
    this.state.set('loading'); this.error.set('');
    try {
      const rows = await firstValueFrom(this.api.readDeliveries(scope));
      if (seq !== this.generation || this.destroyed) return;
      if (!Array.isArray(rows) || !rows.every(validDelivery)) throw new Error('Invalid delivery list');
      this.rows.set([...rows].sort((a, b) => a.tokenNumber - b.tokenNumber));
      this.state.set('ready');
    } catch (e) {
      if (seq !== this.generation || this.destroyed) return;
      const status = e instanceof HttpErrorResponse ? e.status : -1;
      if (status === 503 || status === 404) this.state.set('needs-setup');
      else { this.error.set(e instanceof HttpErrorResponse ? apiFailureReason(e) : 'Delivery orders could not be loaded.'); this.state.set('error'); }
    }
  }

  async open(): Promise<void> {
    const customer = this.namedCustomer(), address = normalizeDeliveryAddress(this.address());
    if (this.opening() || !this.canOpen() || !customer || !address) return;
    const scope = this.scope(), key = this.pendingKey();
    let operationId = this.readPending();
    if (!operationId) {
      operationId = crypto.randomUUID();
      try { sessionStorage.setItem(key, operationId); } catch { this.error.set('This browser cannot keep a retry key, so the delivery was not started.'); return; }
    }
    this.pending.set(true); this.opening.set(true); this.error.set('');
    try {
      const opened = await firstValueFrom(this.api.openDelivery(scope, operationId, customer, address));
      if (!validDelivery(opened)) throw new Error('Invalid delivery');
      try { sessionStorage.removeItem(key); } catch { /* the server already holds the receipt */ }
      this.pending.set(false); this.openedCount.update(n => n + 1); this.phone.set(''); this.name.set(''); this.address.set('');
      if (this.destroyed) return;
      this.toast.success(`Delivery ${opened.tokenNumber} started.`);
      await this.router.navigate(['/ticket/session', opened.sessionId], { queryParams: { outlet: scope.outletId } });
    } catch (e) {
      if (this.destroyed) return;
      const status = e instanceof HttpErrorResponse ? e.status : -1;
      if (status >= 400 && status < 500 && status !== 409 && status !== 408) { try { sessionStorage.removeItem(key); } catch { /* ignore */ } this.pending.set(false); }
      this.error.set((e instanceof HttpErrorResponse ? apiFailureReason(e) : 'The delivery could not be confirmed.') + (this.pending() ? ' Tap Retry new delivery to get the same order number.' : ''));
    } finally { if (!this.destroyed) this.opening.set(false); }
  }

  async close(t: DeliverySession): Promise<void> {
    if (this.closing()) return;
    const ok = await this.confirm.ask({ title: `Close delivery ${t.tokenNumber}?`, message: 'Only close a delivery after it is paid and handed over, or if it was started by mistake.', confirmLabel: 'Close delivery', cancelLabel: 'Keep open' });
    if (!ok || this.destroyed) return;
    this.closing.set(t.sessionId); this.error.set('');
    try {
      await firstValueFrom(this.api.closeDelivery(this.scope(), t.sessionId));
      this.toast.success(`Delivery ${t.tokenNumber} closed.`);
      await this.refresh();
    } catch (e) {
      if (!this.destroyed) this.error.set(e instanceof HttpErrorResponse ? apiFailureReason(e) : 'The delivery could not be closed.');
    } finally { if (!this.destroyed) this.closing.set(null); }
  }

  private namedCustomer() {
    const named = normalizeDiningCustomer(this.phone(), this.name());
    return named?.name ? named : null;
  }

  private readPending(): string | null {
    try { const v = sessionStorage.getItem(this.pendingKey()); return v && /^[0-9a-f-]{36}$/i.test(v) ? v : null; } catch { return null; }
  }
}
