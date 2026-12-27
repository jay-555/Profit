import { DatePipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { environment } from '../../../environments/environment';
import { AuditEntry, CATEGORIES, facts, firstChange, needsAttention, roleName, whatHappened, whoDidIt } from './audit-entry';

interface Option { id: string; name: string }
interface Options { restaurants: Option[]; outlets: Option[]; people: Option[] }
interface Page { entries: AuditEntry[]; next: string | null }

/** Today in India, plus or minus some days, as the date boxes want it. */
function indiaDay(offset = 0): string {
  return new Date(Date.now() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10);
}

/** The activity log: a restaurant's own, or every restaurant's for the Super Admin (route data "platform"). */
@Component({
  selector: 'app-audit-log',
  standalone: true,
  imports: [DatePipe, FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .log {list-style:none;margin:0;padding:0;border:1px solid var(--border-hairline);border-radius:var(--radius-md);background:var(--bg-surface)}
    .log li + li {border-top:1px solid var(--border-hairline)}
    summary {display:grid;grid-template-columns:8.5rem minmax(0,1fr) auto;gap:.25rem 1rem;align-items:start;padding:.75rem 1rem;cursor:pointer;list-style:none;min-height:44px}
    summary::-webkit-details-marker {display:none}
    summary:focus-visible {outline:2px solid var(--accent-primary);outline-offset:-2px}
    time {font-variant-numeric:tabular-nums;color:var(--ink-secondary);font-size:.875rem}
    .what {display:grid;gap:.15rem;min-width:0;overflow-wrap:anywhere}
    .what span {color:var(--ink-secondary);font-size:.875rem}
    .what .change {color:inherit}
    .warn .what strong {color:var(--status-danger-ink)}
    .pills {display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.35rem}
    dl {display:grid;grid-template-columns:minmax(7rem,11rem) minmax(0,1fr);gap:.4rem 1rem;margin:0;padding:.25rem 1rem 1rem calc(8.5rem + 2rem);font-size:.875rem}
    dt {color:var(--ink-muted)}
    dd {margin:0;overflow-wrap:anywhere}
    @media (max-width:640px) {
      summary {grid-template-columns:minmax(0,1fr)}
      .pills {justify-content:flex-start}
      dl {padding-left:1rem;grid-template-columns:minmax(0,1fr);gap:.1rem}
      dd {margin-bottom:.5rem}
    }
  `],
  template: `
    <div class="book-page">
      <header class="book-bar">
        <div>
          <p class="book-kicker">{{ platform ? 'Platform Super Admin' : 'Admin' }}</p>
          <h1 class="book-title">{{ platform ? 'Audit logs' : 'Activity log' }}</h1>
          <p class="book-note">{{ platform
            ? 'What people did across every restaurant. Entries can’t be changed or deleted. Opening this page is recorded too.'
            : 'Who did what, and when. Entries can’t be changed or deleted.' }}</p>
        </div>
      </header>

      <form class="book-filters directory-controls" (ngSubmit)="load()">
        <label class="book-search">Search
          <input class="desk-input" type="search" name="search" maxlength="100" [ngModel]="search()" (ngModelChange)="search.set($event)"
            placeholder="Name, action or reason" />
        </label>
        <label>From<input class="desk-input" type="date" name="from" required [max]="to()" [ngModel]="from()" (ngModelChange)="set(from, $event)" /></label>
        <label>To<input class="desk-input" type="date" name="to" required [min]="from()" [ngModel]="to()" (ngModelChange)="set(to, $event)" /></label>
        @if (platform) {
          <label>Restaurant<select class="desk-input" name="restaurant" [ngModel]="restaurant()" (ngModelChange)="chooseRestaurant($event)">
            <option value="">All restaurants</option>
            @for (o of options().restaurants; track o.id) { <option [value]="o.id">{{ o.name }}</option> }
          </select></label>
        }
        <label>Outlet<select class="desk-input" name="outlet" [disabled]="platform && !restaurant()" [ngModel]="outlet()" (ngModelChange)="set(outlet, $event)">
          <option value="">{{ platform && !restaurant() ? 'Choose a restaurant first' : 'All outlets' }}</option>
          @for (o of options().outlets; track o.id) { <option [value]="o.id">{{ o.name }}</option> }
        </select></label>
        <label>{{ platform && !restaurant() ? 'Admin' : 'Person' }}<select class="desk-input" name="person" [ngModel]="person()" (ngModelChange)="set(person, $event)">
          <option value="">Everyone</option>
          @for (o of options().people; track o.id) { <option [value]="o.id">{{ o.name }}</option> }
        </select></label>
        <label>Type<select class="desk-input" name="category" [ngModel]="category()" (ngModelChange)="set(category, $event)">
          <option value="">All types</option>
          @for (c of categories; track c.key) { <option [value]="c.key">{{ c.name }}</option> }
        </select></label>
        <button type="submit">Search</button>
        @if (filtered()) { <button type="button" (click)="clear()">Clear filters</button> }
      </form>

      @if (error()) { <div class="desk-alert is-error" role="alert">{{ error() }}</div> }

      @if (entries().length) {
        <ul class="log" [attr.aria-label]="platform ? 'Audit logs' : 'Activity log'">
          @for (entry of entries(); track entry.id) {
            <li [class.warn]="warns(entry)">
              <details>
                <summary>
                  <time [attr.datetime]="entry.at">{{ entry.at | date:'d MMM yyyy':'+0530' }}<br />{{ entry.at | date:'h:mm:ss a':'+0530' }}</time>
                  <span class="what">
                    <strong>{{ what(entry) }}{{ entry.subjectName && !(entry.subjectId && entry.subjectId === entry.actorId) ? ': ' + entry.subjectName : '' }}</strong>
                    <span>{{ who(entry) }}{{ entry.actorRole ? ' (' + role(entry.actorRole) + ')' : '' }}</span>
                    @if (changeOf(entry); as change) { <span class="change">{{ change }}</span> }
                  </span>
                  <span class="pills">
                    @if (platform && entry.tenantName) { <span class="sa-pill">{{ entry.tenantName }}</span> }
                    @if (entry.tenantId) { <span class="sa-pill">{{ entry.outletName ?? 'Whole restaurant' }}</span> }
                    @if (entry.imported) { <span class="sa-pill" title="Copied from the history kept before this log began">Imported</span> }
                  </span>
                </summary>
                <dl>
                  @for (fact of factsOf(entry); track $index) { <dt>{{ fact.name }}</dt><dd>{{ fact.value }}</dd> }
                  @if (entry.reason) { <dt>Reason</dt><dd>{{ entry.reason }}</dd> }
                  @if (entry.device) { <dt>Device</dt><dd>{{ entry.device }}</dd> }
                  @if (customerOf(entry); as customer) {
                    <dt>Customer</dt>
                    <dd>@if (canOpenCustomers) { <a [routerLink]="['/customers', customer]">Open profile</a> } @else { Record {{ customer.slice(0, 8) }} }</dd>
                  }
                  <dt>Entry number</dt><dd>{{ entry.id }}</dd>
                </dl>
              </details>
            </li>
          }
        </ul>
      } @else if (!loading() && !error()) {
        <p class="book-empty">Nothing recorded for these dates and filters.</p>
      }
      @if (loading()) { <p class="book-note" role="status">Loading…</p> }
      @if (next() && !loading()) {
        <div class="book-actions"><button type="button" (click)="load(true)">Show older entries</button></div>
      }
      <p class="book-note">Times are in India time. {{ platform ? '' : 'To find someone who has left, search for their name.' }}</p>
    </div>
  `
})
export class AuditLogComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly platform = this.route.snapshot.data['platform'] === true;
  private readonly url = environment.apiBaseUrl + (this.platform ? '/admin/audit-log' : '/tenants/current/audit-log');
  readonly canOpenCustomers = !this.platform && inject(PermissionService).hasPermission('customers:read');

  readonly categories = CATEGORIES;
  readonly what = whatHappened;
  readonly who = whoDidIt;
  readonly warns = needsAttention;
  readonly factsOf = facts;
  readonly changeOf = firstChange;
  readonly role = roleName;

  readonly search = signal('');
  readonly from = signal(indiaDay(-6));
  readonly to = signal(indiaDay());
  readonly restaurant = signal(this.route.snapshot.queryParamMap.get('restaurant') ?? '');
  readonly outlet = signal('');
  readonly person = signal(this.route.snapshot.queryParamMap.get('person') ?? '');
  readonly category = signal('');
  readonly filtered = computed(() => !!(this.search() || this.restaurant() || this.outlet() || this.person() || this.category())
    || this.from() !== indiaDay(-6) || this.to() !== indiaDay());

  readonly options = signal<Options>({ restaurants: [], outlets: [], people: [] });
  readonly entries = signal<AuditEntry[]>([]);
  readonly next = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  private request = 0;
  private optionsRequest = 0;

  async ngOnInit(): Promise<void> {
    await Promise.all([this.loadOptions(), this.load()]);
  }

  set(filter: { set(value: string): void }, value: string): void {
    filter.set(value);
    // A half-typed date arrives empty.
    if (this.from() && this.to()) void this.load();
  }

  chooseRestaurant(id: string): void {
    this.restaurant.set(id);
    this.outlet.set('');
    this.person.set('');
    void this.loadOptions();
    void this.load();
  }

  clear(): void {
    this.search.set('');
    this.from.set(indiaDay(-6));
    this.to.set(indiaDay());
    this.category.set('');
    this.chooseRestaurant('');
  }

  customerOf(entry: AuditEntry): string | null {
    const id = entry.details?.['customerId'];
    return typeof id === 'string' ? id : null;
  }

  async load(older = false): Promise<void> {
    const request = ++this.request;
    this.loading.set(true);
    this.error.set('');
    let params = new HttpParams();
    const values = {
      from: this.from(), to: this.to(), tenantId: this.restaurant(), outletId: this.outlet(), personId: this.person(),
      category: this.category(), search: this.search().trim(), cursor: older ? this.next() : ''
    };
    for (const [key, value] of Object.entries(values)) if (value) params = params.set(key, value);
    try {
      const page = await firstValueFrom(this.http.get<Page>(this.url, { params }));
      if (request !== this.request) return;
      this.entries.update(shown => older ? [...shown, ...page.entries] : page.entries);
      this.next.set(page.next);
    } catch (error) {
      if (request !== this.request) return;
      // Old results under new filters would mislead; older entries that fail to load leave the rest in place.
      if (!older) { this.entries.set([]); this.next.set(null); }
      this.error.set(extractApiErrorMessage(error));
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }

  private async loadOptions(): Promise<void> {
    const request = ++this.optionsRequest;
    const params = this.restaurant() ? new HttpParams().set('tenantId', this.restaurant()) : new HttpParams();
    try {
      const options = await firstValueFrom(this.http.get<Options>(this.url + '/filters', { params }));
      if (request === this.optionsRequest) this.options.set(options);
    } catch { /* The list says what is wrong; the filters just stay empty. */ }
  }
}
