import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { ModalComponent } from '../../shared/ui/modal.component';
import { SalesReturnComponent } from './sales-return.component';

interface PaidBill { id: string; billNumber: string; totalMinor: number; issuedAt: string; customerName?: string | null; complimentary?: boolean; replaced?: boolean; }

/** What staff typed: a mobile number, or a bill number (whole, or its last digits). Null shows the latest paid bills. */
export function billSearch(text: string): { name: 'phone' | 'number'; value: string } | null {
  const typed = text.trim();
  if (!typed) return null;
  const phone = typed.replace(/\D/g, '').length >= 10 && /^[+\d][\d\s-]*$/.test(typed) ? normalizeDiningCustomer(typed, '')?.phone : null;
  return phone ? { name: 'phone', value: phone } : { name: 'number', value: typed.toUpperCase() };
}

/** Sales return from the order screen: find the paid bill, then choose what came back. */
@Component({
  selector: 'app-return-finder',
  standalone: true,
  imports: [ModalComponent, SalesReturnComponent, CurrencyPipe, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<app-modal [open]="true" [heading]="bill() ? 'Sales return · Bill ' + bill()!.billNumber : 'Sales return'" (closed)="closed.emit()">
  @if (bill(); as b) {
    <button type="button" class="rf-back" (click)="bill.set(null)">‹ Another bill</button>
    <app-sales-return [scope]="scope()" [billId]="b.id" (finished)="closed.emit()" />
  } @else {
    <form class="rf-find" (submit)="$event.preventDefault(); find()">
      <label>Bill number or customer's mobile number
        <input data-return-search autocomplete="off" maxlength="40" placeholder="121" [value]="text()" (input)="text.set($any($event.target).value)" /></label>
      <button type="submit">Find</button>
    </form>
    <p class="rf-lead">{{ searched() ? 'Paid bills found' : 'Latest paid bills' }}</p>
    @if (loading()) { <p role="status">Loading bills…</p> }
    @else if (error()) { <p role="alert">{{ error() }}</p> }
    @else {
      <ul class="rf-list">
        @for (b of bills(); track b.id) {
          <li><button type="button" [attr.data-return-bill]="b.billNumber" (click)="bill.set(b)">
            <span><strong>{{ b.billNumber }}</strong><small>{{ b.issuedAt | date:'dd MMM, h:mm a':'+0530' }}{{ b.customerName ? ' · ' + b.customerName : '' }}</small></span>
            <strong>{{ b.totalMinor / 100 | currency:'INR' }}</strong></button></li>
        } @empty { <li class="rf-none">No paid bill matches.</li> }
      </ul>
    }
  }
</app-modal>`,
  styles: [`
    .rf-find { display: flex; gap: 8px; align-items: flex-end; } .rf-find label { flex: 1; display: grid; gap: 4px; font-size: .9rem; }
    .rf-find input { box-sizing: border-box; width: 100%; min-height: 44px; padding: 0 12px; border: 1px solid var(--border-strong, #8A90A6); border-radius: 10px; font: inherit; }
    .rf-find button { min-height: 44px; padding: 0 18px; border: 0; border-radius: 10px; background: var(--accent-primary, #3B3FB0); color: #fff; font: inherit; font-weight: 650; cursor: pointer; }
    .rf-lead { margin: 16px 0 4px; font-weight: 650; }
    .rf-list { list-style: none; margin: 0; padding: 0; } .rf-list li { border-top: 1px solid var(--border-hairline, #D9DCE8); }
    .rf-list button { display: flex; width: 100%; justify-content: space-between; align-items: center; gap: 12px; min-height: 56px; padding: 4px 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    small { display: block; color: var(--ink-secondary, #565B73); } .rf-none { padding: 14px 0; }
    .rf-back { min-height: 44px; padding: 0; border: 0; background: none; color: var(--accent-ink, #2C2E80); font: inherit; cursor: pointer; }
  `],
})
export class ReturnFinderComponent {
  readonly scope = input.required<{ tenantId: string; outletId: string }>();
  readonly closed = output<void>();
  private readonly http = inject(HttpClient);
  readonly text = signal('');
  readonly searched = signal(false);
  readonly bills = signal<PaidBill[]>([]);
  readonly bill = signal<PaidBill | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  private run = 0;

  constructor() { effect(() => { this.scope(); untracked(() => { this.bill.set(null); this.text.set(''); void this.find(); }); }); }

  async find() {
    const run = ++this.run, search = billSearch(this.text());
    this.loading.set(true); this.error.set('');
    let params = new HttpParams().set('offset', 0).set('limit', 20).set('status', 'paid');
    if (search) params = params.set(search.name, search.value);
    try {
      const page = await firstValueFrom(this.http.get<{ bills: PaidBill[] }>(environment.apiBaseUrl + '/tenants/current/billing/history',
        { params, headers: { 'X-Tenant-Id': this.scope().tenantId, 'X-Outlet-Id': this.scope().outletId } }).pipe(timeout(15000)));
      if (run !== this.run) return;
      this.bills.set(page.bills.filter(b => !b.complimentary && !b.replaced)); this.searched.set(!!search);
    } catch { if (run === this.run) this.error.set('Bills could not be loaded. Check the connection and try again.'); }
    finally { if (run === this.run) this.loading.set(false); }
  }
}
