import { paymentLabels } from './payment-labels';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { CurrencyPipe } from '@angular/common';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { OrderScope } from '../../core/models/order.models';
import { PermissionService } from '../../core/auth/permission.service';

interface Line { orderItemId: string; itemName: string; totalMinor: number; }
interface Payment { id: string; method: number; amountMinor: number; }
interface Correction {
  id: string; kind: string; status: string; reason: string; amountMinor: number;
  requestedBy: string; approvedBy: string | null;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function correctionEffect(kind: string): string {
  const name = kind === 'refund' ? 'refund linked to the original payment' : kind === 'comp' ? 'comp' : 'void';
  return `Kitchen ticket stays sent. Issued tax stays unchanged. Inventory is not restocked. This ${name} is an audit record and does not change the paid balance until a different manager approves it.`;
}

@Component({
  selector: 'app-bill-correction',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
<section class="order-line" aria-label="Financial correction" [attr.aria-busy]="busy()">
  <h4>Void, comp or refund</h4>
  <p class="book-note">Corrections are added to the audit. They do not rewrite the issued bill or the kitchen ticket.</p>
  @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
  @for (row of rows(); track row.id) {
    <article>
      <strong>{{ row.kind }} · {{ row.status }} · {{ row.amountMinor / 100 | currency:'INR' }}</strong>
      <p>{{ row.reason }}</p>
      @if (row.status === 'pending') {
        @if (canApprove() && row.requestedBy !== scope().userId) {
          <button type="button" [disabled]="busy()" (click)="approve(row.id)">Approve correction</button>
        } @else {
          <p role="status">Manager approval required. The person who requested this cannot approve it.</p>
        }
      }
      @if (row.kind === 'refund' && row.status === 'approved' && executionEnabled() && canExecute() && row.requestedBy !== scope().userId) {
        @if (results()[row.id]; as state) {
          <p role="status">Refund · {{ state }}</p>
        } @else {
          <details>
            <summary>Complete refund</summary>
            <p>For Razorpay or Cashfree, leave the reference empty to refund the original payment. For manual payments, enter the completed payout reference.</p>
            <input class="desk-input" aria-label="Manual payout reference" #reference maxlength="64">
            <button type="button" [disabled]="busy()" (click)="execute(row,reference.value)">Confirm refund</button>
          </details>
        }
      }
    </article>
  }
  @if (canRequest()) {
    <label>Kind
      <select class="desk-input" [value]="kind()" (change)="kind.set($any($event.target).value)">
        <option value="void">Void</option>
        <option value="comp">Comp</option>
        <option value="refund">Refund</option>
      </select>
    </label>
    @if (kind() === 'refund') {
      <label>Original payment
        <select class="desk-input" [value]="paymentId()" (change)="paymentId.set($any($event.target).value)">
          <option value="">Select a recorded payment</option>
          @for (p of payments(); track p.id) { <option [value]="p.id" [disabled]="p.method===4">{{ labels[p.method] }} · {{ p.amountMinor / 100 | currency:'INR' }}</option> }
        </select>
      </label>
    } @else {
      <label>Bill item
        <select class="desk-input" [value]="itemId()" (change)="itemId.set($any($event.target).value)">
          <option value="">Select an item</option>
          @for (line of lines(); track line.orderItemId) { <option [value]="line.orderItemId">{{ line.itemName }}</option> }
        </select>
      </label>
    }
    <label>Amount (₹)<input class="desk-input" [value]="amount()" (input)="amount.set($any($event.target).value)" /></label>
    <label>Reason<input class="desk-input" maxlength="500" [value]="reason()" (input)="reason.set($any($event.target).value)" /></label>
    @if (!review()) {
      <button type="button" [disabled]="busy()" (click)="review.set(true)">Review correction</button>
    } @else {
      <p role="status">{{ effectText() }}</p>
      <button type="button" class="book-primary" [disabled]="busy()" (click)="request()">Confirm correction request</button>
      <button type="button" [disabled]="busy()" (click)="review.set(false)">Back</button>
    }
  }
</section>`
})
export class BillCorrectionComponent {
  readonly scope = input.required<OrderScope & { userId: string }>();
  readonly billId = input.required<string>();
  readonly lines = input<Line[]>([]);
  private readonly http = inject(HttpClient);
  private readonly permissions = inject(PermissionService);
  readonly executionEnabled = signal(false);
  readonly labels = paymentLabels;
  readonly results = signal<Record<string,string>>({});
  readonly canExecute = computed(() => this.permissions.hasAllPermissions(['tenant:manage','billing:settle']));
  async execute(row:Correction,reference:string) {
    if(this.busy() || !confirm('Confirm the refund of ₹'+(row.amountMinor/100).toFixed(2)+' against the original payment?')) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const url = environment.apiBaseUrl+'/tenants/current/billing/corrections/'+row.id+'/execute-refund';
      const result=await firstValueFrom(this.http.post<{state:string}>(url,{reference,confirmed:true},{headers:this.headers()}).pipe(timeout(30000)));
      this.results.update(r=>({...r,[row.id]:result.state}));
    } catch(e) { this.error.set(extractApiErrorInfo(e).message+' Check the payout before trying again.'); }
    finally { this.busy.set(false); }
  }
  readonly canRequest = computed(() => this.permissions.hasPermission('billing:checkout'));
  readonly canApprove = computed(() => this.permissions.hasAllPermissions(['billing:checkout', 'orders:cancel']));
  readonly rows = signal<Correction[]>([]);
  readonly payments = signal<Payment[]>([]);
  readonly kind = signal('void');
  readonly reason = signal('');
  readonly amount = signal('');
  readonly itemId = signal('');
  readonly paymentId = signal('');
  readonly review = signal(false);
  readonly effectText = computed(() => correctionEffect(this.kind()));
  readonly busy = signal(false);
  readonly error = signal('');

  constructor() { effect(() => { this.billId(); untracked(() => void this.load()); }); }

  private headers() {
    const s = this.scope();
    return { 'X-Tenant-Id': s.tenantId, 'X-Outlet-Id': s.outletId };
  }

  async load() {
    const id = this.billId();
    try {
      const [rows, ledger] = await Promise.all([
        firstValueFrom(this.http.get<Correction[]>(`${environment.apiBaseUrl}/tenants/current/billing/bills/${id}/corrections`, { headers: this.headers() }).pipe(timeout(15000))),
        firstValueFrom(this.http.get<{ payments?: Payment[]; refundsEnabled?:boolean }>(`${environment.apiBaseUrl}/tenants/current/billing/bills/${id}/payments`, { headers: this.headers() }).pipe(timeout(15000)))
      ]);
      this.executionEnabled.set(!!ledger.refundsEnabled);
      this.rows.set(Array.isArray(rows) ? rows : []);
      this.payments.set(Array.isArray(ledger?.payments) ? ledger.payments : []);
    } catch (e) {
      this.error.set(e instanceof HttpErrorResponse && e.status === 0
        ? 'Correction list is offline. Refresh when the connection returns.'
        : extractApiErrorInfo(e).message);
    }
  }

  async request() {
    const amountMinor = Math.round(Number(this.amount()) * 100);
    const item = this.kind() === 'refund' ? null : this.itemId();
    const payment = this.kind() === 'refund' ? this.paymentId() : null;
    if (!this.reason().trim() || !Number.isInteger(amountMinor) || amountMinor <= 0 || (this.kind() === 'refund' ? !uuid.test(payment ?? '') : !uuid.test(item ?? ''))) {
      this.error.set('Choose the item or payment, enter an amount and a reason.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(this.http.post(`${environment.apiBaseUrl}/tenants/current/billing/bills/${this.billId()}/corrections`, {
        kind: this.kind(), reason: this.reason().trim(), amountMinor,
        orderItemId: item || null, paymentId: payment || null, operationId: crypto.randomUUID()
      }, { headers: this.headers() }).pipe(timeout(15000)));
      this.review.set(false);
      this.reason.set('');
      await this.load();
    } catch (e) {
      this.error.set(extractApiErrorInfo(e).message);
    } finally { this.busy.set(false); }
  }

  async approve(id: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(this.http.post(`${environment.apiBaseUrl}/tenants/current/billing/corrections/${id}/approve`, {}, { headers: this.headers() }).pipe(timeout(15000)));
      await this.load();
    } catch (e) {
      this.error.set(e instanceof HttpErrorResponse && e.status === 403
        ? 'Manager approval required. The person who requested this cannot approve it.'
        : extractApiErrorInfo(e).message);
    } finally { this.busy.set(false); }
  }
}
