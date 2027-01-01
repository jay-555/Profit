import { freeReason } from '../ticket/free-bill.component';
import { paymentCodeLabel } from '../orders/payment-labels';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { HttpClient, HttpContext, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo, SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';
import { PermissionService } from '../../core/auth/permission.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';

export type ReportTab = 'items' | 'categories' | 'gst' | 'payments' | 'adjustments' | 'waiters' | 'channels';

export interface SalesItemRow { name: string; variantName: string | null; quantity: number; taxableMinor: number; taxMinor: number; amountMinor: number; }
export interface SalesCategoryRow { name: string; quantity: number; amountMinor: number; }
export interface GstRateRow { rateBps: number; taxableMinor: number; cgstMinor: number; sgstMinor: number; igstMinor: number; taxMinor: number; }
export interface PaymentMethodRow { method: string; count: number; amountMinor: number; }
export interface CorrectionKindRow { kind: string; count: number; amountMinor: number; }
export interface WaiterSalesRow { name: string; count: number; amountMinor: number; }
export interface ChannelSalesRow { name: string; count: number; amountMinor: number; }
export interface FreeBillRow { reason: string; count: number; worthMinor: number; }
/** Credit notes made in the period. The sales figures stay as billed. */
export interface SalesReturnSummary { count: number; taxableMinor: number; taxMinor: number; roundingMinor: number; totalMinor: number; gst: GstRateRow[]; }
export interface TagDiscountRow { name: string; count: number; amountMinor: number; }
export interface SalesReport {
  from: string; to: string; outletId: string;
  settledBillCount: number; settledBillTotalMinor: number; settledLineTotalMinor: number; settledRoundingMinor: number;
  issuedBillCount: number; issuedTaxableMinor: number; issuedTaxMinor: number; issuedRoundingMinor: number; issuedTotalMinor: number;
  discountMinor: number; discountedBillCount: number;
  items: SalesItemRow[]; categories: SalesCategoryRow[]; gst: GstRateRow[];
  gstCgstMinor: number; gstSgstMinor: number; gstIgstMinor: number;
  payments: PaymentMethodRow[]; paymentTotalMinor: number;
  dueCollectedMinor: number; dueCollectedCount: number;
  corrections: CorrectionKindRow[]; correctionsReady: boolean; duesReady: boolean;
  waiters: WaiterSalesRow[];
  channels: ChannelSalesRow[];
  /** The part of the discounts that customers got from a tag. Missing on an older server. */
  tagDiscounts?: TagDiscountRow[];
  /** Bills given free, by reason. Not part of the discounts. Missing on an older server. */
  freeBills?: FreeBillRow[];
  /** Missing on an older server, null until the database update is in. */
  returns?: SalesReturnSummary | null;
  pointsDiscountCount?: number;
  pointsDiscountMinor?: number;
}

const money = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const day = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z'));

export function istToday(now = Date.now()): string {
  return new Date(now + 19800000).toISOString().slice(0, 10);
}

export function validRange(from: string, to: string): string | null {
  if (!day(from) || !day(to)) return 'Enter a start date and an end date.';
  if (to < from) return 'The end date cannot be before the start date.';
  const days = (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000 + 1;
  if (days > 366) return 'Choose a date range of 366 days or fewer.';
  return null;
}

export function methodLabel(method: string): string {
  return paymentCodeLabel(method);
}

export function itemLabel(row: SalesItemRow): string {
  return row.variantName ? `${row.name} (${row.variantName})` : row.name;
}

export function rateLabel(rateBps: number): string {
  return rateBps === 0 ? 'Exempt / 0%' : `${(rateBps / 100).toFixed(rateBps % 100 === 0 ? 0 : 2)}%`;
}

export function csvCell(value: string | number): string {
  return `"${String(value).replaceAll('"', '""')}"`;
}

export function rupees(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  return `${sign}${(abs / 100).toFixed(2)}`;
}

export function reportCsv(tab: ReportTab, report: SalesReport): string {
  if (tab === 'items') {
    return ['Item,Variant,Quantity,Taxable,Tax,Amount', ...report.items.map(r =>
      [r.name, r.variantName ?? '', r.quantity, rupees(r.taxableMinor), rupees(r.taxMinor), rupees(r.amountMinor)].map(csvCell).join(','))].join('\n');
  }
  if (tab === 'categories') {
    return ['Category,Quantity,Amount', ...report.categories.map(r =>
      [r.name, r.quantity, rupees(r.amountMinor)].map(csvCell).join(','))].join('\n');
  }
  if (tab === 'gst') {
    // Credit notes lower the tax to pay, so they are listed as minus amounts under the bills.
    const line = (label: string, r: GstRateRow, sign: 1 | -1) => [label, ...[r.taxableMinor, r.cgstMinor, r.sgstMinor, r.igstMinor, r.taxMinor].map(v => rupees(v ? sign * v : 0))].map(csvCell).join(',');
    return ['Rate,Taxable,CGST,SGST,IGST,Tax', ...report.gst.map(r => line(rateLabel(r.rateBps), r, 1)),
      ...(report.returns?.gst ?? []).map(r => line('Credit notes ' + rateLabel(r.rateBps), r, -1))].join('\n');
  }
  if (tab === 'payments') {
    const rows = report.payments.map(r => [methodLabel(r.method), r.count, rupees(r.amountMinor)].map(csvCell).join(','));
    if (report.duesReady) rows.push(['Due Amount collected', report.dueCollectedCount, rupees(report.dueCollectedMinor)].map(csvCell).join(','));
    return ['Method,Count,Amount', ...rows].join('\n');
  }
  if (tab === 'waiters') {
    return ['Waiter,Bills,Amount', ...report.waiters.map(r =>
      [r.name, r.count, rupees(r.amountMinor)].map(csvCell).join(','))].join('\n');
  }
  if (tab === 'channels') {
    return ['Channel,Bills,Amount', ...report.channels.map(r =>
      [r.name, r.count, rupees(r.amountMinor)].map(csvCell).join(','))].join('\n');
  }
  const rows = [
    ['Discount', report.discountedBillCount, rupees(report.discountMinor)].map(csvCell).join(','),
    ...(report.tagDiscounts ?? []).map(r => ['Of which ' + r.name + ' customers', r.count, rupees(r.amountMinor)].map(csvCell).join(',')),
    ...(report.pointsDiscountMinor ? [['Of which loyalty points', report.pointsDiscountCount ?? 0, rupees(report.pointsDiscountMinor)].map(csvCell).join(',')] : []),
    ...(report.freeBills ?? []).map(r => ['Free bill: ' + freeReason(r.reason), r.count, rupees(r.worthMinor)].map(csvCell).join(',')),
    ...(report.returns?.count ? [['Sales return', report.returns.count, rupees(report.returns.totalMinor)].map(csvCell).join(',')] : []),
    ...report.corrections.map(r => [r.kind, r.count, rupees(r.amountMinor)].map(csvCell).join(','))
  ];
  return ['Kind,Count,Amount', ...rows].join('\n');
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function salesReportFailure(error: unknown): { message: string; supportRef: string | null } {
  if (error instanceof HttpErrorResponse) {
    const info = extractApiErrorInfo(error);
    if (error.status === 0) return { message: 'Reports are offline. Check the connection, then tap Retry.', supportRef: null };
    if (error.status === 401 || error.status === 403) return { message: "You don't have access to this outlet's reports.", supportRef: info.traceId };
    if (error.status === 400) return { message: info.message || 'Check the date range and try again.', supportRef: info.traceId };
    if (error.status === 503) {
      if (info.code === 'schema_unavailable' || /database update|schema unavailable/i.test(info.message)) {
        return { message: 'Reports need a database update.', supportRef: info.traceId };
      }
      return { message: 'Reports cannot reach the database right now. Tap Retry in a moment.', supportRef: info.traceId };
    }
    return { message: 'Reports could not be loaded. Tap Retry.', supportRef: info.traceId };
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return { message: 'Reports took too long to load. Tap Retry.', supportRef: null };
  }
  return { message: 'Reports could not be loaded. Tap Retry.', supportRef: null };
}

export function validSalesReport(report: SalesReport | null | undefined): report is SalesReport {
  return !!report && Array.isArray(report.items) && Array.isArray(report.categories) && Array.isArray(report.gst)
    && Array.isArray(report.payments) && Array.isArray(report.corrections)
    && money(report.settledBillTotalMinor) && money(report.settledLineTotalMinor) && money(report.issuedTaxMinor)
    && report.settledLineTotalMinor + report.settledRoundingMinor === report.settledBillTotalMinor
    && report.items.reduce((sum, row) => sum + row.amountMinor, 0) === report.settledLineTotalMinor
    && report.categories.reduce((sum, row) => sum + row.amountMinor, 0) === report.settledLineTotalMinor
    && report.gst.reduce((sum, row) => sum + row.taxMinor, 0) === report.issuedTaxMinor
    && report.payments.reduce((sum, row) => sum + row.amountMinor, 0) === report.paymentTotalMinor
    && report.paymentTotalMinor === report.settledBillTotalMinor
    && Array.isArray(report.waiters)
    && report.waiters.reduce((sum, row) => sum + row.amountMinor, 0) === report.settledBillTotalMinor
    && Array.isArray(report.channels)
    && report.channels.reduce((sum, row) => sum + row.amountMinor, 0) === report.settledBillTotalMinor;
}

@Component({
  selector: 'app-sales-reports',
  standalone: true,
  imports: [CurrencyPipe, OperationsHeaderComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './sales-reports.component.css',
  template: `
<section class="ops-page reports-page">
  <app-operations-header heading="Reports" [outlet]="outletName()" detail="Item, category, GST, payment, waiter, channel and correction totals for a date range." action="Refresh reports" [disabled]="loading()" (refresh)="load()" />
  @if (!allowed()) { <p class="desk-alert is-error" role="alert">Reports need reporting and billing access.</p> }
  @else if (!scope()) { <p role="status">Select an outlet with reporting access.</p> }
  @else {
    <form class="report-filters" (submit)="$event.preventDefault(); load()">
      <label>From (IST)<input class="desk-input" type="date" [value]="from()" (change)="from.set($any($event.target).value)" /></label>
      <label>To (IST)<input class="desk-input" type="date" [value]="to()" (change)="to.set($any($event.target).value)" /></label>
      <label>Outlet<input class="desk-input" [value]="outletName()" readonly /></label>
      <button type="submit" [disabled]="loading()">Show reports</button>
    </form>
    @if (filterError()) { <p class="desk-alert is-error" role="alert">{{ filterError() }}</p> }
    @if (loading()) { <p role="status">Loading reports…</p> }
    @if (error()) {
      <div role="alert" class="desk-alert is-error">
        <p>{{ error() }}</p>
        <button type="button" (click)="load()" [disabled]="loading()">Retry</button>
        @if (supportRef()) { <p class="book-note">Support reference {{ supportRef() }}</p> }
      </div>
    }
    @if (report(); as data) {
      <section class="report-summary" aria-label="Report totals">
        <div><span>Settled bills</span><strong>{{ data.settledBillCount }}</strong></div>
        <div><span>Settled sales</span><strong>{{ data.settledBillTotalMinor / 100 | currency:'INR' }}</strong></div>
        <div><span>Issued tax</span><strong>{{ data.issuedTaxMinor / 100 | currency:'INR' }}</strong></div>
        <div><span>Round-off</span><strong>{{ data.settledRoundingMinor / 100 | currency:'INR' }}</strong></div>
      </section>
      <p class="book-note">Item, category, discount and payment totals use settled bills. GST uses every issued bill, including unpaid and part-paid bills. Round-off sits on the bill, so item amounts plus round-off equal settled sales. Corrections stay on their own summary and do not rewrite bill totals.</p>
      <div class="report-tabs" role="tablist" aria-label="Sales reports">
        @for (entry of tabs; track entry.id) {
          <button type="button" role="tab" [attr.aria-selected]="tab() === entry.id" [class.is-active]="tab() === entry.id" (click)="tab.set(entry.id)">{{ entry.label }}</button>
        }
      </div>
      <div class="report-toolbar">
        <h2>{{ currentTabLabel() }}</h2>
        <button type="button" (click)="exportCsv()">Export CSV</button>
      </div>
      @if (tab() === 'items') {
        <table>
          <thead><tr><th>Item</th><th>Qty</th><th>Taxable</th><th>Tax</th><th>Amount</th></tr></thead>
          <tbody>
            @for (row of data.items; track itemLabel(row)) {
              <tr><td>{{ itemLabel(row) }}</td><td>{{ row.quantity }}</td><td>{{ row.taxableMinor / 100 | currency:'INR' }}</td><td>{{ row.taxMinor / 100 | currency:'INR' }}</td><td>{{ row.amountMinor / 100 | currency:'INR' }}</td></tr>
            }
          </tbody>
        </table>
        @if (!data.items.length) { <p role="status">No settled items in this date range.</p> }
        <p>Item total {{ data.settledLineTotalMinor / 100 | currency:'INR' }} · Round-off {{ data.settledRoundingMinor / 100 | currency:'INR' }} · Settled sales {{ data.settledBillTotalMinor / 100 | currency:'INR' }}</p>
      }
      @if (tab() === 'categories') {
        <table>
          <thead><tr><th>Category</th><th>Qty</th><th>Amount</th></tr></thead>
          <tbody>
            @for (row of data.categories; track row.name) {
              <tr><td>{{ row.name }}</td><td>{{ row.quantity }}</td><td>{{ row.amountMinor / 100 | currency:'INR' }}</td></tr>
            }
          </tbody>
        </table>
        @if (!data.categories.length) { <p role="status">No settled category sales in this date range.</p> }
        <p>Category total {{ data.settledLineTotalMinor / 100 | currency:'INR' }}</p>
      }
      @if (tab() === 'gst') {
        <table>
          <thead><tr><th>Rate</th><th>Taxable</th><th>CGST</th><th>SGST</th><th>IGST</th><th>Tax</th></tr></thead>
          <tbody>
            @for (row of data.gst; track row.rateBps) {
              <tr><td>{{ rateLabel(row.rateBps) }}</td><td>{{ row.taxableMinor / 100 | currency:'INR' }}</td><td>{{ row.cgstMinor / 100 | currency:'INR' }}</td><td>{{ row.sgstMinor / 100 | currency:'INR' }}</td><td>{{ row.igstMinor / 100 | currency:'INR' }}</td><td>{{ row.taxMinor / 100 | currency:'INR' }}</td></tr>
            }
            @for (row of data.returns?.gst ?? []; track row.rateBps) {
              <tr data-credit-gst><td>Credit notes {{ rateLabel(row.rateBps) }}</td><td>{{ -row.taxableMinor / 100 | currency:'INR' }}</td><td>{{ -row.cgstMinor / 100 | currency:'INR' }}</td><td>{{ -row.sgstMinor / 100 | currency:'INR' }}</td><td>{{ -row.igstMinor / 100 | currency:'INR' }}</td><td>{{ -row.taxMinor / 100 | currency:'INR' }}</td></tr>
            }
          </tbody>
        </table>
        @if (!data.gst.length) { <p role="status">No issued bills in this date range.</p> }
        <p>CGST {{ data.gstCgstMinor / 100 | currency:'INR' }} · SGST {{ data.gstSgstMinor / 100 | currency:'INR' }} · IGST {{ data.gstIgstMinor / 100 | currency:'INR' }} · Tax {{ data.issuedTaxMinor / 100 | currency:'INR' }}</p>
        <p>Issued taxable {{ data.issuedTaxableMinor / 100 | currency:'INR' }} · Round-off {{ data.issuedRoundingMinor / 100 | currency:'INR' }} · Issued total {{ data.issuedTotalMinor / 100 | currency:'INR' }}</p>
        @if (data.returns?.count) { <p>Tax after {{ data.returns!.count }} credit note{{ data.returns!.count === 1 ? '' : 's' }} {{ (data.issuedTaxMinor - data.returns!.taxMinor) / 100 | currency:'INR' }}</p> }
      }
      @if (tab() === 'payments') {
        <table>
          <thead><tr><th>Method</th><th>Count</th><th>Amount</th></tr></thead>
          <tbody>
            @for (row of data.payments; track row.method) {
              <tr><td>{{ methodLabel(row.method) }}</td><td>{{ row.count }}</td><td>{{ row.amountMinor / 100 | currency:'INR' }}</td></tr>
            }
            @if (data.duesReady) {
              <tr><td>Due Amount collected</td><td>{{ data.dueCollectedCount }}</td><td>{{ data.dueCollectedMinor / 100 | currency:'INR' }}</td></tr>
            }
          </tbody>
        </table>
        @if (!data.payments.length) { <p role="status">No settled payments in this date range.</p> }
        @if (!data.duesReady) { <p role="status">Due Amount collections are unavailable until the dues records are installed.</p> }
        <p>Payment total {{ data.paymentTotalMinor / 100 | currency:'INR' }}. Due Amount is customer credit on a settled bill. To collect is the remaining balance on an unpaid bill and is not in this total.</p>
      }
      @if (tab() === 'adjustments') {
        <table>
          <thead><tr><th>Kind</th><th>Count</th><th>Amount</th></tr></thead>
          <tbody>
            <tr><td>Discount</td><td>{{ data.discountedBillCount }}</td><td>{{ data.discountMinor / 100 | currency:'INR' }}</td></tr>
            @for (row of data.tagDiscounts ?? []; track row.name) {
              <tr><td>Of which {{ row.name }} customers</td><td>{{ row.count }}</td><td>{{ row.amountMinor / 100 | currency:'INR' }}</td></tr>
            }
            @if (data.pointsDiscountMinor) {
              <tr><td>Of which loyalty points</td><td>{{ data.pointsDiscountCount }}</td><td>{{ data.pointsDiscountMinor / 100 | currency:'INR' }}</td></tr>
            }
            @for (row of data.freeBills ?? []; track row.reason) {
              <tr><td>Free bill: {{ freeReason(row.reason) }}</td><td>{{ row.count }}</td><td>{{ row.worthMinor / 100 | currency:'INR' }}</td></tr>
            }
            @if (data.returns?.count) {
              <tr><td>Sales return</td><td>{{ data.returns!.count }}</td><td>{{ data.returns!.totalMinor / 100 | currency:'INR' }}</td></tr>
            }
            @for (row of data.corrections; track row.kind) {
              <tr><td>{{ row.kind }}</td><td>{{ row.count }}</td><td>{{ row.amountMinor / 100 | currency:'INR' }}</td></tr>
            }
          </tbody>
        </table>
        @if (data.freeBills?.length) { <p>A free bill shows what the food was worth before tax. No money or tax was taken, and it is not counted in Discount.</p> }
        @if (data.returns?.count) { <p>Sales returns are credit notes made on these dates. They are not taken off the sales figures, which stay as billed.</p> }
        @if (!data.correctionsReady) { <p role="status">Void, comp and refund totals are unavailable until the correction records are installed.</p> }
        @if (data.correctionsReady && !data.corrections.length) { <p role="status">No approved voids, comps or refunds in this date range.</p> }
      }
      @if (tab() === 'waiters') {
        <table>
          <thead><tr><th>Waiter</th><th>Bills</th><th>Amount</th></tr></thead>
          <tbody>
            @for (row of data.waiters; track row.name) {
              <tr><td>{{ row.name }}</td><td>{{ row.count }}</td><td>{{ row.amountMinor / 100 | currency:'INR' }}</td></tr>
            }
          </tbody>
        </table>
        @if (!data.waiters.length) { <p role="status">No settled waiter sales in this date range.</p> }
        <p>Waiter total {{ data.settledBillTotalMinor / 100 | currency:'INR' }}</p>
      }
      @if (tab() === 'channels') {
        <table>
          <thead><tr><th>Channel</th><th>Bills</th><th>Amount</th></tr></thead>
          <tbody>
            @for (row of data.channels; track row.name) {
              <tr><td>{{ row.name }}</td><td>{{ row.count }}</td><td>{{ row.amountMinor / 100 | currency:'INR' }}</td></tr>
            }
          </tbody>
        </table>
        @if (!data.channels.length) { <p role="status">No settled channel sales in this date range.</p> }
        <p>Channel total {{ data.settledBillTotalMinor / 100 | currency:'INR' }}</p>
      }
    }
  }
</section>`
})
export class SalesReportsComponent {
  private readonly http = inject(HttpClient);
  private readonly tenants = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly permissions = inject(PermissionService);
  readonly tabs: { id: ReportTab; label: string }[] = [
    { id: 'items', label: 'Item-wise' },
    { id: 'categories', label: 'Category-wise' },
    { id: 'gst', label: 'GST summary' },
    { id: 'payments', label: 'Payments' },
    { id: 'adjustments', label: 'Discounts, voids and refunds' },
    { id: 'waiters', label: 'Sales by waiter' },
    { id: 'channels', label: 'Channel sales' }
  ];
  readonly from = signal(istToday());
  readonly to = signal(istToday());
  readonly tab = signal<ReportTab>('items');
  readonly report = signal<SalesReport | null>(null);
  readonly error = signal('');
  readonly filterError = signal('');
  readonly supportRef = signal<string | null>(null);
  readonly loading = signal(false);
  readonly allowed = computed(() => this.permissions.hasAllPermissions(['tenant:read', 'reports:read', 'billing:read']));
  readonly scope = computed(() => {
    const tenantId = this.tenants.activeTenantId();
    const outlet = this.outlets.selected();
    return this.allowed() && tenantId && outlet?.isActive && outlet.tenantId === tenantId ? { tenantId, outletId: outlet.id } : null;
  });
  readonly outletName = computed(() => this.outlets.selected()?.name || 'Select an outlet');
  readonly currentTabLabel = computed(() => this.tabs.find(entry => entry.id === this.tab())?.label ?? 'Reports');
  readonly itemLabel = itemLabel;
  readonly methodLabel = methodLabel;
  readonly freeReason = freeReason;
  readonly rateLabel = rateLabel;

  constructor() { void this.load(); }

  async load() {
    const scope = this.scope();
    if (!scope) return;
    const rangeError = validRange(this.from(), this.to());
    this.filterError.set(rangeError ?? '');
    if (rangeError) return;
    this.loading.set(true);
    this.error.set('');
    this.supportRef.set(null);
    try {
      const body = await firstValueFrom(this.http.get<{ report: SalesReport }>(`${environment.apiBaseUrl}/tenants/current/reports/sales`, {
        params: { from: this.from(), to: this.to() },
        headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId },
        context: new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT, true)
      }).pipe(timeout(15000)));
      if (!validSalesReport(body.report)) {
        this.report.set(null);
        this.error.set('Reports came back incomplete. Tap Retry.');
        return;
      }
      this.report.set(body.report);
    } catch (e) {
      this.report.set(null);
      const failure = salesReportFailure(e);
      this.error.set(failure.message);
      this.supportRef.set(failure.supportRef);
    } finally { this.loading.set(false); }
  }

  exportCsv() {
    const data = this.report();
    if (!data) return;
    downloadCsv(`reports-${this.tab()}-${this.from()}-to-${this.to()}.csv`, reportCsv(this.tab(), data));
  }
}
