import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { rupeesToMinor } from '../ticket/bill-settle';

export interface DueEntry {
  paymentId: string; billId: string; billNumber: string | null; customerId: string; customerName: string | null; customerPhone: string | null;
  dueMinor: number; collectedMinor: number; outstandingMinor: number; recordedAt: string;
}
export interface DueList { dues: DueEntry[]; outstandingMinor: number; }
export interface DueCustomer { customerId: string; name: string | null; phone: string | null; outstandingMinor: number; dues: DueEntry[]; }
interface Collecting { paymentId: string; amount: string; tender: string; operationId: string; }

const money = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export function validDueList(l: DueList | null): l is DueList {
  return !!l && Array.isArray(l.dues) && money(l.outstandingMinor) && l.dues.every(d => !!d && typeof d.paymentId === 'string'
    && money(d.dueMinor) && money(d.collectedMinor) && money(d.outstandingMinor) && d.collectedMinor + d.outstandingMinor === d.dueMinor);
}

/** Dues grouped by customer, most owed first. */
export function groupDues(dues: DueEntry[], search: string): DueCustomer[] {
  const q = search.trim().toLowerCase();
  const map = new Map<string, DueCustomer>();
  for (const d of dues) {
    if (q && ![d.customerName, d.customerPhone, d.billNumber].some(v => (v ?? '').toLowerCase().includes(q))) continue;
    const c = map.get(d.customerId) ?? { customerId: d.customerId, name: d.customerName, phone: d.customerPhone, outstandingMinor: 0, dues: [] };
    c.outstandingMinor += d.outstandingMinor; c.dues.push(d); map.set(d.customerId, c);
  }
  return [...map.values()].sort((a, b) => b.outstandingMinor - a.outstandingMinor || (a.name ?? '').localeCompare(b.name ?? ''));
}

const COLLECT_ERRORS: Record<string, string> = {
  more_than_due: 'That is more than this customer still owes on this bill. The list has been refreshed.',
  operation_conflict: 'This collection was already sent with different details. Close it and start again.',
};

/**
 * Billing, Dues: bills settled with part left owing, by customer. A cashier collects cash against a due, in full or in
 * part. Each collection keeps its retry id until the server answers, so tapping again never collects twice.
 */
@Component({
  selector: 'app-dues',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="dues" aria-labelledby="dues-title">
      <header class="dues-head">
        <div>
          <h1 id="dues-title">Due Amount</h1>
          <p class="dues-muted">Bills settled with part left to pay later. Collect cash when the customer pays.</p>
        </div>
        @if (list(); as l) {
          <div class="dues-total" role="status"><span>Total Due Amount</span><strong>{{ l.outstandingMinor / 100 | currency:'INR' }}</strong></div>
        }
      </header>
      <div class="dues-tools">
        <input class="dues-search" type="search" placeholder="Search name, phone or bill" aria-label="Search Due Amount" [value]="search()" (input)="search.set($any($event.target).value)" />
        <label class="dues-check"><input type="checkbox" data-filter="cleared" [checked]="showCleared()" (change)="toggleCleared($any($event.target).checked)" /> Show cleared</label>
        <button type="button" class="dues-btn" (click)="load()" [disabled]="loading()">Refresh</button>
      </div>
      @if (error()) { <p class="dues-note" role="alert">{{ error() }}</p> }
      @if (notice()) { <p class="dues-ok" role="status">{{ notice() }}</p> }
      @if (loading() && !list()) { <p class="dues-muted" role="status">Loading Due Amount…</p> }
      @else if (list()) {
        @for (c of customers(); track c.customerId) {
          <article class="dues-customer" [attr.data-customer]="c.customerId">
            <header>
              <div><strong>{{ c.name || 'Customer' }}</strong>@if (c.phone) { <span class="dues-muted"> · {{ c.phone }}</span> }</div>
              <strong class="dues-owed">{{ c.outstandingMinor / 100 | currency:'INR' }}</strong>
            </header>
            @for (d of c.dues; track d.paymentId) {
              <div class="dues-row" [attr.data-due]="d.paymentId">
                <div>
                  <a [routerLink]="['/billing/history', d.billId]" [queryParams]="{ outlet: outletId() }">{{ d.billNumber || 'Bill' }}</a>
                  <small class="dues-muted">{{ d.recordedAt | date:'dd MMM yyyy, h:mm a':'+0530' }}</small>
                </div>
                <div class="dues-amounts">
                  <span>Due Amount {{ d.dueMinor / 100 | currency:'INR' }}</span>
                  @if (d.collectedMinor) { <span class="dues-muted">Paid {{ d.collectedMinor / 100 | currency:'INR' }}</span> }
                  <strong>{{ d.outstandingMinor ? 'Left ' : 'Cleared' }}@if (d.outstandingMinor) { {{ d.outstandingMinor / 100 | currency:'INR' }} }</strong>
                </div>
                @if (d.outstandingMinor && canCollect()) {
                  @if (collecting()?.paymentId === d.paymentId) {
                    <div class="dues-collect">
                      <label>Amount (₹)<input data-collect="amount" inputmode="decimal" [value]="collecting()!.amount" [disabled]="busy()" (input)="editCollect({ amount: $any($event.target).value })" /></label>
                      <label>Cash received (₹)<input data-collect="tender" inputmode="decimal" [value]="collecting()!.tender" [disabled]="busy()" (input)="editCollect({ tender: $any($event.target).value })" (keydown.enter)="collect(d)" /></label>
                      @if (collectProblem(d); as p) { <p class="dues-short" role="alert">{{ p }}</p> }
                      @else if (collectChange() !== null) { <p class="dues-change" role="status">Change to return <strong>{{ collectChange()! / 100 | currency:'INR' }}</strong></p> }
                      <div class="dues-actions">
                        <button type="button" class="dues-btn" [disabled]="busy()" (click)="cancelCollect()">Cancel</button>
                        <button type="button" class="dues-btn dues-primary" data-action="collect" [disabled]="busy() || !!collectProblem(d)" (click)="collect(d)">{{ busy() ? 'Collecting…' : 'Collect cash' }}</button>
                      </div>
                    </div>
                  } @else {
                    <button type="button" class="dues-btn" data-action="open-collect" [disabled]="busy() || !!collecting()" (click)="openCollect(d)">Collect</button>
                  }
                }
              </div>
            }
          </article>
        } @empty {
          <p class="dues-muted" role="status">{{ search() ? 'No Due Amount matches this search.' : 'No Due Amount. Every bill is paid.' }}</p>
        }
      }
    </section>
  `,
  styles: [`
    :host { display: block; }
    .dues { display: grid; gap: 14px; max-width: 980px; }
    .dues-head { display: flex; justify-content: space-between; gap: 16px; align-items: end; flex-wrap: wrap; }
    .dues-head h1 { margin: 0; }
    .dues-total { display: grid; text-align: right; } .dues-total strong { font-size: 1.8rem; font-variant-numeric: tabular-nums; color: var(--status-warning-ink, #8A5A00); }
    .dues-tools { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .dues-search { flex: 1 1 220px; font: inherit; padding: 8px 12px; border: 1px solid var(--border-strong); border-radius: 10px; min-height: 44px; }
    .dues-check { display: flex; gap: 6px; align-items: center; }
    .dues-customer { border: 1px solid var(--border-subtle, #E3E5EF); border-radius: 14px; padding: 12px 14px; display: grid; gap: 8px; background: #fff; }
    .dues-customer > header { display: flex; justify-content: space-between; gap: 10px; }
    .dues-owed { font-variant-numeric: tabular-nums; }
    .dues-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 10px; align-items: center; border-top: 1px solid var(--border-subtle, #E3E5EF); padding-top: 8px; }
    @media (max-width: 640px) { .dues-row { grid-template-columns: minmax(0, 1fr); } }
    .dues-row > div:first-child { display: grid; }
    .dues-amounts { display: flex; gap: 10px; flex-wrap: wrap; font-variant-numeric: tabular-nums; }
    .dues-collect { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; background: var(--surface-muted, #F5F6FB); border-radius: 12px; padding: 12px; }
    .dues-collect label { display: grid; gap: 4px; font-weight: 600; }
    .dues-collect input { font: inherit; font-size: 1.2rem; padding: 8px 10px; border: 2px solid var(--border-strong); border-radius: 10px; min-height: 48px; box-sizing: border-box; width: 100%; }
    .dues-actions { display: flex; gap: 8px; justify-content: end; grid-column: 1 / -1; }
    .dues-btn { min-height: 44px; padding: 0 14px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    .dues-primary { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; }
    .dues-btn:disabled { opacity: .55; cursor: not-allowed; }
    .dues-muted { color: var(--ink-secondary, #5E6480); margin: 0; }
    .dues-note { background: var(--status-warning-bg); border-radius: 10px; padding: 8px 10px; margin: 0; }
    .dues-ok { background: var(--status-success-bg, #DDF5E4); color: var(--status-success-ink, #1B7A3D); border-radius: 10px; padding: 8px 10px; margin: 0; }
    .dues-short { color: var(--status-danger-ink, #B42318); margin: 0; grid-column: 1 / -1; }
    .dues-change { color: var(--status-success-ink, #1B7A3D); margin: 0; grid-column: 1 / -1; }
  `],
})
export class DuesComponent {
  private readonly http = inject(HttpClient);
  private readonly tenant = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly permissions = inject(PermissionService);
  private readonly url = environment.apiBaseUrl + '/tenants/current/billing/dues';
  private generation = 0;

  readonly list = signal<DueList | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly search = signal('');
  readonly showCleared = signal(false);
  readonly collecting = signal<Collecting | null>(null);
  readonly canCollect = computed(() => this.permissions.hasPermission('payments:collect'));
  readonly outletId = computed(() => this.outlets.selected()?.id ?? null);
  readonly customers = computed(() => groupDues(this.list()?.dues ?? [], this.search()));
  private readonly scope = computed(() => {
    const t = this.tenant.activeTenantId(), o = this.outlets.selected();
    return t && o?.isActive && o.tenantId === t ? { tenantId: t, outletId: o.id } : null;
  });
  readonly collectChange = computed(() => {
    const c = this.collecting(); if (!c) return null;
    const amount = rupeesToMinor(c.amount), tender = rupeesToMinor(c.tender);
    return amount !== null && tender !== null && tender >= amount ? tender - amount : null;
  });

  constructor() {
    effect(() => { const s = this.scope(); untracked(() => { this.list.set(null); this.collecting.set(null); if (s) void this.load(); }); });
  }

  private headers() { const s = this.scope()!; return { 'X-Tenant-Id': s.tenantId, 'X-Outlet-Id': s.outletId }; }

  async load() {
    if (!this.scope()) return;
    const seq = ++this.generation;
    this.loading.set(true); this.error.set('');
    try {
      const l = await firstValueFrom(this.http.get<DueList>(this.url, { headers: this.headers(), params: this.showCleared() ? { all: 'true' } : {} }).pipe(timeout(15000)));
      if (seq !== this.generation) return;
      if (!validDueList(l)) throw new Error('dues');
      this.list.set(l);
    } catch (e) {
      if (seq !== this.generation) return;
      this.error.set(e instanceof HttpErrorResponse && e.status === 503
        ? 'Due Amount is not switched on yet. The owner needs to apply the tips and Due Amount database update.'
        : e instanceof HttpErrorResponse && e.status === 403 ? 'Your role cannot see Due Amount.' : 'Could not load Due Amount. Try again.');
    } finally { if (seq === this.generation) this.loading.set(false); }
  }

  toggleCleared(on: boolean) { this.showCleared.set(on); void this.load(); }

  openCollect(d: DueEntry) {
    const amount = (d.outstandingMinor / 100).toFixed(d.outstandingMinor % 100 ? 2 : 0);
    this.notice.set(''); this.error.set('');
    this.collecting.set({ paymentId: d.paymentId, amount, tender: amount, operationId: crypto.randomUUID() });
  }
  cancelCollect() { if (!this.busy()) this.collecting.set(null); }
  /** A changed amount is a different collection, so it gets a new retry id. */
  editCollect(change: Partial<Collecting>) { this.collecting.update(c => c ? { ...c, ...change, operationId: crypto.randomUUID() } : c); }

  collectProblem(d: DueEntry): string | null {
    const c = this.collecting(); if (!c) return null;
    const amount = rupeesToMinor(c.amount), tender = rupeesToMinor(c.tender);
    if (amount === null || amount <= 0) return 'Enter the amount the customer is paying.';
    if (amount > d.outstandingMinor) return 'That is more than is left on this bill.';
    if (tender === null) return 'Enter the cash received.';
    if (tender < amount) return 'Cash received is less than the amount.';
    return null;
  }

  async collect(d: DueEntry) {
    const c = this.collecting();
    if (!c || c.paymentId !== d.paymentId || this.busy() || this.collectProblem(d)) return;
    this.busy.set(true); this.error.set('');
    const body = { operationId: c.operationId, amountMinor: rupeesToMinor(c.amount)!, cashTenderedMinor: rupeesToMinor(c.tender)! };
    try {
      const r = await firstValueFrom(this.http.post<{ amountMinor: number; changeMinor: number; outstandingMinor: number }>(
        this.url + '/' + encodeURIComponent(d.paymentId) + '/collect', body, { headers: this.headers() }).pipe(timeout(15000)));
      this.collecting.set(null);
      this.notice.set(`Collected ${(r.amountMinor / 100).toFixed(2)} from ${d.customerName || 'the customer'}` +
        (r.changeMinor ? `. Return change ${(r.changeMinor / 100).toFixed(2)}.` : '.') +
        (r.outstandingMinor ? ` ${(r.outstandingMinor / 100).toFixed(2)} is still Due Amount on this bill.` : ' This bill is now cleared.'));
      await this.load();
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) {
        const code = (e.error as { code?: unknown } | null)?.code;
        this.collecting.update(x => x ? { ...x, operationId: crypto.randomUUID() } : x);
        if (code === 'more_than_due') await this.load();
        this.error.set(typeof code === 'string' && COLLECT_ERRORS[code] ? COLLECT_ERRORS[code] : e.status === 403 ? 'Your role cannot collect cash.' : 'The server did not record this. Check the amounts and try again.');
      } else {
        // No clear answer: keep the same retry id so tapping again cannot collect twice.
        this.error.set('No answer from the server. Tap Collect cash again; it will not be recorded twice.');
      }
    } finally { this.busy.set(false); }
  }
}
