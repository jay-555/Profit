import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { OrderScope } from '../../core/models/order.models';
import { validTotals } from '../billing/bill-totals.component';
import { BillSheetComponent } from '../ticket/bill-sheet.component';
import { BillView, CashDesk, CashLedger, PrintTarget, ReceiptPrinter, billView, cashAttemptKey, validCashLedger } from '../ticket/bill-settle';
import { CashPanelComponent } from '../ticket/cash-panel.component';
import { BillCorrectionComponent } from './bill-correction.component';
import { Receipt, validReceipt } from './bill-receipt.component';
import { recordReprint } from './record-reprint';
import { Ledger, PaymentRecordingComponent } from './payment-recording.component';
import { Attempt, Bill, Preview, hash, savedDiscountRequest, uuid, validLines } from './order-bill.model';

export type OrderBillStage = 'loading' | 'waiting' | 'review' | 'recover' | 'pay' | 'done' | 'error';

/**
 * The Bill & Settle screen for one POS order (takeaway tokens and tables billed one order at a time).
 * Print bill issues and prints in one tap; Settle records the cash handed over, completes the order and prints the receipt
 * (the server closes a takeaway token with its last order). It keeps a saved issuance attempt, so a dropped connection never issues twice.
 */
@Component({
  selector: 'app-order-bill',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, RouterLink, BillSheetComponent, CashPanelComponent, BillCorrectionComponent, PaymentRecordingComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <section class="ob-layout" aria-label="Bill and settle" [attr.aria-busy]="busy()">
      <section class="ob-bill" aria-label="Bill">
        <header class="ob-head">
          <span class="ob-chip" [attr.data-state]="stage()">{{ chip() }}</span>
          @if (billNumber(); as no) { <span class="ob-billno">{{ no }}</span> }
          @if (issuedAt(); as at) { <span class="ob-muted">{{ at | date:'dd MMM, HH:mm':'+0530' }}</span> }
        </header>
        @if (view(); as v) { <app-bill-sheet [view]="v" /> }
        @else if (stage() === 'loading') { <p class="ob-muted" role="status">Checking the bill…</p> }
        @if (stage() === 'pay' && bill(); as b) {
          <details class="ob-more" (toggle)="correctionOpen.set($any($event.target).open)"><summary>Bill correction</summary>
            @if (correctionOpen()) { <app-bill-correction [scope]="scope()" [billId]="b.id" [lines]="b.lines" /> }
          </details>
        }
      </section>

      <section class="ob-cash" aria-label="Cash">
        @switch (stage()) {
          @case ('waiting') { <p class="ob-note" role="status">{{ message() }}</p> }
          @case ('error') {
            <p class="ob-note" role="alert">{{ message() }}</p>
            <button type="button" class="ob-btn" [disabled]="busy()" (click)="start()">Try again</button>
          }
          @case ('recover') {
            <p class="ob-note" role="alert">A bill may already have been issued for this order. Check it before doing anything else; it will not be issued twice.</p>
            @if (message()) { <p class="ob-note" role="alert">{{ message() }}</p> }
            <button type="button" class="ob-btn ob-primary" [disabled]="busy() || disabled()" (click)="issue(false)">Check the bill</button>
          }
          @case ('review') {
            @if (preview(); as p) {
              <div class="ob-due"><span>Bill total</span><strong>{{ p.totals.totalMinor / 100 | currency:'INR' }}</strong></div>
              @if (message()) { <p class="ob-note" role="alert">{{ message() }}</p> }
              @if (stale()) {
                <p class="ob-note" role="alert">The order changed after this bill was prepared.</p>
                <button type="button" class="ob-btn ob-primary" [disabled]="busy()" (click)="loadPreview()">Use new total</button>
              } @else {
                <p class="ob-muted">After you print the bill, this order can no longer be changed.</p>
                <button type="button" class="ob-btn ob-primary" data-action="print-bill" [disabled]="busy() || disabled()" (click)="issue(true)">
                  {{ busy() ? 'Printing…' : 'Print bill' }} <kbd>F7</kbd>
                </button>
                <button type="button" class="ob-link" data-action="issue-only" [disabled]="busy() || disabled()" (click)="issue(false)">Issue without printing</button>
              }
            } @else if (message()) {
              <p class="ob-note" role="alert">{{ message() }}</p>
              <button type="button" class="ob-btn" [disabled]="busy()" (click)="loadPreview()">Try again</button>
            } @else { <p class="ob-muted" role="status">Preparing the bill…</p> }
          }
          @case ('pay') {
            @if ((otherPay() || (ledger()?.remainingMinor && canCollect() && (ledger()?.cashEnabled === false || ledger()?.reservedMinor))) && bill() && ledger(); as l) {
              <app-payment-recording [scope]="scope()" [billId]="bill()!.id" [totalMinor]="l.totalMinor"
                [canCollect]="canCollect()" [disabled]="busy()" (ledgerChanged)="otherLedger($event)" />
              <button type="button" [hidden]="ledger()?.cashEnabled === false || !!ledger()?.reservedMinor" class="ob-link" data-action="cash-pay" (click)="otherPay.set(false)">Back to cash</button>
            } @else {
              <app-cash-panel [desk]="cash" [busy]="busy()" [canCollect]="canCollect()" [ready]="canSettleNow()" [message]="message()"
                closeLabel="Complete order" (settle)="settleCash()" />
              @if (cash.dueMinor() && canCollect()) { <button type="button" class="ob-link" data-action="other-pay" [disabled]="busy() || !!cash.recovery()" (click)="otherPay.set(true)">Split or pay another way</button> }
            }
            @if (receiptNote()) { <p class="ob-muted" role="status">{{ receiptNote() }}</p> }
            @if (bill()) { <button type="button" class="ob-link" data-action="reprint" [disabled]="busy()" (click)="reprint()">Print bill again</button> }
          }
          @case ('done') {
            <div class="ob-paid" role="status">
              <strong>Paid @if (bill(); as b) { {{ b.totals.totalMinor / 100 | currency:'INR' }} }</strong>
              @if (lastChange() !== null) { <span>Change {{ lastChange()! / 100 | currency:'INR' }}</span> }
              @if (billNumber(); as no) { <span>Bill {{ no }}</span> }
            </div>
            @if (freeNote()) { <p class="ob-muted" role="status">{{ freeNote() }}</p> }
            @if (receiptNote()) { <p class="ob-muted" role="status">{{ receiptNote() }}</p> }
            @if (bill()) { <button type="button" class="ob-btn" data-action="reprint" [disabled]="busy()" (click)="reprint()">Reprint receipt</button> }
            @if (tableSession()) {
              <a class="ob-link" routerLink="/live-tables" [queryParams]="{ session: tableSession(), outlet: scope().outletId }">Manage this table</a>
            }
          }
          @default { <p class="ob-muted" role="status">Checking the bill…</p> }
        }
      </section>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .ob-layout { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(260px, 1fr); gap: 20px; align-items: start; }
    @media (max-width: 720px) { .ob-layout { grid-template-columns: minmax(0, 1fr); } }
    .ob-bill, .ob-cash { display: grid; gap: 12px; min-width: 0; }
    .ob-cash { background: var(--surface-muted, #F5F6FB); border-radius: 14px; padding: 16px; }
    .ob-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .ob-chip { font-size: .8rem; font-weight: 700; border-radius: 999px; padding: 2px 10px; background: var(--status-warning-bg, #FFF4D6); }
    .ob-chip[data-state='pay'] { background: var(--status-info-bg, #E3ECFF); } .ob-chip[data-state='done'] { background: var(--status-success-bg, #DDF5E4); }
    .ob-billno { font-weight: 700; }
    .ob-due { display: grid; gap: 2px; } .ob-due span { color: var(--ink-secondary, #5E6480); } .ob-due strong { font-size: 2rem; font-variant-numeric: tabular-nums; }
    .ob-paid { display: grid; gap: 4px; background: var(--status-success-bg, #DDF5E4); color: var(--status-success-ink, #1B7A3D); border-radius: 12px; padding: 12px; }
    .ob-paid strong { font-size: 1.4rem; }
    .ob-muted { color: var(--ink-secondary, #5E6480); margin: 0; }
    .ob-note { background: var(--status-warning-bg); border-radius: 10px; padding: 8px 10px; margin: 0; }
    .ob-btn { min-height: 48px; border: 1px solid var(--border-strong); border-radius: 12px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; padding: 0 16px; }
    .ob-primary { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; min-height: 56px; font-size: 1.1rem; }
    .ob-btn:disabled { opacity: .55; cursor: not-allowed; }
    .ob-link { background: none; border: 0; padding: 4px 0; font: inherit; color: var(--accent-primary, #3B3FB0); text-decoration: underline; cursor: pointer; justify-self: start; }
    .ob-more summary { cursor: pointer; color: var(--ink-secondary, #5E6480); }
    @media (pointer: coarse) { kbd { display: none; } }
    kbd { font: inherit; font-size: .72rem; opacity: .75; border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; margin-left: 6px; }
  `],
})
export class OrderBillComponent {
  readonly scope = input.required<OrderScope & { userId: string }>();
  readonly orderId = input.required<string>();
  readonly version = input.required<number>();
  readonly completed = input(false);
  readonly disabled = input(false);
  readonly canCheckout = input(false);
  readonly canCollect = input(false);
  readonly canComplete = input(false);
  readonly kitchenReady = input(false);
  readonly canReadKitchen = input(true);
  /** A dine-in session billed one order at a time: offer the way back to the table once paid. */
  readonly tableSession = input<string | null>(null);
  /** A takeaway token's session; the server closes it once its last order is completed. */
  readonly takeawaySession = input<string | null>(null);
  readonly orderCompleted = output<void>();

  private readonly http = inject(HttpClient);
  private readonly printer = inject(ReceiptPrinter);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly base = environment.apiBaseUrl + '/tenants/current/billing';
  private generation = 0;
  private startedFor = '';
  private alive = true;

  readonly stage = signal<OrderBillStage>('loading');
  readonly busy = signal(false);
  readonly message = signal('');
  readonly preview = signal<Preview | null>(null);
  readonly bill = signal<Bill | null>(null);
  readonly attempt = signal<Attempt | null>(null);
  readonly receiptNote = signal('');
  readonly freeNote = signal('');
  readonly lastChange = signal<number | null>(null);
  /** The correction panel loads its own data, so it is only built once opened. */
  readonly correctionOpen = signal(false);
  readonly cash = new CashDesk();
  readonly ledger = this.cash.ledger;
  /** UPI and card still go through the full payment panel; cash is the fast path. */
  readonly otherPay = signal(false);
  otherLedger(l: Ledger | null) {
    const b = this.bill();
    if (!l || !b) return;
    this.ledger.set(l as CashLedger);
    if (l.status !== b.status) this.bill.set({ ...b, status: l.status });
    if (l.remainingMinor === 0) this.otherPay.set(false);
  }

  readonly view = computed<BillView | null>(() => {
    const b = this.bill(), p = this.preview();
    return b ? billView(b.lines, b.totals, b.billNumber) : p ? billView(p.lines, p.totals) : null;
  });
  readonly billNumber = computed(() => this.bill()?.billNumber ?? null);
  readonly issuedAt = signal<string | null>(null);
  readonly stale = computed(() => { const p = this.preview(); return !!p && p.orderVersion !== this.version(); });
  readonly mayPreview = computed(() => this.canCheckout() && (this.kitchenReady() || !this.canReadKitchen()));
  readonly chip = computed(() => ({ review: 'Running', recover: 'Running', pay: 'Bill printed', done: 'Paid' } as Record<string, string>)[this.stage()] ?? 'Running');
  readonly canSettleNow = computed(() => {
    const l = this.ledger();
    if (this.stage() !== 'pay' || this.busy() || this.disabled() || !l || !this.canCollect() || !this.cash.covered()) return false;
    return l.remainingMinor > 0 || this.canComplete();
  });

  private readonly key = computed(() => { const s = this.scope(); return ['hos_bill_v1', s.userId, s.tenantId, s.outletId, this.orderId()].join(':'); });
  private headers() { const s = this.scope(); return { 'X-Tenant-Id': s.tenantId, 'X-Outlet-Id': s.outletId }; }
  private get<T>(url: string) { return firstValueFrom(this.http.get<T>(this.base + url, { headers: this.headers() }).pipe(timeout(15000))); }
  private post<T>(url: string, body: unknown) { return firstValueFrom(this.http.post<T>(this.base + url, body, { headers: this.headers() }).pipe(timeout(15000))); }
  private request() { return { orderId: this.orderId(), expectedOrderVersion: this.version(), itemDiscounts: [] as never[], ...savedDiscountRequest(this.scope(), this.orderId()) }; }
  private reason(e: unknown, fallback: string) {
    const info = extractApiErrorInfo(e);
    return info.status === 0 ? fallback : e instanceof HttpErrorResponse ? info.message : fallback;
  }

  /** Resolves when the current read of the bill has finished. */
  ready: Promise<void> = Promise.resolve();

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.alive = false; });
    // Read the bill again only when what decides the step changes, not on every change detection.
    effect(() => {
      const state = [this.key(), this.canCheckout(), this.kitchenReady(), this.completed()].join('|');
      untracked(() => { if (state !== this.startedFor) { this.startedFor = state; this.ready = this.start(); } });
    });
  }

  onKey(e: KeyboardEvent) {
    if (e.key === 'F7' && this.stage() === 'review' && !this.stale()) { e.preventDefault(); void this.issue(true); }
  }
  private focus(selector: string) {
    setTimeout(() => { const el = this.host.nativeElement.querySelector<HTMLElement>(selector); if (el && !(el as HTMLButtonElement).disabled) el.focus(); });
  }

  /** Finds where this order is: a saved issuance to recover, an issued bill, or nothing yet. */
  async start() {
    const seq = ++this.generation;
    this.busy.set(false); this.message.set(''); this.preview.set(null); this.bill.set(null); this.ledger.set(null); this.attempt.set(null);
    this.stage.set('loading');
    let saved: Attempt | null = null;
    try { saved = this.readAttempt(); }
    catch { this.message.set('Billing recovery storage is unavailable on this device, so billing is blocked. Reload the page.'); this.stage.set('error'); return; }
    this.attempt.set(saved);
    if (saved && !saved.billId) { this.stage.set('recover'); return; }
    try {
      let b: Bill | null;
      if (saved?.billId) {
        b = await this.get<Bill>('/bills/' + encodeURIComponent(saved.billId));
      } else {
        const response = await firstValueFrom(this.http.get<Bill>(
          this.base + '/orders/' + encodeURIComponent(this.orderId()) + '/bill', {
            headers: this.headers(), params: this.completed() ? {} : { optional: 'true' }, observe: 'response'
          }).pipe(timeout(15000)));
        if (seq !== this.generation) return;
        if (response.status === 204 && !this.completed()) { await this.waitOrPreview(); return; }
        b = response.body;
      }
      if (seq !== this.generation) return;
      if (!b || !this.validBill(b)) throw new Error('Invalid bill');
      await this.openBill(b, seq);
    } catch (e) {
      if (seq !== this.generation) return;
      if (!saved && !this.completed() && e instanceof HttpErrorResponse && e.status === 404) { await this.waitOrPreview(); return; }
      this.message.set('Could not check this order’s bill. Try again before taking cash.'); this.stage.set('error');
    }
  }

  private async waitOrPreview() {
    if (!this.canCheckout()) { this.message.set('No bill yet. Ask a cashier to bill this order.'); this.stage.set('waiting'); return; }
    if (!this.mayPreview()) { this.message.set('Billing waits until every kitchen ticket for this order is served.'); this.stage.set('waiting'); return; }
    this.stage.set('review');
    await this.loadPreview();
  }

  private async openBill(b: Bill, seq: number) {
    this.bill.set(b); this.preview.set(null);
    if (this.completed()) { this.stage.set('done'); return; }
    this.stage.set('pay');
    const l = await this.get<CashLedger>('/bills/' + encodeURIComponent(b.id) + '/payments');
    if (seq !== this.generation) return;
    if (!validCashLedger(l, b.id)) throw new Error('Invalid ledger');
    this.ledger.set(l); this.cash.restore(cashAttemptKey(this.scope(), b.id), l);
    this.focus('[data-tender]');
  }

  private validBill(b: Bill) {
    const a = this.attempt();
    return !!b && uuid.test(b.id) && b.orderId === this.orderId() && b.currency === 'INR' && typeof b.billNumber === 'string' && !!b.billNumber.trim()
      && ['issued', 'partially_paid', 'paid'].includes(b.status) && validTotals(b.totals) && validLines(b.lines, b.totals)
      && (!a || ((!a.billId || a.billId === b.id) && b.orderVersion === a.preview.expectedOrderVersion));
  }

  private readAttempt(): Attempt | null {
    const raw = localStorage.getItem(this.key());
    if (!raw) return null;
    const a = JSON.parse(raw) as Attempt;
    if (!uuid.test(a.operationId) || !hash.test(a.previewFingerprint) || a.preview?.orderId !== this.orderId() || (a.billId !== undefined && !uuid.test(a.billId))) throw new Error('Invalid recovery');
    return a;
  }

  async loadPreview() {
    if (this.busy() || !this.mayPreview() || this.attempt()) return;
    const seq = this.generation, request = this.request();
    this.busy.set(true); this.message.set(''); this.preview.set(null);
    try {
      const p = await this.post<Preview>('/preview', request);
      if (seq !== this.generation) return;
      if (!p || p.orderId !== request.orderId || p.orderVersion !== request.expectedOrderVersion || p.currency !== 'INR' || !hash.test(p.previewFingerprint) || !validTotals(p.totals) || !validLines(p.lines, p.totals)) throw new Error('Invalid preview');
      this.preview.set(p); this.focus('[data-action="print-bill"]');
    } catch (e) {
      if (seq === this.generation) this.message.set(this.reason(e, 'Could not prepare the bill. Check your connection and try again.'));
    } finally { if (seq === this.generation) this.busy.set(false); }
  }

  /** Issues the bill (or recovers a saved issuance) and, when asked, prints it in the same tap. */
  async issue(print: boolean) {
    if (this.busy() || this.disabled() || this.bill()) return;
    const seq = this.generation, key = this.key();
    let a = this.attempt();
    if (!a) {
      const p = this.preview();
      if (!p || this.stale() || !this.mayPreview()) return;
      a = { operationId: crypto.randomUUID(), preview: this.request(), previewFingerprint: p.previewFingerprint };
      try { localStorage.setItem(key, JSON.stringify(a)); }
      catch { this.message.set('This device cannot save the bill safely, so nothing was sent. Free some browser storage and try again.'); return; }
      this.attempt.set(a);
    }
    const target = print ? this.printer.open() : null;
    this.busy.set(true); this.message.set(''); this.receiptNote.set('');
    try {
      const b = a.billId
        ? await this.get<Bill>('/bills/' + encodeURIComponent(a.billId))
        : await this.post<Bill>('/bills', { operationId: a.operationId, preview: a.preview, previewFingerprint: a.previewFingerprint });
      if (seq !== this.generation) { this.printer.close(target); return; }
      if (!this.validBill(b)) throw new Error('Invalid bill');
      const saved = { ...a, billId: b.id };
      try { localStorage.setItem(key, JSON.stringify(saved)); } catch { /* the bill can still be found by its order */ }
      this.attempt.set(saved);
      this.busy.set(false);
      await this.openBill(b, seq);
      if (print) await this.printReceipt(b.id, target);
    } catch (e) {
      this.printer.close(target);
      if (seq !== this.generation) return;
      this.message.set(this.reason(e, 'No answer from the server. Tap again to check; the bill will not be issued twice.'));
      this.stage.set(this.bill() ? 'pay' : 'recover');
    } finally { if (seq === this.generation) this.busy.set(false); }
  }

  private async printReceipt(billId: string, target: PrintTarget | null, again = false) {
    if (!target) { this.receiptNote.set('Printing could not start on this device, so nothing printed. Tap Reprint to try again.'); return; }
    try {
      const r = await this.get<Receipt>('/bills/' + encodeURIComponent(billId) + '/receipt');
      if (!validReceipt(r, billId, this.bill()?.totals.totalMinor ?? r.bill?.totals?.totalMinor)) throw new Error('receipt');
      this.printer.print(target, r);
      if (again) recordReprint(this.http, this.scope(), billId);
      if (this.alive) this.receiptNote.set('');
    } catch {
      this.printer.close(target);
      if (this.alive) this.receiptNote.set('The receipt could not be printed. The bill is safe; tap Reprint to try again.');
    }
  }

  async reprint() {
    const b = this.bill();
    if (!b || this.busy()) return;
    await this.printReceipt(b.id, this.printer.open(), true);
  }

  /** Records the cash handed over, completes the order and prints the receipt. */
  async settleCash() {
    const b = this.bill(), start = this.ledger();
    if (!b || !start || !this.canSettleNow()) return;
    const seq = this.generation, version = this.version();
    const target = this.cash.printOnSettle() ? this.printer.open() : null;
    this.busy.set(true); this.message.set(''); this.receiptNote.set('');
    let change: number | null = null, paid = false;
    try {
      if (start.remainingMinor > 0) {
        const outcome = await this.cash.record(cashAttemptKey(this.scope(), b.id),
          a => this.post('/bills/' + encodeURIComponent(b.id) + '/payments', a),
          () => this.get<CashLedger>('/bills/' + encodeURIComponent(b.id) + '/payments'));
        if (seq !== this.generation) return;
        if (outcome.kind !== 'recorded') {
          this.printer.close(target);
          if (outcome.kind === 'refused') { this.message.set('The server did not record this payment. Check the amount and try again.'); await this.reloadLedger(b.id); }
          else if (outcome.kind === 'unknown') this.message.set('No answer from the server. Tap Settle again to finish this same payment; it will not be recorded twice. Do not collect cash again.');
          else if (outcome.kind === 'storage') this.message.set('This device cannot save the payment safely, so nothing was sent. Free some browser storage and try again.');
          return;
        }
        change = outcome.changeMinor;
        this.bill.set({ ...b, status: outcome.ledger.status });
      }
      paid = true;
      if (!this.canComplete()) { this.printer.close(target); this.message.set('Cash recorded. Ask someone with order completion access to complete this order.'); return; }
      const result = await this.post<{ orderId: string; billId: string; orderVersion: number; status: string }>(
        '/orders/' + encodeURIComponent(this.orderId()) + '/complete', { expectedVersion: version });
      if (!result || result.orderId !== this.orderId() || result.billId !== b.id || result.orderVersion !== version + 1 || result.status !== 'completed') throw new Error('Unverified completion');
      try { localStorage.removeItem(this.key()); } catch { /* harmless: the next open finds the bill by its order */ }
      this.lastChange.set(change); this.stage.set('done');
      // The server closes a takeaway token once its last open order is paid and completed.
      if (this.takeawaySession()) this.freeNote.set('Order completed. The token closes once all its orders are paid.');
      this.orderCompleted.emit();
      if (target) await this.printReceipt(b.id, target);
    } catch (e) {
      this.printer.close(target);
      if (seq !== this.generation) return;
      this.message.set(paid
        ? 'The cash is recorded, but the order could not be completed. Tap Complete order to try again. Do not collect cash again.'
        : 'Could not check the payment. Tap Settle again; it will not be recorded twice. Do not collect cash again.');
      if (paid) await this.reloadLedger(b.id);
    } finally { if (seq === this.generation) this.busy.set(false); }
  }

  private async reloadLedger(billId: string) {
    try {
      const l = await this.get<CashLedger>('/bills/' + encodeURIComponent(billId) + '/payments');
      if (validCashLedger(l, billId)) this.ledger.set(l);
    } catch { /* the message already says what to do */ }
  }
}
