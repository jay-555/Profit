import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DiningCustomer, DiningCustomerScope, LiveTablesService, TakeawaySession, validTakeaway } from '../../core/tenant/live-tables.service';
import { apiFailureReason } from '../../core/http/error.interceptor';
import { DiningCustomerComponent } from '../live-tables/dining-customer.component';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { ToastService } from '../../shared/ui/toast.service';

type PanelState = 'loading' | 'ready' | 'off' | 'needs-setup' | 'error';

/**
 * Takeaway on the POS: start a new order with a token number, or pick up an open one.
 * Opening uses a stored operation id so a retried tap returns the same token, never a second one.
 */
@Component({
  selector: 'app-takeaway-panel',
  standalone: true,
  imports: [RouterLink, DatePipe, DiningCustomerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <section class="book-card takeaway" aria-label="Takeaway orders" [attr.aria-busy]="state() === 'loading' || opening()">
    <div class="takeaway-head">
      <div><h2>Takeaway</h2><p class="book-note">Each order gets a token number. Call it out when the order is ready.</p></div>
      @if (state() === 'ready' && canOpen()) {
        <button type="button" class="book-primary" [disabled]="opening() || customerBlocked()" (click)="open()">{{ opening() ? 'Starting…' : pending() ? 'Retry new takeaway' : '+ New takeaway' }}</button>
      }
    </div>
    @switch (state()) {
      @case ('loading') { <p role="status">Loading takeaway orders…</p> }
      @case ('off') { <p role="status">Takeaway is not switched on for this restaurant yet.</p> }
      @case ('needs-setup') { <p role="status">Takeaway needs a database update before it can be used.</p> }
      @case ('error') { <p role="alert">{{ error() }}</p><button type="button" (click)="refresh()">Try again</button> }
      @default {
        @if (canOpen() && canCustomer()) {
          <details class="takeaway-customer"><summary>Add customer (optional)</summary>
            <app-dining-customer [scope]="scope()" [autoLookup]="true" [contextKey]="'takeaway:' + scope().outletId + ':' + openedCount()" [disabled]="opening()" (customerChange)="customer.set($event)" (onboardingBlocked)="customerBlocked.set($event)" />
          </details>
        }
        @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
        <h3>Open takeaways <span>{{ rows().length }}</span></h3>
        <div class="token-grid">
          @for (t of rows(); track t.sessionId) {
            <article class="token-card">
              <a class="token-open" [routerLink]="['/ticket/session', t.sessionId]" [queryParams]="{ outlet: scope().outletId }" [attr.aria-label]="'Open token ' + t.tokenNumber">
                <span class="token-label">Token</span><strong>{{ t.tokenNumber }}</strong>
                <small>{{ t.customerName || 'Walk-in' }} · {{ t.openedAt | date: 'shortTime' }}</small>
              </a>
              @if (canOpen()) { <button type="button" class="token-close" [disabled]="closing() === t.sessionId" (click)="close(t)" [attr.aria-label]="'Close token ' + t.tokenNumber">Close</button> }
            </article>
          } @empty { <p class="book-note">No open takeaways. Start one with New takeaway.</p> }
        </div>
      }
    }
  </section>`,
  styles: [`
    .takeaway { display:grid; gap:14px; }
    .takeaway-head { display:flex; flex-wrap:wrap; gap:12px; align-items:flex-start; justify-content:space-between; }
    .takeaway-head h2, .takeaway h3, .takeaway p { margin:0; }
    .takeaway-head .book-primary { min-height:48px; padding:0 20px; }
    .takeaway h3 { display:flex; align-items:center; gap:8px; font-size:1rem; }
    .takeaway h3 span { padding:0 8px; border-radius:999px; background:var(--accent-tint); color:var(--accent-ink); font-size:.8rem; }
    .takeaway-customer summary { cursor:pointer; font-weight:600; color:var(--accent-ink); padding:4px 0; }
    .token-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,150px),1fr)); gap:10px; }
    .token-card { display:grid; border:1px solid var(--border-hairline); border-top:4px solid var(--accent-primary); border-radius:14px; background:var(--bg-surface); overflow:hidden; }
    .token-open { display:grid; gap:2px; padding:12px 14px; color:var(--ink-primary); text-decoration:none; }
    .token-open:hover { background:var(--status-info-bg); }
    .token-label { font-size:.72rem; font-weight:700; letter-spacing:.06em; text-transform:uppercase; color:var(--accent-primary); }
    .token-open strong { font-family:var(--font-display); font-size:2rem; line-height:1.1; }
    .token-open small { color:var(--ink-secondary); }
    .token-close { min-height:36px; border:0; border-top:1px solid var(--border-hairline); background:transparent; color:var(--ink-secondary); font:inherit; font-size:.8rem; cursor:pointer; }
    .token-close:hover:not(:disabled) { background:var(--bg-muted); color:var(--ink-primary); }
  `]
})
export class TakeawayPanelComponent {
  readonly scope = input.required<DiningCustomerScope>();
  readonly userId = input.required<string>();
  readonly canOpen = input(false);
  readonly canCustomer = input(false);
  private readonly api = inject(LiveTablesService);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  readonly state = signal<PanelState>('loading');
  readonly rows = signal<readonly TakeawaySession[]>([]);
  readonly error = signal('');
  readonly opening = signal(false);
  readonly closing = signal<string | null>(null);
  readonly customer = signal<DiningCustomer | null>(null);
  readonly customerBlocked = signal(false);
  readonly openedCount = signal(0);
  private readonly pendingKey = computed(() => ['hos_takeaway_open_v1', this.userId(), this.scope().tenantId, this.scope().outletId].join(':'));
  readonly pending = signal(false);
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
      const rows = await firstValueFrom(this.api.readTakeaways(scope));
      if (seq !== this.generation || this.destroyed) return;
      if (!Array.isArray(rows) || !rows.every(validTakeaway)) throw new Error('Invalid takeaway list');
      this.rows.set([...rows].sort((a, b) => a.tokenNumber - b.tokenNumber));
      this.state.set('ready');
    } catch (e) {
      if (seq !== this.generation || this.destroyed) return;
      const status = e instanceof HttpErrorResponse ? e.status : -1;
      if (status === 404) this.state.set('off');
      else if (status === 503) this.state.set('needs-setup');
      else { this.error.set(e instanceof HttpErrorResponse ? apiFailureReason(e) : 'Takeaway orders could not be loaded.'); this.state.set('error'); }
    }
  }

  async open(): Promise<void> {
    if (this.opening() || !this.canOpen() || this.customerBlocked()) return;
    const scope = this.scope(), key = this.pendingKey();
    let operationId = this.readPending();
    if (!operationId) {
      operationId = crypto.randomUUID();
      try { sessionStorage.setItem(key, operationId); } catch { this.error.set('This browser cannot keep a retry key, so the takeaway was not started.'); return; }
    }
    this.pending.set(true); this.opening.set(true); this.error.set('');
    try {
      const opened = await firstValueFrom(this.api.openTakeaway(scope, operationId, this.customer()));
      if (!validTakeaway(opened)) throw new Error('Invalid takeaway');
      try { sessionStorage.removeItem(key); } catch { /* the server already holds the receipt */ }
      this.pending.set(false); this.openedCount.update(n => n + 1); this.customer.set(null);
      if (this.destroyed) return;
      this.toast.success(`Token ${opened.tokenNumber} started.`);
      await this.router.navigate(['/ticket/session', opened.sessionId], { queryParams: { outlet: scope.outletId } });
    } catch (e) {
      if (this.destroyed) return;
      const status = e instanceof HttpErrorResponse ? e.status : -1;
      if (status >= 400 && status < 500 && status !== 409 && status !== 408) { try { sessionStorage.removeItem(key); } catch { /* ignore */ } this.pending.set(false); }
      this.error.set((e instanceof HttpErrorResponse ? apiFailureReason(e) : 'The takeaway could not be confirmed.') + (this.pending() ? ' Tap Retry new takeaway to get the same token.' : ''));
    } finally { if (!this.destroyed) this.opening.set(false); }
  }

  async close(t: TakeawaySession): Promise<void> {
    if (this.closing()) return;
    const ok = await this.confirm.ask({ title: `Close token ${t.tokenNumber}?`, message: 'Only close a takeaway after it is paid and handed over, or if it was started by mistake.', confirmLabel: 'Close token', cancelLabel: 'Keep open' });
    if (!ok || this.destroyed) return;
    this.closing.set(t.sessionId); this.error.set('');
    try {
      await firstValueFrom(this.api.closeTakeaway(this.scope(), t.sessionId));
      this.toast.success(`Token ${t.tokenNumber} closed.`);
      await this.refresh();
    } catch (e) {
      if (!this.destroyed) this.error.set(e instanceof HttpErrorResponse ? apiFailureReason(e) : 'The takeaway could not be closed.');
    } finally { if (!this.destroyed) this.closing.set(null); }
  }

  private readPending(): string | null {
    try { const v = sessionStorage.getItem(this.pendingKey()); return v && /^[0-9a-f-]{36}$/i.test(v) ? v : null; } catch { return null; }
  }
}
