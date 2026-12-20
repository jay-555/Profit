import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { PermissionService } from '../../core/auth/permission.service';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import {
  CustomerBillPage, CustomerEdit, CustomerProfile, CustomerScope, CustomersService,
  customerEditError, customerEditFrom, validCustomerBillPage, validCustomerProfile
} from '../../core/tenant/customers.service';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { customerFailure } from './customers.component';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const statusLabel: Record<string, string> = { issued: 'Issued', partially_paid: 'Partially paid', paid: 'Paid', void: 'Void' };

@Component({
  selector: 'app-customer-profile',
  standalone: true,
  imports: [RouterLink, CurrencyPipe, DatePipe, PageStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './customers.component.css',
  template: `
<section class="ops-page customers-page">
  <a class="back-link" routerLink="/customers">← All customers</a>
  @if (!scope()) { <section class="book-card"><h2>Select an outlet</h2><p>Choose an accessible outlet in the restaurant header.</p></section> }
  @else if (error() && !profile()) { <app-page-state kind="error" heading="Customer could not load" [detail]="error()" actionLabel="Try again" (action)="reload()" /> }
  @else if (!profile()) { <app-page-state kind="loading" heading="Loading customer…" /> }
  @else if (profile(); as p) {
  <header class="book-card profile-head">
    <div>
      <h1>{{ p.name || 'Unnamed guest' }}</h1>
      <p class="profile-meta">{{ p.phone }}@if (p.email) { · {{ p.email }} }</p>
      <p class="profile-meta">Customer since {{ p.createdAt | date:'dd MMM yyyy':'+0530' }}
        @if (p.birthday) { · Birthday {{ p.birthday | date:'d MMM':'UTC' }} }
        @if (p.anniversary) { · Anniversary {{ p.anniversary | date:'d MMM':'UTC' }} }</p>
    </div>
    @if (canManage() && !editing()) { <button type="button" (click)="startEdit()">Edit details</button> }
  </header>

  @if (editing()) {
  <section class="book-card" aria-label="Edit customer">
    <h2>Edit details</h2>
    <form class="profile-form" (submit)="$event.preventDefault(); save()">
      <label>Name<input class="desk-input" maxlength="120" [value]="form().name" (input)="edit('name', $any($event.target).value)" autocomplete="off"></label>
      <label>Email<input class="desk-input" type="email" maxlength="254" [value]="form().email" (input)="edit('email', $any($event.target).value)" autocomplete="off"></label>
      <label>Birthday<input class="desk-input" type="date" min="1900-01-01" [max]="today" [value]="form().birthday" (input)="edit('birthday', $any($event.target).value)"></label>
      <label>Anniversary<input class="desk-input" type="date" min="1900-01-01" [max]="today" [value]="form().anniversary" (input)="edit('anniversary', $any($event.target).value)"></label>
      <p class="profile-note">The mobile number identifies the customer and cannot be changed.</p>
      <div class="book-actions">
        <button class="book-primary" type="submit" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save details' }}</button>
        <button type="button" [disabled]="saving()" (click)="cancelEdit()">Cancel</button>
      </div>
    </form>
    @if (saveError()) { <p class="desk-alert is-error" role="alert">{{ saveError() }}</p> }
  </section>
  }
  @if (saved()) { <p class="desk-alert" role="status">Customer details saved.</p> }
  @if (error()) { <p class="desk-alert is-error" role="alert">{{ error() }}</p> }

  <section class="profile-stats" aria-label="Customer summary">
    <div><span>Visits</span><strong>{{ p.visits }}</strong></div>
    <div><span>Total spend</span><strong>{{ p.spendMinor / 100 | currency:'INR' }}</strong></div>
    <div><span>Average bill</span><strong>{{ p.averageBillMinor / 100 | currency:'INR' }}</strong><small>{{ p.bills }} {{ p.bills === 1 ? 'bill' : 'bills' }}</small></div>
    <div><span>First visit</span><strong>{{ p.firstVisitAt ? (p.firstVisitAt | date:'dd MMM yyyy':'+0530') : '—' }}</strong></div>
    <div><span>Last visit</span><strong>{{ p.lastVisitAt ? (p.lastVisitAt | date:'dd MMM yyyy':'+0530') : '—' }}</strong></div>
  </section>

  <section class="book-card" aria-label="Favourite dishes">
    <h2>Favourite dishes</h2>
    @if (p.topDishes.length) {
      <ol class="top-dishes">@for (d of p.topDishes; track d.name) { <li><span>{{ d.name }}</span><small>× {{ d.quantity }}</small></li> }</ol>
    } @else { <p class="profile-note">Dishes appear once this customer has a bill.</p> }
  </section>

  <section class="book-card" aria-label="Bills">
    <h2>Bills</h2>
    @if (billsError()) { <p class="desk-alert is-error" role="alert">{{ billsError() }}</p> }
    @if (bills(); as b) {
      @for (bill of b.bills; track bill.billId) {
        <div class="customer-row bill-row">
          <span>
            @if (canOpen(bill.outletId)) { <a [routerLink]="['/billing/history', bill.billId]" [queryParams]="{ outlet: bill.outletId }">{{ bill.billNumber }}</a> }
            @else { <strong>{{ bill.billNumber }}</strong> }
            <small>{{ bill.outletName }}@if (canReadBills() && !canOpen(bill.outletId)) { · switch outlet to open }</small>
          </span>
          <span>{{ bill.issuedAt | date:'dd MMM yyyy, h:mm a':'+0530' }}</span>
          <span>{{ bill.totalMinor / 100 | currency:'INR' }}</span>
          <span class="bill-status" [attr.data-status]="bill.status">{{ label(bill.status) }}</span>
        </div>
      } @empty { <p class="profile-note">No bills yet.</p> }
      @if (b.offset > 0 || b.hasMore) {
        <div class="book-actions pagination">
          <button type="button" [disabled]="b.offset === 0 || billsLoading()" (click)="moveBills(-1)">Newer bills</button>
          <button type="button" [disabled]="!b.hasMore || billsLoading()" (click)="moveBills(1)">Older bills</button>
        </div>
      }
    } @else if (billsLoading()) { <p class="profile-note">Loading bills…</p> }
  </section>
  }
</section>`
})
export class CustomerProfileComponent {
  private readonly service = inject(CustomersService);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly permissions = inject(PermissionService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly customerId = toSignal(inject(ActivatedRoute).paramMap.pipe(map(p => p.get('customerId') ?? '')), { initialValue: '' });
  readonly billLimit = 20;
  readonly today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  readonly canManage = computed(() => this.permissions.hasPermission('customers:manage'));
  readonly canReadBills = computed(() => this.permissions.hasPermission('billing:read'));
  private readonly key = computed(() => {
    const t = this.tenant.activeTenantId(), o = this.outlets.selected(), u = this.auth.user()?.id, id = this.customerId();
    return this.permissions.hasPermission('customers:read') && t && u && o?.isActive && o.tenantId === t && uuid.test(id)
      ? JSON.stringify([t, o.id, u, id]) : null;
  });
  readonly scope = computed(() => this.key() !== null);
  readonly profile = signal<CustomerProfile | null>(null);
  readonly error = signal('');
  readonly bills = signal<CustomerBillPage | null>(null);
  readonly billsLoading = signal(false);
  readonly billsError = signal('');
  readonly editing = signal(false);
  readonly form = signal<CustomerEdit>({ name: '', email: '', birthday: '', anniversary: '' });
  readonly saving = signal(false);
  readonly saveError = signal('');
  readonly saved = signal(false);
  private generation = 0;
  private billGeneration = 0;

  constructor() {
    effect(() => {
      this.key();
      untracked(() => {
        this.profile.set(null); this.bills.set(null); this.error.set(''); this.billsError.set('');
        this.editing.set(false); this.saved.set(false);
        void this.loadProfile(); void this.loadBills(0);
      });
    });
    inject(DestroyRef).onDestroy(() => { this.generation++; this.billGeneration++; });
  }

  label(status: string) { return statusLabel[status] ?? status; }
  canOpen(outletId: string) { return this.canReadBills() && this.outlets.selected()?.id === outletId; }
  reload() { void this.loadProfile(); void this.loadBills(this.bills()?.offset ?? 0); }
  moveBills(delta: number) {
    const b = this.bills();
    if (!b || this.billsLoading() || (delta > 0 && !b.hasMore)) return;
    void this.loadBills(Math.max(0, b.offset + delta * this.billLimit));
  }
  startEdit() { const p = this.profile(); if (!p) return; this.form.set(customerEditFrom(p)); this.saveError.set(''); this.saved.set(false); this.editing.set(true); }
  cancelEdit() { this.editing.set(false); this.saveError.set(''); }
  edit(field: keyof CustomerEdit, value: string) { this.form.update(f => ({ ...f, [field]: value })); }

  async save() {
    const p = this.profile(), s = this.current();
    if (!p || !s || this.saving()) return;
    const problem = customerEditError(this.form());
    if (problem) { this.saveError.set(problem); return; }
    const seq = this.generation;
    this.saving.set(true); this.saveError.set('');
    try {
      const updated = await this.service.update(s.scope, p.id, this.form(), p.version);
      if (seq !== this.generation) return;
      if (!validCustomerProfile(updated, p.id)) throw Error('Invalid customer');
      this.profile.set(updated); this.editing.set(false); this.saved.set(true);
    } catch (e) {
      if (seq !== this.generation) return;
      if (e instanceof HttpErrorResponse && e.status === 409) {
        this.saveError.set('Someone else changed this customer. The latest details are loaded; check them and save again.');
        await this.loadProfile(true);
      } else if (e instanceof HttpErrorResponse && e.status === 400) {
        this.saveError.set(typeof e.error?.detail === 'string' ? e.error.detail : 'Check the details and try again.');
      } else this.saveError.set(customerFailure(e, 'Customer'));
    } finally { this.saving.set(false); }
  }

  private current(): { scope: CustomerScope; id: string } | null {
    const key = this.key();
    if (!key) return null;
    const [tenantId, outletId, , id] = JSON.parse(key) as string[];
    return { scope: { tenantId, outletId }, id };
  }

  private async loadProfile(refreshForm = false) {
    const s = this.current(), seq = ++this.generation;
    if (!s) return;
    try {
      const p = await this.service.profile(s.scope, s.id);
      if (seq !== this.generation) return;
      if (!validCustomerProfile(p, s.id)) throw Error('Invalid customer');
      this.profile.set(p); this.error.set('');
      if (refreshForm) this.form.set(customerEditFrom(p));
    } catch (e) { if (seq === this.generation) this.error.set(customerFailure(e, 'Customer')); }
  }

  private async loadBills(offset: number) {
    const s = this.current(), seq = ++this.billGeneration;
    if (!s) return;
    this.billsLoading.set(true);
    try {
      const b = await this.service.bills(s.scope, s.id, offset, this.billLimit);
      if (seq !== this.billGeneration) return;
      if (!validCustomerBillPage(b, offset, this.billLimit)) throw Error('Invalid bills');
      this.bills.set(b); this.billsError.set('');
    } catch (e) { if (seq === this.billGeneration) this.billsError.set(customerFailure(e, 'Bills')); }
    finally { if (seq === this.billGeneration) this.billsLoading.set(false); }
  }
}
