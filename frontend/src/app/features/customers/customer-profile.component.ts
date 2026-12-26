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
  CUSTOMER_ALLERGY_MAX, CUSTOMER_NOTES_MAX, CUSTOMER_TAGS_PER_CUSTOMER, CustomerBillPage, CustomerEdit, CustomerPointsPage, CustomerProfile, CustomerScope,
  CustomerTagRow, CustomersService, ERASE_CONFIRMATION, customerEditError, customerEditFrom, validCustomerBillPage, validCustomerPointsPage, validCustomerProfile, validCustomerTags
} from '../../core/tenant/customers.service';
import { CustomerBusiness, readBusiness } from '../../core/tenant/customer-business';
import { GstDetailsFormComponent } from '../../shared/ui/gst-details-form.component';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { customerFailure } from './customers.component';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const statusLabel: Record<string, string> = { issued: 'Issued', partially_paid: 'Partially paid', paid: 'Paid', void: 'Void' };
const pointsLabel: Record<string, string> = {
  earned: 'Earned', taken_back: 'Taken back after a void, comp or refund', used: 'Used on a bill', returned: 'Given back after a void, comp or refund', erased: 'Cleared when the customer was erased'
};

@Component({
  selector: 'app-customer-profile',
  standalone: true,
  imports: [RouterLink, CurrencyPipe, DatePipe, PageStateComponent, GstDetailsFormComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./customers.component.css', './customer-extras.css'],
  template: `
<section class="ops-page customers-page">
  <a class="back-link" routerLink="/customers">← All customers</a>
  @if (!scope()) { <section class="book-card"><h2>Select an outlet</h2><p>Choose an accessible outlet in the restaurant header.</p></section> }
  @else if (error() && !profile()) { <app-page-state kind="error" heading="Customer could not load" [detail]="error()" actionLabel="Try again" (action)="reload()" /> }
  @else if (!profile()) { <app-page-state kind="loading" heading="Loading customer…" /> }
  @else if (profile(); as p) {
  @if (p.erasedAt) {
  <header class="book-card">
    <h1>Erased customer</h1>
    <p class="profile-meta">Personal details were erased on {{ p.erasedAt | date:'dd MMM yyyy, h:mm a':'+0530' }} IST. Visits and bills stay, without the name or number.</p>
  </header>
  } @else {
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
  @if (p.allergyNote) { <p class="allergy-note" role="note">Allergy: {{ p.allergyNote }}</p> }

  <section class="book-card" aria-label="Tags and notes">
    <div class="profile-head">
      <h2>Tags and notes</h2>
      @if (canManage() && !pickingTags() && allTags().length) { <button type="button" (click)="startTags()">Edit tags</button> }
    </div>
    @if (pickingTags()) {
      <fieldset class="tag-picker" [disabled]="savingTags()">
        <legend class="profile-note">Choose up to {{ tagLimit }} tags.</legend>
        @for (t of allTags(); track t.id) {
          <label><input type="checkbox" [checked]="picked().includes(t.id)" (change)="toggleTag(t.id, $any($event.target).checked)">
            <span class="ctag" [attr.data-kind]="t.kind">{{ t.name }}</span></label>
        }
      </fieldset>
      <div class="book-actions">
        <button class="book-primary" type="button" [disabled]="savingTags()" (click)="saveTags()">{{ savingTags() ? 'Saving…' : 'Save tags' }}</button>
        <button type="button" [disabled]="savingTags()" (click)="pickingTags.set(false)">Cancel</button>
      </div>
    } @else if (p.tags?.length) {
      <span class="tag-list">@for (t of p.tags; track t.id) { <span class="ctag" [attr.data-kind]="t.kind">{{ t.name }}</span> }</span>
    } @else {
      <p class="profile-note">No tags.@if (canManage() && !allTags().length) { <a routerLink="/customers/tags">Create tags</a> to group customers. }</p>
    }
    @if (tagError()) { <p class="desk-alert is-error" role="alert">{{ tagError() }}</p> }
    @if (p.notes) { <p class="notes-text">{{ p.notes }}</p> } @else { <p class="profile-note">No notes.</p> }
  </section>

  @if (business(); as b) {
  <section class="book-card" aria-label="GST details">
    <div class="profile-head">
      <div>
        <h2>GST details for bills</h2>
        @if (b.gstin) { <p class="profile-meta">{{ b.name }} · GSTIN {{ b.gstin }}</p><p class="profile-meta">{{ b.address }}</p> }
        @else { <p class="profile-meta">Add these when the customer needs a GST bill for their business.</p> }
      </div>
      @if (canManage() && !editingBusiness()) { <button type="button" (click)="startBusiness()">{{ b.gstin ? 'Edit GST details' : 'Add GST details' }}</button> }
    </div>
    @if (editingBusiness()) {
      <app-gst-details-form [value]="b" [busy]="savingBusiness()" [error]="businessError()" (saved)="saveBusiness($event)" (cancelled)="editingBusiness.set(false)" />
    } @else if (businessError()) { <p class="desk-alert is-error" role="alert">{{ businessError() }}</p> }
  </section>
  }

  <section class="book-card" aria-label="Marketing consent">
    <div class="profile-head">
      <div>
        <h2>Offers by SMS or WhatsApp</h2>
        <p class="profile-meta">
          {{ p.marketingConsent ? 'Agreed to receive offers' : 'Has not agreed to offers' }}@if (p.consentAt) { · updated {{ p.consentAt | date:'dd MMM yyyy':'+0530' }} {{ p.consentSource === 'ticket' ? 'on the ticket' : 'on this page' }} }
        </p>
      </div>
      @if (canManage()) {
        <button type="button" [disabled]="savingConsent()" (click)="setConsent(!p.marketingConsent)">
          {{ savingConsent() ? 'Saving…' : p.marketingConsent ? 'Record withdrawal' : 'Record agreement' }}</button>
      }
    </div>
    @if (consentError()) { <p class="desk-alert is-error" role="alert">{{ consentError() }}</p> }
  </section>
  }

  @if (editing()) {
  <section class="book-card" aria-label="Edit customer">
    <h2>Edit details</h2>
    <form class="profile-form" (submit)="$event.preventDefault(); save()">
      <label>Name<input class="desk-input" maxlength="120" [value]="form().name" (input)="edit('name', $any($event.target).value)" autocomplete="off"></label>
      <label>Email<input class="desk-input" type="email" maxlength="254" [value]="form().email" (input)="edit('email', $any($event.target).value)" autocomplete="off"></label>
      <label>Birthday<input class="desk-input" type="date" min="1900-01-01" [max]="today" [value]="form().birthday" (input)="edit('birthday', $any($event.target).value)"></label>
      <label>Anniversary<input class="desk-input" type="date" min="1900-01-01" [max]="today" [value]="form().anniversary" (input)="edit('anniversary', $any($event.target).value)"></label>
      <label class="wide">Allergy note<input class="desk-input" [attr.maxlength]="allergyMax" [value]="form().allergyNote" (input)="edit('allergyNote', $any($event.target).value)" autocomplete="off" placeholder="No peanuts or cashew"></label>
      <label class="wide">Notes<textarea class="desk-input" [attr.maxlength]="notesMax" [value]="form().notes" (input)="edit('notes', $any($event.target).value)" placeholder="Prefers the window table"></textarea></label>
      <p class="profile-note">The allergy note shows on the ticket and is offered as the note on the first kitchen order.</p>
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

  @if (points(); as l) {
  <section class="book-card" aria-label="Loyalty points">
    <div class="profile-head">
      <h2>Loyalty points</h2>
      <strong class="points-balance">{{ l.balance }} {{ l.balance === 1 ? 'point' : 'points' }}</strong>
    </div>
    @if (!l.enabled) { <p class="profile-note">Points are turned off, so new bills do not add any. Turn them on in Setup, Billing &amp; Payments.</p> }
    @if (l.balance < 0) { <p class="profile-note">A bill was refunded after its points were used. New points fill this gap first.</p> }
    @for (e of l.entries; track $index) {
      <div class="customer-row points-row">
        <span>{{ pointsText(e.kind) }}@if (e.billNumber) { <small>{{ e.billNumber }}@if (e.outletName) { · {{ e.outletName }} }</small> }</span>
        <span>{{ e.at | date:'dd MMM yyyy, h:mm a':'+0530' }}</span>
        <span>{{ e.points > 0 ? '+' : '' }}{{ e.points }}</span>
      </div>
    } @empty { <p class="profile-note">No points yet. They are added when a bill is settled.</p> }
    @if (l.offset > 0 || l.hasMore) {
      <div class="book-actions pagination">
        <button type="button" [disabled]="l.offset === 0 || pointsLoading()" (click)="movePoints(-1)">Newer</button>
        <button type="button" [disabled]="!l.hasMore || pointsLoading()" (click)="movePoints(1)">Older</button>
      </div>
    }
    @if (pointsError()) { <p class="desk-alert is-error" role="alert">{{ pointsError() }}</p> }
  </section>
  } @else if (pointsError()) {
  <section class="book-card" aria-label="Loyalty points"><h2>Loyalty points</h2><p class="desk-alert is-error" role="alert">{{ pointsError() }}</p></section>
  }

  <section class="book-card" aria-label="Favourite dishes">
    <h2>Favourite dishes</h2>
    @if (p.topDishes.length) {
      <ol class="top-dishes">@for (d of p.topDishes; track d.name) { <li><span>{{ d.name }}</span><small>× {{ d.quantity }}</small></li> }</ol>
    } @else { <p class="profile-note">Dishes appear once this customer has a bill.</p> }
  </section>

  @if (canErase() && !p.erasedAt) {
  <section class="book-card erase-card" aria-label="Erase customer">
    <h2>Erase customer</h2>
    <p class="profile-note">Use this when the customer asks you to delete their data. Their name, number, email, dates, notes, tags, GST details and consent are removed for good. Bills and visit counts stay, with the number replaced by a code that cannot be read back. Bills made out to their business keep its GSTIN, name and address, as tax records need.</p>
    @if (!confirmingErase()) { <div class="book-actions"><button type="button" class="danger" (click)="startErase()">Erase this customer…</button></div> }
    @else {
      <label class="erase-confirm">Type {{ eraseWord }} to confirm
        <input class="desk-input" autocomplete="off" [value]="eraseText()" (input)="eraseText.set($any($event.target).value)" [disabled]="erasing()"></label>
      <div class="book-actions">
        <button type="button" class="danger" [disabled]="erasing() || eraseText().trim() !== eraseWord" (click)="erase()">{{ erasing() ? 'Erasing…' : 'Erase for good' }}</button>
        <button type="button" [disabled]="erasing()" (click)="confirmingErase.set(false)">Cancel</button>
      </div>
    }
    @if (eraseError()) { <p class="desk-alert is-error" role="alert">{{ eraseError() }}</p> }
  </section>
  }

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
  readonly canManage = computed(() => this.permissions.hasPermission('customers:manage') && !this.profile()?.erasedAt);
  readonly canErase = computed(() => this.permissions.hasPermission('customers:erase'));
  readonly eraseWord = ERASE_CONFIRMATION;
  readonly savingConsent = signal(false);
  readonly consentError = signal('');
  readonly business = computed(() => readBusiness(this.profile()?.business));
  readonly editingBusiness = signal(false);
  readonly savingBusiness = signal(false);
  readonly businessError = signal('');
  readonly confirmingErase = signal(false);
  readonly eraseText = signal('');
  readonly erasing = signal(false);
  readonly eraseError = signal('');
  readonly notesMax = CUSTOMER_NOTES_MAX;
  readonly allergyMax = CUSTOMER_ALLERGY_MAX;
  readonly tagLimit = CUSTOMER_TAGS_PER_CUSTOMER;
  readonly allTags = signal<CustomerTagRow[]>([]);
  readonly pickingTags = signal(false);
  readonly picked = signal<string[]>([]);
  readonly savingTags = signal(false);
  readonly tagError = signal('');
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
  readonly pointsLimit = 10;
  /** Null until loaded, and while the server has no points yet, so the section stays hidden. */
  readonly points = signal<CustomerPointsPage | null>(null);
  readonly pointsLoading = signal(false);
  readonly pointsError = signal('');
  readonly editing = signal(false);
  readonly form = signal<CustomerEdit>({ name: '', email: '', birthday: '', anniversary: '', notes: '', allergyNote: '' });
  readonly saving = signal(false);
  readonly saveError = signal('');
  readonly saved = signal(false);
  private generation = 0;
  private billGeneration = 0;
  private pointsGeneration = 0;

  constructor() {
    effect(() => {
      this.key();
      untracked(() => {
        this.profile.set(null); this.points.set(null); this.pointsError.set(''); this.bills.set(null); this.error.set(''); this.billsError.set('');
        this.editing.set(false); this.saved.set(false); this.pickingTags.set(false); this.tagError.set(''); this.allTags.set([]);
        this.editingBusiness.set(false); this.businessError.set('');
        void this.loadProfile(); void this.loadBills(0); void this.loadPoints(0); void this.loadTags();
      });
    });
    inject(DestroyRef).onDestroy(() => { this.generation++; this.billGeneration++; this.pointsGeneration++; });
  }

  label(status: string) { return statusLabel[status] ?? status; }
  canOpen(outletId: string) { return this.canReadBills() && this.outlets.selected()?.id === outletId; }
  pointsText(kind: string) { return pointsLabel[kind] ?? kind; }
  reload() { void this.loadProfile(); void this.loadBills(this.bills()?.offset ?? 0); void this.loadPoints(this.points()?.offset ?? 0); }
  movePoints(delta: number) {
    const l = this.points();
    if (!l || this.pointsLoading() || (delta > 0 && !l.hasMore)) return;
    void this.loadPoints(Math.max(0, l.offset + delta * this.pointsLimit));
  }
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

  startTags() {
    const p = this.profile();
    if (!p) return;
    this.picked.set((p.tags ?? []).map(t => t.id).filter(id => this.allTags().some(t => t.id === id)));
    this.tagError.set(''); this.saved.set(false); this.pickingTags.set(true);
  }
  toggleTag(id: string, on: boolean) {
    this.tagError.set('');
    if (on && this.picked().length >= this.tagLimit) { this.tagError.set(`Choose up to ${this.tagLimit} tags.`); return; }
    this.picked.update(ids => on ? [...new Set([...ids, id])] : ids.filter(x => x !== id));
  }
  async saveTags() {
    const p = this.profile(), s = this.current();
    if (!p || !s || this.savingTags()) return;
    const seq = this.generation;
    this.savingTags.set(true); this.tagError.set('');
    try {
      const updated = await this.service.setTags(s.scope, p.id, this.picked(), p.version);
      if (seq !== this.generation) return;
      if (!validCustomerProfile(updated, p.id)) throw Error('Invalid customer');
      this.profile.set(updated); this.pickingTags.set(false); void this.loadTags();
    } catch (e) {
      if (seq !== this.generation) return;
      if (e instanceof HttpErrorResponse && e.status === 409) {
        this.tagError.set('Someone else changed this customer. The latest details are loaded; choose the tags again.');
        this.pickingTags.set(false);
        await this.loadProfile();
      } else if (e instanceof HttpErrorResponse && e.status === 400) {
        this.tagError.set(typeof e.error?.detail === 'string' ? e.error.detail : 'Check the tags and try again.');
        void this.loadTags();
      } else this.tagError.set(customerFailure(e, 'Tags'));
    } finally { this.savingTags.set(false); }
  }

  startBusiness() { this.businessError.set(''); this.saved.set(false); this.editingBusiness.set(true); }
  async saveBusiness(business: CustomerBusiness) {
    const p = this.profile(), s = this.current();
    if (!p || !s || this.savingBusiness()) return;
    const seq = this.generation;
    this.savingBusiness.set(true); this.businessError.set('');
    try {
      const updated = await this.service.setBusiness(s.scope, p.id, business, p.version);
      if (seq !== this.generation) return;
      if (!validCustomerProfile(updated, p.id)) throw Error('Invalid customer');
      this.profile.set(updated); this.editingBusiness.set(false);
    } catch (e) {
      if (seq !== this.generation) return;
      if (e instanceof HttpErrorResponse && e.status === 409) {
        this.businessError.set('Someone else changed this customer. The latest details are loaded; check and try again.');
        this.editingBusiness.set(false);
        await this.loadProfile();
      } else if (e instanceof HttpErrorResponse && e.status === 400) {
        this.businessError.set(typeof e.error?.detail === 'string' ? e.error.detail : 'Check the GST details and try again.');
      } else this.businessError.set(customerFailure(e, 'GST details'));
    } finally { this.savingBusiness.set(false); }
  }

  async setConsent(consent: boolean) {
    const p = this.profile(), s = this.current();
    if (!p || !s || this.savingConsent()) return;
    const seq = this.generation;
    this.savingConsent.set(true); this.consentError.set('');
    try {
      const updated = await this.service.setConsent(s.scope, p.id, consent, p.version);
      if (seq !== this.generation) return;
      if (!validCustomerProfile(updated, p.id)) throw Error('Invalid customer');
      this.profile.set(updated);
    } catch (e) {
      if (seq !== this.generation) return;
      if (e instanceof HttpErrorResponse && e.status === 409) {
        this.consentError.set('Someone else changed this customer. The latest details are loaded; check and try again.');
        await this.loadProfile();
      } else this.consentError.set(customerFailure(e, 'Consent'));
    } finally { this.savingConsent.set(false); }
  }

  startErase() { this.eraseText.set(''); this.eraseError.set(''); this.confirmingErase.set(true); }

  async erase() {
    const p = this.profile(), s = this.current();
    if (!p || !s || this.erasing() || this.eraseText().trim() !== ERASE_CONFIRMATION) return;
    const seq = this.generation;
    this.erasing.set(true); this.eraseError.set('');
    try {
      const updated = await this.service.erase(s.scope, p.id, p.version);
      if (seq !== this.generation) return;
      if (!validCustomerProfile(updated, p.id)) throw Error('Invalid customer');
      this.profile.set(updated); this.confirmingErase.set(false); this.editing.set(false); this.pickingTags.set(false);
      void this.loadPoints(0);
    } catch (e) {
      if (seq !== this.generation) return;
      if (e instanceof HttpErrorResponse && e.status === 409) {
        this.eraseError.set(typeof e.error?.detail === 'string' ? e.error.detail : 'Someone else changed this customer. Reload and try again.');
        await this.loadProfile();
      } else this.eraseError.set(customerFailure(e, 'Erase'));
    } finally { this.erasing.set(false); }
  }

  /** The restaurant's tags, for the picker. Only people who can edit customers pick tags. */
  private async loadTags() {
    const s = this.current();
    if (!s || !this.canManage()) return;
    try {
      const rows = await this.service.tags(s.scope);
      if (this.current()?.id === s.id && validCustomerTags(rows)) this.allTags.set(rows);
    } catch { /* tags stay read-only */ }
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

  private async loadPoints(offset: number) {
    const s = this.current(), seq = ++this.pointsGeneration;
    if (!s) return;
    this.pointsLoading.set(true);
    try {
      const l = await this.service.points(s.scope, s.id, offset, this.pointsLimit);
      if (seq !== this.pointsGeneration) return;
      if (!validCustomerPointsPage(l, offset, this.pointsLimit)) throw Error('Invalid points');
      this.points.set(l.ready && (l.enabled || l.balance !== 0 || l.entries.length > 0 || offset > 0) ? l : null); this.pointsError.set('');
    } catch (e) { if (seq === this.pointsGeneration) this.pointsError.set(customerFailure(e, 'Points')); }
    finally { if (seq === this.pointsGeneration) this.pointsLoading.set(false); }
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
