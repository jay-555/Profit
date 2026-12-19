import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';

interface Tender { method: string; amountMinor: number; count: number; }
interface ExceptionRow { kind: string; amountMinor: number; reason: string; }
interface ItemRow { name: string; quantity: number; totalMinor: number; }
interface Report {
  tenderTotalMinor: number; tenders: Tender[]; cashExpectedMinor: number;
  cashCountedMinor: number | null; cashVarianceMinor: number | null; openChecks: number;
  exceptions: ExceptionRow[]; items: ItemRow[]; correctionsReady: boolean;
}
export function countedMinor(value: string): number | null {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, part = ''] = value.split('.');
  return Number(whole) * 100 + Number(part.padEnd(2, '0'));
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
    <label>Business date (IST)<input class="desk-input" type="date" [value]="date()" (change)="date.set($any($event.target).value); load()" /></label>
    <label>Cash counted (₹)<input class="desk-input" [value]="counted()" (input)="counted.set($any($event.target).value)" /></label>
    <button type="button" (click)="load()">Calculate variance</button>
    @if (loading()) { <p role="status">Loading the outlet close…</p> }
    @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
    @if (report(); as close) {
      <section aria-label="Shift close totals">
        <p>Tender total <strong>{{ close.tenderTotalMinor / 100 | currency:'INR' }}</strong></p>
        @for (t of close.tenders; track t.method) { <p>{{ t.method }} · {{ t.count }} · {{ t.amountMinor / 100 | currency:'INR' }}</p> }
        <p>Cash expected <strong>{{ close.cashExpectedMinor / 100 | currency:'INR' }}</strong></p>
        @if (close.cashVarianceMinor !== null) { <p role="status">Cash variance {{ close.cashVarianceMinor / 100 | currency:'INR' }}</p> }
        <p>Open checks <strong>{{ close.openChecks }}</strong></p>
        @if (!close.correctionsReady) { <p role="status">Correction totals are unavailable until the correction records are installed.</p> }
        @for (row of close.exceptions; track $index) { <p>{{ row.kind }} · {{ row.amountMinor / 100 | currency:'INR' }} · {{ row.reason }}</p> }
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
  private readonly http = inject(HttpClient);
  private readonly tenants = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  readonly date = signal(new Date(Date.now() + 19800000).toISOString().slice(0, 10));
  readonly counted = signal('');
  readonly report = signal<Report | null>(null);
  readonly error = signal('');
  readonly loading = signal(false);
  readonly scope = computed(() => {
    const tenantId = this.tenants.activeTenantId();
    const outlet = this.outlets.selected();
    return tenantId && outlet?.isActive && outlet.tenantId === tenantId ? { tenantId, outletId: outlet.id } : null;
  });
  readonly outletName = computed(() => this.outlets.selected()?.name || 'Select an outlet');

  constructor() { void this.load(); }

  async load() {
    const scope = this.scope();
    if (!scope) return;
    const counted = this.counted().trim();
    const cash = counted ? countedMinor(counted) : null;
    if (counted && cash === null) { this.error.set('Enter counted cash in rupees, with up to two decimal places.'); return; }
    this.loading.set(true);
    this.error.set('');
    try {
      const params: Record<string, string> = { date: this.date() };
      if (cash !== null) params['cashCountedMinor'] = String(cash);
      const body = await firstValueFrom(this.http.get<{ report: Report }>(`${environment.apiBaseUrl}/tenants/current/reports/shift-close`, {
        params, headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId }
      }).pipe(timeout(15000)));
      this.report.set(body.report);
    } catch (e) {
      this.report.set(null);
      this.error.set(e instanceof HttpErrorResponse && e.status === 0
        ? 'Shift close is offline. Refresh when the connection returns.'
        : e instanceof HttpErrorResponse && [401, 403].includes(e.status)
          ? 'Shift close access denied.'
          : extractApiErrorInfo(e).message || 'Shift close is unavailable. Refresh to retry.');
    } finally { this.loading.set(false); }
  }
}
