import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PermissionService } from '../../core/auth/permission.service';
import { LiveTablesService } from '../../core/tenant/live-tables.service';
import { Receipt, validReceipt } from '../orders/bill-receipt.component';
import { Ledger } from '../orders/payment-recording.component';
import { BillView, PrintTarget, ReceiptPrinter, billView, quickNotes, rupeesToMinor } from './bill-settle';

export interface TableBillScope { tenantId: string; outletId: string; userId: string; }
interface Estimate { revision: string; confirmedPayableMinor: number | null; draftSubtotalMinor: number; }
interface Status { status: 'none' | 'ready' | 'waiting' | 'issued' | 'stale' | 'settled'; revision: string | null; billId: string | null; }
interface Receipt0 { requestId: string; status: string; }
interface PreviewLine {
  orderItemId: string; itemName: string; variantName?: string | null; quantity: number; unitMinor?: number; totalMinor: number;
  modifiers?: { groupName: string; optionName: string }[]; taxComponents?: { code: string | number; rateBps: number; amountMinor: number }[];
}
export interface BillPreview {
  requestId: string; revision: string; previewFingerprint: string;
  totals: { totalMinor: number; taxableMinor: number; taxMinor: number; roundingMinor: number; subtotalMinor?: number; discountMinor?: number; serviceMinor?: number };
  lines: { orderId: string; line: PreviewLine }[];
  billNumber?: string | null; issuedAt?: string | null;
}
/** A cash payment sent (or about to be sent) to the server. Same shape and storage key as the payment panel, so either can finish it. */
interface CashAttempt { operationId: string; expectedVersion: number; method: 'cash'; amountMinor: number; cashTenderedMinor: number; }
export type BillStage = 'loading' | 'blocked' | 'review' | 'pay' | 'paid' | 'old' | 'error';

/** Words for the reasons the server will not make a table bill yet. */
export const BILL_BLOCKERS: Record<string, string> = {
  draft: 'Some items on this table were not sent to the kitchen yet. Send them or remove them first.',
  empty: 'There is nothing to bill on this table yet.',
  unserved: 'The kitchen has not marked every KOT as served yet. Mark them served, then check again.',
  missing_ticket: 'Some items have no kitchen ticket. Ask a manager to check the KOTs.',
  unmapped_session: 'This table is not linked to a seat. Refresh the floor and try again.',
  stale_revision: 'The table changed while you were billing. Check the new total.',
  stale_request: 'The table changed while you were billing. Check the new total.',
  stale_preview: 'The table changed while you were billing. Check the new total.',
  customer_required: 'This outlet needs a customer on every bill. Add one with the Customer button at the top of the ticket.',
};

const PRINT_PREF = 'hos_print_on_settle_v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const minor = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 100000000000;
function validAttempt(a: CashAttempt | null): a is CashAttempt {
  return !!a && uuid.test(a.operationId) && Number.isSafeInteger(a.expectedVersion) && a.expectedVersion >= 0 && a.method === 'cash'
    && minor(a.amountMinor) && a.amountMinor > 0 && minor(a.cashTenderedMinor) && a.cashTenderedMinor >= a.amountMinor;
}
function validLedgerShape(l: Ledger | null, billId: string): l is Ledger {
  return !!l && l.billId === billId && minor(l.totalMinor) && minor(l.paidMinor) && minor(l.remainingMinor)
    && Number.isSafeInteger(l.version) && Array.isArray(l.payments);
}
/** A 4xx answer that means the server looked at the payment and refused it, so nothing was recorded. */
const refused = (e: unknown) => e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;

/**
 * The Bill & Settle screen of the ticket. Left: the itemised bill. Right: one action at a time.
 * Print bill issues the bill and prints it in one tap; Settle records the cash handed over, closes the bill, prints the
 * receipt and frees the table. Every server call keeps its retry id, so tapping again never issues or collects twice.
 */
@Component({
  selector: 'app-table-bill',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    @switch (stage()) {
      @case ('loading') { <p class="tb-muted" role="status">Checking the table…</p> }
      @case ('old') {
        <p class="tb-note">One-bill checkout is not available for this table. It was opened before one-bill checkout was switched on, or the server has not been updated and restarted. Until then it is billed one KOT at a time.</p>
        <a class="tb-btn" [routerLink]="['/pos/session', session()]" [queryParams]="{ outlet: scope().outletId, bill: 1 }">Open classic checkout</a>
      }
      @case ('blocked') {
        <p class="tb-note" role="alert">{{ message() }}</p>
        <button type="button" class="tb-btn" [disabled]="busy()" (click)="load()">Check again</button>
      }
      @case ('error') {
        <p class="tb-note" role="alert">{{ message() }}</p>
        <button type="button" class="tb-btn" [disabled]="busy()" (click)="load()">Try again</button>
      }
      @default {
        <div class="tb-layout">
          <section class="tb-bill" aria-label="Bill">
            <header class="tb-head">
              <span class="tb-chip" [attr.data-state]="stage()">{{ stage() === 'review' ? 'Running' : stage() === 'pay' ? 'Bill printed' : 'Paid' }}</span>
              @if (view()?.billNumber; as no) { <span class="tb-billno">{{ no }}</span> }
              @if (view()?.issuedAt; as at) { <span class="tb-muted">{{ at | date:'dd MMM, HH:mm':'+0530' }}</span> }
            </header>
            @if (view(); as v) {
              <ul class="tb-lines">
                @for (l of v.lines; track l.id) {
                  <li>
                    <span class="tb-qty">{{ l.quantity }} ×</span>
                    <span class="tb-name">{{ l.name }}@for (x of l.extras; track $index) {<small>{{ x }}</small>}</span>
                    <span class="tb-rate">{{ l.unitMinor / 100 | currency:'INR' }}</span>
                    <span class="tb-amt">{{ l.totalMinor / 100 | currency:'INR' }}</span>
                  </li>
                }
              </ul>
              <dl class="tb-totals">
                @if (v.subtotalMinor) { <div><dt>Subtotal</dt><dd>{{ v.subtotalMinor / 100 | currency:'INR' }}</dd></div> }
                @if (v.discountMinor) { <div><dt>Discount</dt><dd>−{{ v.discountMinor / 100 | currency:'INR' }}</dd></div> }
                @if (v.serviceMinor) { <div><dt>Service charge</dt><dd>{{ v.serviceMinor / 100 | currency:'INR' }}</dd></div> }
                <div><dt>Taxable</dt><dd>{{ v.taxableMinor / 100 | currency:'INR' }}</dd></div>
                @for (t of v.taxes; track t.label) { <div><dt>{{ t.label }}</dt><dd>{{ t.amountMinor / 100 | currency:'INR' }}</dd></div> }
                @if (v.roundingMinor) { <div><dt>Round-off</dt><dd>{{ v.roundingMinor / 100 | currency:'INR' }}</dd></div> }
                <div class="tb-grand"><dt>Total</dt><dd>{{ v.totalMinor / 100 | currency:'INR' }}</dd></div>
              </dl>
            } @else if (stage() === 'review') {
              @if (busy() || !message()) { <p class="tb-muted" role="status">Preparing the bill…</p> }
              @else {
                <p class="tb-note" role="alert">{{ message() }}</p>
                <button type="button" class="tb-btn" (click)="review()">Try again</button>
              }
            } @else if (detailsNote()) { <p class="tb-muted">{{ detailsNote() }}</p> }
          </section>

          <section class="tb-cash" aria-label="Cash">
            @switch (stage()) {
              @case ('review') {
                @if (preview(); as p) {
                  <div class="tb-due"><span>Bill total</span><strong>{{ p.totals.totalMinor / 100 | currency:'INR' }}</strong></div>
                  @if (message()) { <p class="tb-note" role="alert">{{ message() }}</p> }
                  <p class="tb-muted">After you print the bill, items can no longer be added or cancelled on this table.</p>
                  <button type="button" class="tb-btn tb-primary" data-action="print-bill" [disabled]="busy()" (click)="printBill(true)">
                    {{ busy() ? 'Printing…' : 'Print bill' }} <kbd>F7</kbd>
                  </button>
                  <button type="button" class="tb-link" data-action="issue-only" [disabled]="busy()" (click)="printBill(false)">Issue without printing</button>
                }
              }
              @case ('pay') {
                @if (ledger(); as l) {
                  <div class="tb-due"><span>{{ dueMinor() ? 'To collect' : 'Paid in full' }}</span><strong>{{ (dueMinor() || l.totalMinor) / 100 | currency:'INR' }}</strong></div>
                  @if (dueMinor()) {
                    @if (recovery(); as a) {
                      <p class="tb-note" role="alert">A cash payment of {{ a.amountMinor / 100 | currency:'INR' }} (received {{ a.cashTenderedMinor / 100 | currency:'INR' }}) was started and may not have reached the server. Tap Settle to finish it; it will not be recorded twice. Do not collect cash again.</p>
                    }
                    <label class="tb-tender">Cash received (₹)
                      <input data-tender inputmode="decimal" autocomplete="off" [value]="tenderText()" [disabled]="busy() || !!recovery() || !canCollect()"
                        (input)="tender.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); settleCash()" />
                    </label>
                    <div class="tb-notes" role="group" aria-label="Quick cash amounts">
                      @for (amount of noteOptions(); track amount; let i = $index) {
                        <button type="button" [attr.data-note]="i" [disabled]="busy() || !!recovery() || !canCollect()" (click)="setTender(amount)">
                          {{ i === 0 ? 'Exact' : (amount / 100 | currency:'INR':'symbol':'1.0-0') }} <kbd>Alt+{{ i + 1 }}</kbd>
                        </button>
                      }
                    </div>
                    @if (changeMinor() !== null) {
                      <p class="tb-change" role="status">Change to return <strong>{{ changeMinor()! / 100 | currency:'INR' }}</strong></p>
                    } @else if (shortMinor() !== null) {
                      <p class="tb-short" role="alert">Short by <strong>{{ shortMinor()! / 100 | currency:'INR' }}</strong></p>
                    }
                  }
                  @if (message()) { <p class="tb-note" role="alert">{{ message() }}</p> }
                  @if (!canCollect()) { <p class="tb-note">Your role can view this bill but cannot take cash.</p> }
                  <label class="tb-check"><input type="checkbox" [checked]="printOnSettle()" (change)="setPrintOnSettle($any($event.target).checked)" /> Print receipt</label>
                  <button type="button" class="tb-btn tb-primary" data-action="settle" [disabled]="!canSettleNow()" (click)="settleCash()">
                    @if (busy()) { Settling… } @else if (dueMinor()) { Settle {{ dueMinor() / 100 | currency:'INR' }} } @else { Close bill }
                    <kbd>F8</kbd>
                  </button>
                  @if (receiptNote()) { <p class="tb-muted" role="status">{{ receiptNote() }}</p> }
                  <button type="button" class="tb-link" data-action="reprint" [disabled]="busy()" (click)="reprint()">Print bill again</button>
                } @else { <p class="tb-muted" role="status">Checking payments…</p> }
              }
              @case ('paid') {
                <div class="tb-paid" role="status">
                  <strong>Paid @if (paidTotal() !== null) { {{ paidTotal()! / 100 | currency:'INR' }} }</strong>
                  @if (lastChange() !== null) { <span>Change {{ lastChange()! / 100 | currency:'INR' }}</span> }
                  @if (view()?.billNumber; as no) { <span>Bill {{ no }}</span> }
                </div>
                @if (freeNote()) { <p class="tb-muted" role="status">{{ freeNote() }}</p> }
                @if (receiptNote()) { <p class="tb-muted" role="status">{{ receiptNote() }}</p> }
                @if (billId()) { <button type="button" class="tb-btn" data-action="reprint" [disabled]="busy()" (click)="reprint()">Reprint receipt</button> }
              }
            }
          </section>
        </div>
      }
    }
  `,
  styles: [`
    :host { display: block; }
    .tb-layout { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(260px, 1fr); gap: 20px; align-items: start; }
    @media (max-width: 720px) { .tb-layout { grid-template-columns: 1fr; } }
    .tb-bill, .tb-cash { display: grid; gap: 12px; }
    .tb-cash { background: var(--surface-muted, #F5F6FB); border-radius: 14px; padding: 16px; position: sticky; top: 0; }
    .tb-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .tb-chip { font-size: .8rem; font-weight: 700; border-radius: 999px; padding: 2px 10px; background: var(--status-warning-bg, #FFF4D6); }
    .tb-chip[data-state='pay'] { background: var(--status-info-bg, #E3ECFF); } .tb-chip[data-state='paid'] { background: var(--status-success-bg, #DDF5E4); }
    .tb-billno { font-weight: 700; }
    .tb-lines { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; max-height: 46vh; overflow: auto; }
    .tb-lines li { display: grid; grid-template-columns: 3ch 1fr auto auto; gap: 10px; align-items: baseline; }
    .tb-name small { display: block; color: var(--ink-secondary, #5E6480); font-size: .8rem; }
    .tb-rate { color: var(--ink-secondary, #5E6480); font-size: .85rem; } .tb-amt { font-variant-numeric: tabular-nums; text-align: right; }
    .tb-totals { margin: 0; display: grid; gap: 4px; border-top: 1px solid var(--border-subtle, #E3E5EF); padding-top: 8px; }
    .tb-totals div { display: flex; justify-content: space-between; gap: 12px; } .tb-totals dt, .tb-totals dd { margin: 0; } .tb-totals dd { font-variant-numeric: tabular-nums; }
    .tb-grand { font-size: 1.15rem; font-weight: 700; border-top: 1px dashed var(--border-strong); padding-top: 8px; }
    .tb-due { display: grid; gap: 2px; } .tb-due span { color: var(--ink-secondary, #5E6480); } .tb-due strong { font-size: 2rem; font-variant-numeric: tabular-nums; }
    .tb-tender { display: grid; gap: 4px; font-weight: 600; }
    .tb-tender input { font: inherit; font-size: 1.5rem; padding: 8px 12px; border: 2px solid var(--border-strong); border-radius: 12px; min-height: 52px; font-variant-numeric: tabular-nums; }
    .tb-notes { display: flex; flex-wrap: wrap; gap: 8px; }
    .tb-notes button { min-height: 44px; padding: 0 14px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    .tb-change { margin: 0; color: var(--status-success-ink, #1B7A3D); font-size: 1.1rem; } .tb-change strong { font-size: 1.6rem; display: block; }
    .tb-short { margin: 0; color: var(--status-danger-ink, #B42318); font-size: 1.1rem; }
    .tb-paid { display: grid; gap: 4px; background: var(--status-success-bg, #DDF5E4); color: var(--status-success-ink, #1B7A3D); border-radius: 12px; padding: 12px; }
    .tb-paid strong { font-size: 1.4rem; }
    .tb-check { display: flex; gap: 8px; align-items: center; }
    kbd { font: inherit; font-size: .72rem; opacity: .75; border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; margin-left: 6px; }
    .tb-muted { color: var(--ink-secondary, #5E6480); margin: 0; }
    .tb-note { background: var(--status-warning-bg); border-radius: 10px; padding: 8px 10px; margin: 0; }
    .tb-btn { min-height: 48px; border: 1px solid var(--border-strong); border-radius: 12px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; text-decoration: none; color: inherit; padding: 0 16px; }
    .tb-primary { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; min-height: 56px; font-size: 1.1rem; }
    .tb-btn:disabled, .tb-notes button:disabled { opacity: .55; cursor: not-allowed; }
    .tb-link { background: none; border: 0; padding: 4px 0; font: inherit; color: var(--accent-primary, #3B3FB0); text-decoration: underline; cursor: pointer; justify-self: start; }
  `],
})
export class TableBillComponent implements OnInit {
  readonly scope = input.required<TableBillScope>();
  readonly session = input.required<string>();
  /** Items still waiting in the device cart, which the bill would not include. */
  readonly pendingItems = input(0);
  /** The table this session sits on, freed once the bill is settled. */
  readonly tableId = input<string | null>(null);
  /** A takeaway token is closed instead of a table once settled. */
  readonly takeaway = input(false);
  readonly closed = output<void>();
  readonly settled = output<void>();

  private readonly http = inject(HttpClient);
  private readonly permissions = inject(PermissionService);
  private readonly tables = inject(LiveTablesService);
  private readonly printer = inject(ReceiptPrinter);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly base = environment.apiBaseUrl + '/tenants/current/billing/';
  private alive = true;
  constructor() { inject(DestroyRef).onDestroy(() => { this.alive = false; }); }

  /** Resolves when the first check of the table has finished. */
  ready: Promise<void> = Promise.resolve();
  ngOnInit() { this.ready = this.load(); }

  readonly stage = signal<BillStage>('loading');
  readonly message = signal('');
  readonly busy = signal(false);
  readonly estimate = signal<Estimate | null>(null);
  readonly preview = signal<BillPreview | null>(null);
  readonly view = signal<BillView | null>(null);
  readonly detailsNote = signal('');
  readonly billId = signal<string | null>(null);
  readonly ledger = signal<Ledger | null>(null);
  readonly tender = signal('');
  readonly recovery = signal<CashAttempt | null>(null);
  readonly receiptNote = signal('');
  readonly freeNote = signal('');
  readonly lastChange = signal<number | null>(null);
  readonly paidTotal = signal<number | null>(null);
  readonly printOnSettle = signal(this.readPrintPref());
  readonly canCollect = computed(() => this.permissions.hasPermission('payments:collect'));
  readonly canSettle = computed(() => this.canCollect() && (this.permissions.permissions() as readonly string[]).includes('billing:settle'));

  readonly dueMinor = computed(() => this.ledger()?.remainingMinor ?? 0);
  readonly tenderText = computed(() => { const a = this.recovery(); return a ? (a.cashTenderedMinor / 100).toFixed(2) : this.tender(); });
  readonly tenderedMinor = computed(() => this.recovery()?.cashTenderedMinor ?? rupeesToMinor(this.tender()));
  readonly changeMinor = computed(() => { const t = this.tenderedMinor(), d = this.dueMinor(); return t !== null && d > 0 && t >= d ? t - d : null; });
  readonly shortMinor = computed(() => { const t = this.tenderedMinor(), d = this.dueMinor(); return t !== null && d > 0 && t < d ? d - t : null; });
  readonly noteOptions = computed(() => { const d = this.dueMinor(); return d > 0 ? [d, ...quickNotes(d)] : []; });
  readonly canSettleNow = computed(() => {
    const l = this.ledger();
    if (this.stage() !== 'pay' || this.busy() || !l || !this.canCollect()) return false;
    return l.remainingMinor === 0 ? l.status === 'paid' && this.canSettle() : this.changeMinor() !== null;
  });

  // Retry ids are kept until the server answers, so tapping again never asks for or issues two bills.
  private requestId: string | null = null; private requestOp = crypto.randomUUID(); private issueOp = crypto.randomUUID(); private settleOp = crypto.randomUUID();

  private get options() { const s = this.scope(); return { headers: { 'X-Tenant-Id': s.tenantId, 'X-Outlet-Id': s.outletId } }; }
  private url(path: string) { return this.base + 'sessions/' + encodeURIComponent(this.session()) + '/' + path; }
  private get<T>(path: string) { return firstValueFrom(this.http.get<T>(this.url(path), this.options).pipe(timeout(15000))); }
  private post<T>(path: string, body: unknown) { return firstValueFrom(this.http.post<T>(this.url(path), body, this.options).pipe(timeout(15000))); }
  private billUrl(billId: string, tail: string) { return this.base + 'bills/' + encodeURIComponent(billId) + '/' + tail; }
  private attemptKey(billId: string) { const s = this.scope(); return ['hos_payment_v1', s.userId, s.tenantId, s.outletId, billId].join(':'); }
  private fail(e: unknown, fallback: string): string {
    if (e instanceof HttpErrorResponse) {
      const code = (e.error as { code?: unknown } | null)?.code;
      if (typeof code === 'string' && BILL_BLOCKERS[code]) return BILL_BLOCKERS[code];
      if (e.status === 403) return 'You do not have permission to bill this table.';
      if (e.status === 503) return 'Table billing is not switched on for this outlet.';
    }
    return fallback;
  }

  // ---- keyboard ----
  onKey(e: KeyboardEvent) {
    if (e.key === 'F7' && this.stage() === 'review') { e.preventDefault(); void this.printBill(true); }
    else if (e.key === 'F8' && this.stage() === 'pay') { e.preventDefault(); void this.settleCash(); }
    else if (e.altKey && /^[1-9]$/.test(e.key) && this.stage() === 'pay') {
      const amount = this.noteOptions()[Number(e.key) - 1];
      if (amount !== undefined) { e.preventDefault(); this.setTender(amount); }
    }
  }
  private focus(selector: string) {
    setTimeout(() => { const el = this.host.nativeElement.querySelector<HTMLElement>(selector); if (el && !(el as HTMLButtonElement).disabled) el.focus(); });
  }

  setTender(amountMinor: number) {
    if (this.busy() || this.recovery() || !this.canCollect()) return;
    this.tender.set((amountMinor / 100).toFixed(amountMinor % 100 ? 2 : 0));
    this.focus('[data-action="settle"]');
  }
  setPrintOnSettle(on: boolean) {
    this.printOnSettle.set(on);
    try { localStorage.setItem(PRINT_PREF, on ? '1' : '0'); } catch { /* the choice only lasts for this screen */ }
  }
  private readPrintPref() { try { return localStorage.getItem(PRINT_PREF) !== '0'; } catch { return true; } }

  // ---- reading the table ----
  /** Reads where this table is in the billing steps and shows the matching one. A table that is ready goes straight to the itemised bill. */
  async load() {
    await this.check();
    if (this.alive && this.stage() === 'review' && !this.preview()) await this.review();
  }

  private async check() {
    if (this.busy()) return;
    this.busy.set(true); this.message.set(''); this.preview.set(null); this.view.set(null);
    if (this.stage() !== 'blocked' && this.stage() !== 'error') this.stage.set('loading');
    try {
      const status = await this.get<Status>('bill-request');
      if (!this.alive) return;
      if (status.status === 'settled') { this.billId.set(status.billId); this.stage.set('paid'); if (status.billId) void this.loadDetails(status.billId); return; }
      if (status.status === 'issued' && status.billId) { await this.openBill(status.billId); return; }
      if (this.pendingItems() > 0) { this.message.set('You have items in the cart that are not sent yet. Send or clear them before billing.'); this.stage.set('blocked'); return; }
      const estimate = await this.get<Estimate>('estimate');
      if (!this.alive) return;
      this.estimate.set(estimate);
      if (status.status === 'waiting') { this.message.set(BILL_BLOCKERS['unserved']); this.stage.set('blocked'); return; }
      if (estimate.draftSubtotalMinor > 0) { this.message.set(BILL_BLOCKERS['draft']); this.stage.set('blocked'); return; }
      if (!estimate.confirmedPayableMinor) { this.message.set(BILL_BLOCKERS['empty']); this.stage.set('blocked'); return; }
      this.stage.set('review');
    } catch (e) {
      if (!this.alive) return;
      if (e instanceof HttpErrorResponse && e.status === 404) { this.stage.set('old'); return; }
      this.message.set(this.fail(e, 'Could not check the table. Try again.')); this.stage.set('error');
    } finally { if (this.alive) this.busy.set(false); }
  }

  /** An issued bill: read what is still owed, and any cash payment this device started but did not see confirmed. */
  private async openBill(billId: string) {
    const ledger = await firstValueFrom(this.http.get<Ledger>(this.billUrl(billId, 'payments'), this.options).pipe(timeout(15000)));
    if (!this.alive) return;
    this.billId.set(billId); this.ledger.set(ledger); this.restoreAttempt(billId, ledger);
    this.stage.set('pay'); this.focus('[data-tender]');
    void this.loadDetails(billId);
  }

  private restoreAttempt(billId: string, ledger: Ledger) {
    const key = this.attemptKey(billId);
    let a: CashAttempt | null = null;
    try { a = JSON.parse(localStorage.getItem(key) ?? 'null') as CashAttempt | null; } catch { a = null; }
    if (!validAttempt(a)) { this.recovery.set(null); return; }
    if (ledger.payments?.some(p => p.operationId === a!.operationId)) { try { localStorage.removeItem(key); } catch { /* cleared next time */ } this.recovery.set(null); return; }
    this.recovery.set(a);
  }

  /** The issued bill's lines and number, from its receipt. Not needed to take cash, so a failure only leaves a note. */
  private async loadDetails(billId: string) {
    try {
      const r = await this.fetchReceipt(billId);
      if (!this.alive) return;
      this.view.set(billView(r.bill.lines, r.bill.totals, r.bill.billNumber, r.bill.issuedAt));
      if (this.stage() === 'paid' && this.paidTotal() === null) this.paidTotal.set(r.paidMinor);
    } catch { if (this.alive) this.detailsNote.set('Bill details could not be loaded. The amount to collect above is correct.'); }
  }

  private fetchReceipt(billId: string) {
    return firstValueFrom(this.http.get<Receipt>(this.billUrl(billId, 'receipt'), this.options).pipe(timeout(15000)));
  }

  /** Asks for the table bill at the amount just read, then shows exactly what will be billed. */
  async review() {
    const estimate = this.estimate();
    if (!estimate || this.busy()) return;
    this.busy.set(true); this.message.set('');
    try {
      const receipt = await this.post<Receipt0>('bill-request', { operationId: this.requestOp, expectedRevision: estimate.revision });
      this.requestId = receipt.requestId;
      if (receipt.status === 'waiting') { this.message.set(BILL_BLOCKERS['unserved']); this.stage.set('blocked'); return; }
      const preview = await this.post<BillPreview>('preview', { requestId: receipt.requestId, expectedRevision: estimate.revision });
      if (!this.alive) return;
      this.preview.set(preview); this.view.set(billView(preview.lines.map(l => l.line), preview.totals));
      this.focus('[data-action="print-bill"]');
    } catch (e) {
      if (!this.alive) return;
      this.requestOp = crypto.randomUUID();
      this.message.set(this.fail(e, 'Could not prepare the bill. Check the table and try again.'));
      if (e instanceof HttpErrorResponse && e.status === 409) { this.stage.set('blocked'); }
    } finally { if (this.alive) this.busy.set(false); }
  }

  // ---- Print bill ----
  /** Issues the bill and, when asked, prints it in the same tap. The print window opens first so the browser allows it. */
  async printBill(print: boolean) {
    const preview = this.preview();
    if (this.stage() !== 'review' || !preview || !this.requestId || this.busy()) return;
    const target = print ? this.printer.open() : null;
    this.busy.set(true); this.message.set(''); this.receiptNote.set('');
    try {
      const bill = await this.post<BillPreview & { billId: string }>('issue', { requestId: this.requestId, operationId: this.issueOp, previewFingerprint: preview.previewFingerprint });
      if (!this.alive) return;
      this.billId.set(bill.billId);
      this.view.set(billView((bill.lines ?? []).map(l => l.line), bill.totals ?? preview.totals, bill.billNumber ?? null, bill.issuedAt ?? null));
      if (!(bill.lines ?? []).length) this.view.set(billView(preview.lines.map(l => l.line), preview.totals, bill.billNumber ?? null, bill.issuedAt ?? null));
      this.ledger.set(null); this.stage.set('pay');
      void this.afterIssue(bill.billId, target, print);
    } catch (e) {
      this.printer.close(target);
      if (!this.alive) return;
      if (e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500) this.issueOp = crypto.randomUUID();
      this.message.set(this.fail(e, 'No answer from the server. Tap Print bill again; it will not issue twice.'));
      if (e instanceof HttpErrorResponse && e.status === 409) { this.preview.set(null); this.view.set(null); this.stage.set('blocked'); }
    } finally { if (this.alive) this.busy.set(false); }
  }

  private async afterIssue(billId: string, target: PrintTarget | null, print: boolean) {
    try {
      const ledger = await firstValueFrom(this.http.get<Ledger>(this.billUrl(billId, 'payments'), this.options).pipe(timeout(15000)));
      if (!this.alive) return;
      this.ledger.set(ledger); this.focus('[data-tender]');
    } catch {
      if (this.alive) this.message.set('Could not read the bill balance. Close and reopen Bill to take cash.');
    }
    if (print) await this.printReceipt(billId, target);
  }

  /** Prints the receipt into a window opened in the tap. Printing never changes the bill. */
  private async printReceipt(billId: string, target: PrintTarget | null) {
    if (!target) { this.receiptNote.set('Pop-ups are blocked, so nothing printed. Allow pop-ups for this site, then use Reprint.'); return; }
    try {
      const r = await this.fetchReceipt(billId);
      const total = this.ledger()?.totalMinor ?? r.bill?.totals?.totalMinor;
      if (!validReceipt(r, billId, total)) throw new Error('receipt');
      this.printer.print(target, r);
      if (this.alive) this.receiptNote.set('');
    } catch {
      this.printer.close(target);
      if (this.alive) this.receiptNote.set('The receipt could not be printed. The bill is safe; tap Reprint to try again.');
    }
  }

  async reprint() {
    const billId = this.billId();
    if (!billId || this.busy()) return;
    await this.printReceipt(billId, this.printer.open());
  }

  // ---- Settle ----
  /** Records the cash handed over, closes the bill, then prints the receipt and frees the table. */
  async settleCash() {
    const billId = this.billId(), start = this.ledger();
    if (!billId || !start || !this.canSettleNow()) return;
    const target = this.printOnSettle() ? this.printer.open() : null;
    this.busy.set(true); this.message.set(''); this.receiptNote.set('');
    let current = start, change: number | null = null, paid = false;
    try {
      if (current.remainingMinor > 0) {
        const key = this.attemptKey(billId);
        const attempt: CashAttempt = this.recovery() ?? { operationId: crypto.randomUUID(), expectedVersion: current.version, method: 'cash',
          amountMinor: current.remainingMinor, cashTenderedMinor: this.tenderedMinor()! };
        if (!validAttempt(attempt)) { this.printer.close(target); return; }
        try { localStorage.setItem(key, JSON.stringify(attempt)); }
        catch { this.printer.close(target); this.message.set('This device cannot save the payment safely, so nothing was sent. Free some browser storage and try again.'); return; }
        this.recovery.set(attempt);
        try { await firstValueFrom(this.http.post(this.billUrl(billId, 'payments'), attempt, this.options).pipe(timeout(15000))); }
        catch (e) {
          if (refused(e)) {
            try { localStorage.removeItem(key); } catch { /* checked again on the next open */ }
            this.recovery.set(null); this.printer.close(target);
            this.message.set('The server did not record this payment. Check the amount and try again.');
            await this.reloadLedger(billId);
            return;
          }
          // No clear answer: the ledger below says whether it landed.
        }
        current = await firstValueFrom(this.http.get<Ledger>(this.billUrl(billId, 'payments'), this.options).pipe(timeout(15000)));
        if (!this.alive) return;
        if (!validLedgerShape(current, billId)) throw new Error('ledger');
        this.ledger.set(current);
        if (!current.payments.some(p => p.operationId === attempt.operationId)) {
          this.printer.close(target);
          this.message.set('No answer from the server. Tap Settle again to finish this same payment; it will not be recorded twice. Do not collect cash again.');
          return;
        }
        try { localStorage.removeItem(key); } catch { /* cleared on the next open */ }
        this.recovery.set(null); this.tender.set('');
        change = attempt.cashTenderedMinor - attempt.amountMinor;
      }
      paid = true;
      if (!this.canSettle()) { this.printer.close(target); this.message.set('Cash recorded. Someone with settle rights needs to close this bill.'); return; }
      await this.post('settle', { billId, expectedBillVersion: current.version, operationId: this.settleOp });
      if (!this.alive) return;
      this.lastChange.set(change); this.paidTotal.set(current.totalMinor);
      this.stage.set('paid'); this.settled.emit();
      void this.finish(billId, target);
    } catch (e) {
      this.printer.close(target);
      if (!this.alive) return;
      if (e instanceof HttpErrorResponse && e.status === 409) this.settleOp = crypto.randomUUID();
      this.message.set(paid
        ? 'The cash is recorded, but the bill could not be closed. Tap Close bill to try again. Do not collect cash again.'
        : 'Could not check the payment. Tap Settle again; it will not be recorded twice. Do not collect cash again.');
      if (paid) await this.reloadLedger(billId);
    } finally { if (this.alive) this.busy.set(false); }
  }

  private async reloadLedger(billId: string) {
    try {
      const l = await firstValueFrom(this.http.get<Ledger>(this.billUrl(billId, 'payments'), this.options).pipe(timeout(15000)));
      if (this.alive && validLedgerShape(l, billId)) this.ledger.set(l);
    } catch { /* the message already says what to do */ }
  }

  private async finish(billId: string, target: PrintTarget | null) {
    if (target) await this.printReceipt(billId, target);
    await this.freeTable();
  }

  /** Frees the table (or closes the takeaway token) once its bill is settled. */
  private async freeTable() {
    const s = this.scope();
    try {
      if (this.takeaway()) {
        await firstValueFrom(this.tables.closeTakeaway(s, this.session()).pipe(timeout(15000)));
        if (this.alive) this.freeNote.set('Token closed.');
        return;
      }
      const tableId = this.tableId();
      if (!tableId) return;
      if (!this.permissions.hasPermission('tables:manage')) { if (this.alive) this.freeNote.set('Ask someone with table access to free this table.'); return; }
      const table = await firstValueFrom(this.tables.getOne(s.tenantId, s.outletId, tableId).pipe(timeout(15000)));
      if (table?.status !== 'occupied' || table.sessionId !== this.session()) return;
      await firstValueFrom(this.tables.change(s.tenantId, s.outletId, tableId, 'close', table.version).pipe(timeout(15000)));
      if (this.alive) this.freeNote.set('Table freed.');
    } catch {
      if (this.alive) this.freeNote.set(this.takeaway() ? 'Bill closed. Close the token from the takeaway list.' : 'Bill closed. Free the table from the floor.');
    }
  }
}
