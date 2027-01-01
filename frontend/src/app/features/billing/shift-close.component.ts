import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { HttpClient, HttpContext, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo, SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { paymentCodeLabel } from '../orders/payment-labels';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';

interface Tender { method: string; amountMinor: number; count: number; tipMinor?: number; }
interface ExceptionRow { kind: string; amountMinor: number; reason: string; }
interface ItemRow { name: string; quantity: number; totalMinor: number; }
interface Report {
  refundMinor?: number; tipMinor?: number; creditMinor?: number; tenderTotalMinor: number; tenders: Tender[]; cashExpectedMinor: number;
  cashCountedMinor: number | null; cashVarianceMinor: number | null; openChecks: number;
  exceptions: ExceptionRow[]; items: ItemRow[]; correctionsReady: boolean;
}
export function countedMinor(value: string): number | null {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, part = ''] = value.split('.');
  return Number(whole) * 100 + Number(part.padEnd(2, '0'));
}

export function shiftCloseFailure(error: unknown): { message: string; supportRef: string | null } {
  if (error instanceof HttpErrorResponse) {
    const info = extractApiErrorInfo(error);
    const supportRef = info.traceId;
    if (error.status === 0) {
      return { message: 'Shift close is offline. Check the connection, then tap Retry.', supportRef: null };
    }
    if (error.status === 401 || error.status === 403) {
      return { message: "You don't have access to this outlet's close.", supportRef };
    }
    if (error.status === 503) {
      if (info.code === 'schema_unavailable' || /database update|schema unavailable/i.test(info.message)) {
        return { message: 'Shift close needs a database update.', supportRef };
      }
      if (info.code === 'database_unavailable' || /cannot reach the database|temporarily unavailable/i.test(info.message)) {
        return { message: 'Shift close cannot reach the database right now. Tap Retry in a moment.', supportRef };
      }
      return { message: info.message || 'Shift close is unavailable right now. Tap Retry.', supportRef };
    }
    if (error.status === 400) {
      return { message: info.message || 'Counted cash cannot be negative.', supportRef };
    }
    return { message: 'Shift close could not be loaded. Tap Retry.', supportRef };
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return { message: 'Shift close took too long to load. Tap Retry.', supportRef: null };
  }
  return { message: 'Shift close could not be loaded. Tap Retry.', supportRef: null };
}

@Component({
  selector: 'app-shift-close',
  standalone: true,
  imports: [CurrencyPipe, OperationsHeaderComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
<section class="ops-page">
  <app-operations-header heading="Shift close" [outlet]="outletName()" detail="Tenders, cash variance, open checks and reason-coded corrections for the outlet day." action="Refresh close" [disabled]="loading()" (refresh)="load()" />
  @if (!scope()) { <p role="status">Select an outlet with billing access.</p> }
  @else {
    <label>Business date (IST)<input class="desk-input" type="date" [value]="date()" (change)="date.set($any($event.target).value)" /></label>
    <label>Cash counted (₹)<input class="desk-input" [value]="counted()" (input)="counted.set($any($event.target).value)" /></label>
    <div class="book-actions"><button type="button" class="book-primary" (click)="load()">Calculate variance</button></div>
    @if (loading()) { <p role="status">Loading the outlet close…</p> }
    @if (error()) {
      <div role="alert" class="desk-alert is-error">
        <p>{{ error() }}</p>
        <button type="button" class="ui-button" (click)="load()" [disabled]="loading()">Retry</button>
        @if (supportRef()) { <p class="book-note">Support reference {{ supportRef() }}</p> }
      </div>
    }
    @if (report(); as close) {
      <section aria-label="Shift close totals">
        @if (close.creditMinor) { <p>New credit <strong>{{ close.creditMinor / 100 | currency:'INR' }}</strong></p> }
        @if (close.tipMinor) { <p>Cash tips <strong>{{ close.tipMinor / 100 | currency:'INR' }}</strong></p> }
        @if (close.refundMinor) { <p>Refunds paid <strong>{{ close.refundMinor / 100 | currency:'INR' }}</strong></p> }
        <p>Net received before tips <strong>{{ close.tenderTotalMinor / 100 | currency:'INR' }}</strong></p>
        @for (t of close.tenders; track t.method) { <p>{{ methodLabel(t.method) }} · {{ t.count }} · {{ t.amountMinor / 100 | currency:'INR' }}@if (t.tipMinor) { · Tips {{ t.tipMinor / 100 | currency:'INR' }} · Charged in all {{ (t.amountMinor + t.tipMinor) / 100 | currency:'INR' }} }</p> }
        <p>Cash expected <strong>{{ close.cashExpectedMinor / 100 | currency:'INR' }}</strong></p>
        @if (close.cashVarianceMinor !== null) { <p role="status">Cash variance {{ close.cashVarianceMinor / 100 | currency:'INR' }}</p> }
        <p>Open checks <strong>{{ close.openChecks }}</strong></p>
        @if (!close.correctionsReady) { <p role="status">Correction totals are unavailable until the correction records are installed.</p> }
        @for (row of close.exceptions; track $index) { <p>{{ row.kind === 'complimentary' ? 'Free bill, worth' : row.kind === 'sales_return' ? 'Sales return' : row.kind }} · {{ row.amountMinor / 100 | currency:'INR' }} · {{ row.reason }}</p> }
        <h2>Settled items</h2>
        @for (item of close.items; track item.name) { <p>{{ item.quantity }} × {{ item.name }} · {{ item.totalMinor / 100 | currency:'INR' }}</p> }
        @if (!close.items.length) { <p role="status">No settled items for this date.</p> }
        <p class="book-note">Recipe stock moves when a paid order is completed. This close reads the committed ledger only.</p>
      </section>
    }
  }
</section>`
})
export class ShiftCloseComponent {
  readonly methodLabel = paymentCodeLabel;
  private readonly http = inject(HttpClient);
  private readonly tenants = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  readonly date = signal(new Date(Date.now() + 19800000).toISOString().slice(0, 10));
  readonly counted = signal('');
  readonly report = signal<Report | null>(null);
  readonly error = signal('');
  readonly supportRef = signal<string | null>(null);
  readonly loading = signal(false);
  readonly scope = computed(() => {
    const tenantId = this.tenants.activeTenantId();
    const outlet = this.outlets.selected();
    return tenantId && outlet?.isActive && outlet.tenantId === tenantId ? { tenantId, outletId: outlet.id } : null;
  });
  readonly outletName = computed(() => this.outlets.selected()?.name || 'Select an outlet');

  private requestId = 0;
  private readonly reportKey = computed(() => {
    const scope = this.scope();
    return scope && this.date() ? [scope.tenantId, scope.outletId, this.date()].join('/') : null;
  });

  constructor() {
    effect(() => {
      const key = this.reportKey();
      this.requestId++;
      this.counted.set('');
      this.report.set(null);
      this.error.set('');
      this.supportRef.set(null);
      this.loading.set(false);
      if (key) untracked(() => void this.load());
    });
  }

  async load() {
    const scope = this.scope();
    const key = this.reportKey();
    if (!scope || !key) return;
    const counted = this.counted().trim();
    const cash = counted ? countedMinor(counted) : null;
    if (counted && cash === null) { this.error.set('Enter counted cash in rupees, with up to two decimal places.'); this.supportRef.set(null); return; }
    const id = ++this.requestId;
    const current = () => id === this.requestId && key === this.reportKey();
    this.loading.set(true);
    this.error.set('');
    this.supportRef.set(null);
    try {
      const params: Record<string, string> = { date: this.date() };
      if (cash !== null) params['cashCountedMinor'] = String(cash);
      const body = await firstValueFrom(this.http.get<{ report: Report }>(`${environment.apiBaseUrl}/tenants/current/reports/shift-close`, {
        params, headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId },
        context: new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT, true)
      }).pipe(timeout(15000)));
      if (current()) this.report.set(body.report);
    } catch (e) {
      if (!current()) return;
      this.report.set(null);
      const failure = shiftCloseFailure(e);
      this.error.set(failure.message);
      this.supportRef.set(failure.supportRef);
    } finally { if (current()) this.loading.set(false); }
  }
}
