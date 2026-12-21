import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PermissionService } from '../../core/auth/permission.service';
import { Ledger, PaymentRecordingComponent } from '../orders/payment-recording.component';

export interface TableBillScope { tenantId: string; outletId: string; userId: string; }
interface Estimate { revision: string; confirmedPayableMinor: number | null; draftSubtotalMinor: number; }
interface Status { status: 'none' | 'ready' | 'waiting' | 'issued' | 'stale' | 'settled'; revision: string | null; billId: string | null; }
interface Receipt { requestId: string; status: string; }
export interface BillPreview {
  requestId: string; revision: string; previewFingerprint: string;
  totals: { totalMinor: number; taxableMinor: number; taxMinor: number; roundingMinor: number; subtotalMinor?: number; discountMinor?: number };
  lines: { orderId: string; line: { orderItemId: string; itemName: string; quantity: number; totalMinor: number } }[];
}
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

/** The Bill step of the ticket: check the table, issue one bill for every KOT, take payment, then settle. */
@Component({
  selector: 'app-table-bill',
  standalone: true,
  imports: [CurrencyPipe, RouterLink, PaymentRecordingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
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
      @case ('review') {
        @if (preview(); as p) {
          <ul class="tb-lines">
            @for (l of p.lines; track l.line.orderItemId) { <li><span>{{ l.line.quantity }} × {{ l.line.itemName }}</span><span>{{ l.line.totalMinor / 100 | currency:'INR' }}</span></li> }
          </ul>
          <dl class="tb-totals">
            <div><dt>Taxable</dt><dd>{{ p.totals.taxableMinor / 100 | currency:'INR' }}</dd></div>
            <div><dt>Tax</dt><dd>{{ p.totals.taxMinor / 100 | currency:'INR' }}</dd></div>
            @if (p.totals.roundingMinor) { <div><dt>Rounding</dt><dd>{{ p.totals.roundingMinor / 100 | currency:'INR' }}</dd></div> }
            <div class="tb-grand"><dt>Total</dt><dd>{{ p.totals.totalMinor / 100 | currency:'INR' }}</dd></div>
          </dl>
          @if (message()) { <p class="tb-note" role="alert">{{ message() }}</p> }
          <p class="tb-muted">After you issue the bill, items can no longer be added or cancelled on this table.</p>
          <button type="button" class="tb-btn tb-primary" [disabled]="busy()" (click)="issue()">{{ busy() ? 'Issuing…' : 'Issue bill' }}</button>
        } @else {
          @if (busy() || !message()) { <p class="tb-muted" role="status">Preparing the bill…</p> }
          @else {
            <p class="tb-note" role="alert">{{ message() }}</p>
            <button type="button" class="tb-btn tb-primary" (click)="review()">Try again</button>
          }
        }
      }
      @case ('pay') {
        <p class="tb-muted">Bill total {{ totalMinor() / 100 | currency:'INR' }}</p>
        <app-payment-recording [sessionBill]="true" [scope]="scope()" [billId]="billId()!" [totalMinor]="totalMinor()"
          [canCollect]="canCollect()" [disabled]="busy()" (ledgerChanged)="ledger.set($event)" (ledgerVersion)="ledgerVersion.set($event)" />
        @if (message()) { <p class="tb-note" role="alert">{{ message() }}</p> }
        @if (ledger()?.status === 'paid' && !ledger()?.remainingMinor) {
          @if (canSettle()) { <button type="button" class="tb-btn tb-primary" [disabled]="busy()" (click)="settle()">{{ busy() ? 'Closing…' : 'Close bill' }}</button> }
          @else { <p class="tb-note">Paid in full. Someone with settle rights needs to close this bill.</p> }
        }
      }
      @case ('paid') { <p class="tb-ok" role="status">Paid and closed. You can close the table from the floor.</p> }
      @case ('error') {
        <p class="tb-note" role="alert">{{ message() }}</p>
        <button type="button" class="tb-btn" [disabled]="busy()" (click)="load()">Try again</button>
      }
    }
  `,
  styles: [`
    :host { display: grid; gap: 12px; }
    .tb-lines { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .tb-lines li, .tb-totals div { display: flex; justify-content: space-between; gap: 12px; }
    .tb-totals { margin: 0; display: grid; gap: 4px; } .tb-totals dt, .tb-totals dd { margin: 0; }
    .tb-grand { font-size: 1.15rem; font-weight: 700; border-top: 1px dashed var(--border-strong); padding-top: 8px; }
    .tb-muted { color: var(--ink-secondary, #5E6480); margin: 0; } .tb-ok { color: var(--status-success-ink); font-weight: 600; margin: 0; }
    .tb-note { background: var(--status-warning-bg); border-radius: 10px; padding: 8px 10px; margin: 0; }
    .tb-btn { min-height: 48px; border: 1px solid var(--border-strong); border-radius: 12px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; text-decoration: none; color: inherit; padding: 0 16px; }
    .tb-primary { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; } .tb-btn:disabled { opacity: .55; cursor: not-allowed; }
  `],
})
export class TableBillComponent implements OnInit {
  readonly scope = input.required<TableBillScope>();
  readonly session = input.required<string>();
  /** Items still waiting in the device cart, which the bill would not include. */
  readonly pendingItems = input(0);
  readonly closed = output<void>();
  readonly settled = output<void>();

  private readonly http = inject(HttpClient);
  private readonly permissions = inject(PermissionService);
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
  readonly billId = signal<string | null>(null);
  readonly totalMinor = signal(0);
  readonly ledger = signal<Ledger | null>(null);
  readonly ledgerVersion = signal(0);
  readonly canCollect = computed(() => this.permissions.hasPermission('payments:collect'));
  readonly canSettle = computed(() => this.canCollect() && (this.permissions.permissions() as readonly string[]).includes('billing:settle'));
  // Retry ids are kept until the server answers, so tapping again never asks for or issues two bills.
  private requestId: string | null = null; private requestOp = crypto.randomUUID(); private issueOp = crypto.randomUUID(); private settleOp = crypto.randomUUID();

  private get options() { const s = this.scope(); return { headers: { 'X-Tenant-Id': s.tenantId, 'X-Outlet-Id': s.outletId } }; }
  private url(path: string) { return this.base + 'sessions/' + encodeURIComponent(this.session()) + '/' + path; }
  private get<T>(path: string) { return firstValueFrom(this.http.get<T>(this.url(path), this.options).pipe(timeout(15000))); }
  private post<T>(path: string, body: unknown) { return firstValueFrom(this.http.post<T>(this.url(path), body, this.options).pipe(timeout(15000))); }
  private fail(e: unknown, fallback: string): string {
    if (e instanceof HttpErrorResponse) {
      const code = (e.error as { code?: unknown } | null)?.code;
      if (typeof code === 'string' && BILL_BLOCKERS[code]) return BILL_BLOCKERS[code];
      if (e.status === 403) return 'You do not have permission to bill this table.';
      if (e.status === 503) return 'Table billing is not switched on for this outlet.';
    }
    return fallback;
  }

  /** Reads where this table is in the billing steps and shows the matching one. A table that is ready goes straight to the itemised bill. */
  async load() {
    await this.check();
    if (this.alive && this.stage() === 'review' && !this.preview()) await this.review();
  }

  private async check() {
    if (this.busy()) return;
    this.busy.set(true); this.message.set(''); this.preview.set(null);
    if (this.stage() !== 'blocked' && this.stage() !== 'error') this.stage.set('loading');
    try {
      const status = await this.get<Status>('bill-request');
      if (!this.alive) return;
      if (status.status === 'settled') { this.stage.set('paid'); return; }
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

  private async openBill(billId: string) {
    const ledger = await firstValueFrom(this.http.get<Ledger>(this.base + 'bills/' + encodeURIComponent(billId) + '/payments', this.options).pipe(timeout(15000)));
    this.billId.set(billId); this.totalMinor.set(ledger.totalMinor); this.ledger.set(ledger); this.stage.set('pay');
  }

  /** Asks for the table bill at the amount just read, then shows exactly what will be billed. */
  async review() {
    const estimate = this.estimate();
    if (!estimate || this.busy()) return;
    this.busy.set(true); this.message.set('');
    try {
      const receipt = await this.post<Receipt>('bill-request', { operationId: this.requestOp, expectedRevision: estimate.revision });
      this.requestId = receipt.requestId;
      if (receipt.status === 'waiting') { this.message.set(BILL_BLOCKERS['unserved']); this.stage.set('blocked'); return; }
      const preview = await this.post<BillPreview>('preview', { requestId: receipt.requestId, expectedRevision: estimate.revision });
      if (this.alive) this.preview.set(preview);
    } catch (e) {
      if (!this.alive) return;
      this.requestOp = crypto.randomUUID();
      this.message.set(this.fail(e, 'Could not prepare the bill. Check the table and try again.'));
      if (e instanceof HttpErrorResponse && e.status === 409) { this.stage.set('blocked'); }
    } finally { if (this.alive) this.busy.set(false); }
  }

  async issue() {
    const preview = this.preview();
    if (!preview || !this.requestId || this.busy()) return;
    this.busy.set(true); this.message.set('');
    try {
      const bill = await this.post<BillPreview & { billId: string }>('issue', { requestId: this.requestId, operationId: this.issueOp, previewFingerprint: preview.previewFingerprint });
      if (!this.alive) return;
      this.billId.set(bill.billId); this.totalMinor.set(bill.totals.totalMinor); this.ledger.set(null); this.stage.set('pay');
    } catch (e) {
      if (!this.alive) return;
      if (e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500) this.issueOp = crypto.randomUUID();
      this.message.set(this.fail(e, 'No answer from the server. Tap Issue bill again; it will not issue twice.'));
      if (e instanceof HttpErrorResponse && e.status === 409) { this.preview.set(null); this.stage.set('blocked'); }
    } finally { if (this.alive) this.busy.set(false); }
  }

  async settle() {
    const ledger = this.ledger(), billId = this.billId();
    if (!ledger || !billId || this.busy() || ledger.status !== 'paid' || ledger.remainingMinor !== 0) return;
    this.busy.set(true); this.message.set('');
    try {
      await this.post('settle', { billId, expectedBillVersion: ledger.version, operationId: this.settleOp });
      if (!this.alive) return;
      this.stage.set('paid'); this.settled.emit();
    } catch (e) {
      if (!this.alive) return;
      this.message.set('Could not close the bill. Check the payment and try again. Do not collect again.');
    } finally { if (this.alive) this.busy.set(false); }
  }
}
