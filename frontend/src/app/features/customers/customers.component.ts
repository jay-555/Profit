import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { CUSTOMER_QUERY_MAX, CustomerPage, CustomerTagRow, CustomersService, customerQuery, validCustomerPage, validCustomerTags } from '../../core/tenant/customers.service';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';

export function customerFailure(e: unknown, subject: string): string {
  if (e instanceof HttpErrorResponse) {
    if ([401, 403].includes(e.status)) return `${subject} access denied.`;
    if (e.status === 404) return `${subject} not found.`;
    if (e.status === 503) return 'Customers need a database update. Ask your administrator to apply the latest CRM update.';
    if (e.status === 0) return 'You are offline. Refresh when the connection returns.';
  }
  return `${subject} could not load. Refresh to retry.`;
}

@Component({
  selector: 'app-customers',
  standalone: true,
  imports: [RouterLink, CurrencyPipe, DatePipe, PageStateComponent, OperationsHeaderComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./customers.component.css', './customer-extras.css'],
  template: `
<section class="ops-page customers-page">
  <app-operations-header heading="Customers" [outlet]="scope() ? 'All outlets' : 'Select an outlet'"
    detail="Guests saved from tables and takeaway orders, with their visits and spend."
    [action]="scope() ? 'Refresh customers' : ''" [disabled]="loading()" (refresh)="refresh()" />
  @if (!allowed()) { <p class="desk-alert is-error" role="alert">Customer access is unavailable.</p> }
  @else if (!scope()) { <section class="book-card"><h2>Select an outlet</h2><p>Choose an accessible outlet in the restaurant header.</p></section> }
  @else {
  @if (canManage() || canExport()) {
    <div class="list-tools">
      @if (canExport()) {
        <label class="opt-in"><input type="checkbox" [checked]="exportOptedIn()" (change)="exportOptedIn.set($any($event.target).checked)"> Only customers who agreed to offers</label>
        <button type="button" [disabled]="exporting()" (click)="exportList()">{{ exporting() ? 'Preparing…' : 'Export CSV' }}</button>
      }
      @if (canManage()) { <a class="manage-tags" routerLink="/customers/tags">Manage tags</a> }
    </div>
    @if (exportNote()) { <p class="desk-alert" [class.is-error]="exportFailed()" role="status">{{ exportNote() }}</p> }
  }
  <section class="book-card">
    <form class="customer-search" role="search" (submit)="$event.preventDefault(); search()">
      <label>Search by mobile or name
        <input class="desk-input" type="search" [attr.maxlength]="maxQuery" [value]="draft()" (input)="draft.set($any($event.target).value)" placeholder="98765 or Asha" autocomplete="off">
      </label>
      @if (tags().length) {
        <label class="tag-filter">Tag
          <select class="desk-input" [value]="tag()" (change)="filterTag($any($event.target).value)">
            <option value="">All customers</option>
            @for (t of tags(); track t.id) { <option [value]="t.id">{{ t.name }} ({{ t.customers }})</option> }
          </select>
        </label>
      }
      <div class="book-actions">
        <button class="book-primary" type="submit">Search</button>
        @if (applied() || tag()) { <button type="button" (click)="clear()">Show all</button> }
      </div>
    </form>
    @if (queryError()) { <p class="desk-alert is-error" role="alert">{{ queryError() }}</p> }
  </section>
  <section class="book-card" aria-label="Customer results">
    @if (error() && !page()) { <app-page-state kind="error" heading="Customers could not load" [detail]="error()" actionLabel="Try again" (action)="refresh()" /> }
    @else if (error()) { <p class="desk-alert is-error" role="alert">{{ error() }}</p> }
    @if (loading() && !page()) { <app-page-state kind="loading" heading="Loading customers…" /> }
    @else if (page(); as p) {
      <div class="customer-table" role="table" aria-label="Customers">
        <div class="customer-row customer-head" role="row">
          <span role="columnheader">Customer</span><span role="columnheader">Visits</span><span role="columnheader">Spend</span><span role="columnheader">Last visit</span>
        </div>
        @for (c of p.customers; track c.id) {
          <div class="customer-row" role="row">
            <span role="cell"><a [routerLink]="['/customers', c.id]">{{ c.name || 'Unnamed guest' }}</a><small>{{ c.phone }}</small>
              @if (c.tags?.length) { <span class="tag-list">@for (t of c.tags; track t.id) { <span class="ctag" [attr.data-kind]="t.kind">{{ t.name }}</span> }</span> }</span>
            <span role="cell" data-label="Visits">{{ c.visits }}</span>
            <span role="cell" data-label="Spend">{{ c.spendMinor / 100 | currency:'INR' }}</span>
            <span role="cell" data-label="Last visit">{{ c.lastVisitAt ? (c.lastVisitAt | date:'dd MMM yyyy':'+0530') : 'Not yet' }}</span>
          </div>
        } @empty {
          <app-page-state kind="empty" [heading]="applied() || tag() ? 'No matching customers' : 'No customers yet'"
            [detail]="applied() || tag() ? 'Try the full mobile number, another spelling of the name, or another tag.' : 'Customers appear here once staff add a guest to a table or takeaway order.'" />
        }
      </div>
      @if (p.offset > 0 || p.hasMore) {
        <div class="book-actions pagination">
          <button type="button" [disabled]="p.offset === 0 || loading()" (click)="move(-1)">Previous page</button>
          <span>Page {{ p.offset / limit + 1 }}</span>
          <button type="button" [disabled]="!p.hasMore || loading()" (click)="move(1)">Next page</button>
        </div>
      }
    }
  </section>
  }
</section>`
})
export class CustomersComponent {
  private readonly service = inject(CustomersService);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly permissions = inject(PermissionService);
  private readonly outlets = inject(OutletSelectionService);
  readonly limit = 25;
  readonly maxQuery = CUSTOMER_QUERY_MAX;
  readonly allowed = computed(() => this.permissions.hasPermission('customers:read'));
  readonly canManage = computed(() => this.permissions.hasPermission('customers:manage'));
  readonly canExport = computed(() => this.permissions.hasPermission('customers:export'));
  readonly exportOptedIn = signal(false);
  readonly exporting = signal(false);
  readonly exportNote = signal('');
  readonly exportFailed = signal(false);
  readonly tags = signal<CustomerTagRow[]>([]);
  readonly tag = signal('');
  readonly scope = computed(() => {
    const t = this.tenant.activeTenantId(), o = this.outlets.selected(), u = this.auth.user()?.id;
    return this.allowed() && t && u && o?.isActive && o.tenantId === t ? JSON.stringify([t, o.id, u]) : null;
  });
  readonly draft = signal('');
  readonly applied = signal('');
  readonly queryError = signal('');
  readonly page = signal<CustomerPage | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  private generation = 0;

  constructor() {
    effect(() => {
      this.scope();
      untracked(() => { this.page.set(null); this.error.set(''); this.tag.set(''); this.tags.set([]); void this.load(0); void this.loadTags(); });
    });
    inject(DestroyRef).onDestroy(() => this.generation++);
  }

  search() {
    const q = customerQuery(this.draft());
    if (q === null) { this.queryError.set('Enter at least 3 digits of the mobile number, or part of the name.'); return; }
    this.queryError.set('');
    this.applied.set(q);
    void this.load(0);
  }
  clear() { this.draft.set(''); this.applied.set(''); this.tag.set(''); this.queryError.set(''); void this.load(0); }
  filterTag(id: string) { this.tag.set(this.tags().some(t => t.id === id) ? id : ''); void this.load(0); }
  refresh() { void this.load(this.page()?.offset ?? 0); }
  move(delta: number) {
    const p = this.page();
    if (!p || this.loading() || (delta > 0 && !p.hasMore)) return;
    void this.load(Math.max(0, p.offset + delta * this.limit));
  }

  private async load(offset: number) {
    const key = this.scope();
    const seq = ++this.generation;
    if (!key) { this.loading.set(false); return; }
    const [tenantId, outletId] = JSON.parse(key) as string[];
    this.loading.set(true);
    try {
      const p = await this.service.list({ tenantId, outletId }, this.applied(), offset, this.limit, this.tag());
      if (seq !== this.generation) return;
      if (!validCustomerPage(p, offset, this.limit)) throw Error('Invalid customer page');
      this.page.set(p);
      this.error.set('');
    } catch (e) {
      if (seq === this.generation) this.error.set(customerFailure(e, 'Customers'));
    } finally {
      if (seq === this.generation) this.loading.set(false);
    }
  }

  /** Downloads the CSV. It holds full phone numbers, so the server logs who exported it and how many rows. */
  async exportList() {
    const key = this.scope();
    if (!key || this.exporting()) return;
    const [tenantId, outletId] = JSON.parse(key) as string[];
    this.exporting.set(true); this.exportNote.set(''); this.exportFailed.set(false);
    try {
      const { blob, name } = await this.service.exportCsv({ tenantId, outletId }, this.exportOptedIn());
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.exportNote.set(`Downloaded ${name}. It has full mobile numbers, so share it carefully.`);
    } catch (e) {
      this.exportFailed.set(true);
      this.exportNote.set(e instanceof HttpErrorResponse && e.status === 413
        ? 'Too many customers for one file. Export only those who agreed to offers.' : customerFailure(e, 'Export'));
    } finally { this.exporting.set(false); }
  }

  /** The tag filter is optional: without tags (or before the tags update) the page works as before. */
  private async loadTags() {
    const key = this.scope();
    if (!key) return;
    const [tenantId, outletId] = JSON.parse(key) as string[];
    try {
      const rows = await this.service.tags({ tenantId, outletId });
      if (this.scope() === key && validCustomerTags(rows)) this.tags.set(rows);
    } catch { /* no tags to filter by */ }
  }
}
