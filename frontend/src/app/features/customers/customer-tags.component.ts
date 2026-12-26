import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import {
  CUSTOMER_TAG_KINDS, CUSTOMER_TAG_NAME_MAX, CustomerScope, CustomerTagDiscount, CustomerTagKind, CustomerTagRow, CustomersService,
  SUGGESTED_CUSTOMER_TAGS, customerTagName, validCustomerTags
} from '../../core/tenant/customers.service';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { readDiscount } from '../ticket/bill-discount.component';
import { rupeesToMinor } from '../ticket/bill-settle';
import { customerFailure } from './customers.component';

interface Draft { id: string | null; name: string; kind: CustomerTagKind }
interface DiscountDraft { tag: CustomerTagRow; kind: '' | 'percentage' | 'fixed'; amount: string; minimum: string }

const rupees = (minor: number) => '₹' + (minor / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
/** For example "10% off bills from ₹500". */
export function tagDiscountText(d: CustomerTagDiscount): string {
  return (d.kind === 'percentage' ? (d.value / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + '%' : rupees(d.value)) +
    (d.minSubtotalMinor ? ' off bills from ' + rupees(d.minSubtotalMinor) : ' off every bill');
}
/** Reads the typed discount, null for none, or explains what is wrong with it. */
export function readTagDiscount(kind: DiscountDraft['kind'], amount: string, minimum: string): CustomerTagDiscount | null | string {
  if (!kind) return null;
  const read = readDiscount(kind === 'percentage' ? 1 : 0, amount, '');
  if (typeof read === 'string') return read;
  const min = minimum.trim() ? rupeesToMinor(minimum) : 0;
  return min === null ? 'Enter the minimum bill in rupees, such as 500, or leave it blank.' : { kind, value: read.value, minSubtotalMinor: min };
}

function tagFailure(e: unknown): string {
  if (e instanceof HttpErrorResponse && [400, 409].includes(e.status) && typeof e.error?.detail === 'string') return e.error.detail;
  return customerFailure(e, 'Tags');
}

/** The restaurant's own customer tags. Anyone who can edit customers can manage them. */
@Component({
  selector: 'app-customer-tags',
  standalone: true,
  imports: [RouterLink, PageStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./customers.component.css', './customer-extras.css'],
  template: `
<section class="ops-page customers-page">
  <a class="back-link" routerLink="/customers">← All customers</a>
  <header class="book-card"><h1>Customer tags</h1>
    <p class="profile-note">Tags group customers, for example VIP or Corporate. Allergy tags show in amber on the ticket, VIP tags in the accent colour.</p>
  </header>
  @if (!scope()) { <section class="book-card"><h2>Select an outlet</h2><p>Choose an accessible outlet in the restaurant header.</p></section> }
  @else if (loadError() && !rows()) { <app-page-state kind="error" heading="Tags could not load" [detail]="loadError()" actionLabel="Try again" (action)="load()" /> }
  @else if (!rows()) { <app-page-state kind="loading" heading="Loading tags…" /> }
  @else {
  <section class="book-card" aria-label="Add a tag">
    <h2>{{ draft().id ? 'Edit tag' : 'Add a tag' }}</h2>
    <form class="tag-form" (submit)="$event.preventDefault(); save()">
      <label>Name<input class="desk-input" [attr.maxlength]="nameMax" [value]="draft().name" (input)="edit({ name: $any($event.target).value })" autocomplete="off" placeholder="VIP"></label>
      <label>Shown as
        <select class="desk-input" [value]="draft().kind" (change)="edit({ kind: $any($event.target).value })">
          @for (k of kinds; track k.value) { <option [value]="k.value">{{ k.label }}</option> }
        </select>
      </label>
      <div class="book-actions">
        <button class="book-primary" type="submit" [disabled]="busy()">{{ draft().id ? 'Save tag' : 'Add tag' }}</button>
        @if (draft().id) { <button type="button" [disabled]="busy()" (click)="reset()">Cancel</button> }
      </div>
    </form>
    @if (error()) { <p class="desk-alert is-error" role="alert">{{ error() }}</p> }
  </section>
  <section class="book-card" aria-label="Tags">
    <h2>Tags</h2>
    @for (t of rows(); track t.id) {
      <div class="customer-row tag-row">
        <span><span class="ctag" [attr.data-kind]="t.kind">{{ t.name }}</span></span>
        <span>{{ t.customers }} {{ t.customers === 1 ? 'customer' : 'customers' }}@if (t.discount; as d) { <small class="tag-discount">{{ discountText(d) }}</small> }</span>
        <span class="book-actions">
          @if (confirming() === t.id) {
            <button type="button" class="danger" [disabled]="busy()" (click)="remove(t)" [attr.aria-label]="'Confirm delete ' + t.name">{{ t.customers ? 'Delete and untag ' + t.customers : 'Confirm delete' }}</button>
            <button type="button" [disabled]="busy()" (click)="confirming.set(null)">Keep</button>
          } @else {
            <button type="button" [disabled]="busy()" (click)="startEdit(t)">Edit</button>
            @if (canDiscount() && t.discountsReady) { <button type="button" [disabled]="busy()" (click)="startDiscount(t)" [attr.aria-label]="'Discount for ' + t.name">Discount</button> }
            <button type="button" [disabled]="busy()" (click)="confirming.set(t.id)">Delete</button>
          }
        </span>
      </div>
      @if (discount(); as d) { @if (d.tag.id === t.id) {
        <form class="tag-form" aria-label="Tag discount" (submit)="$event.preventDefault(); saveDiscount()">
          <label>Discount
            <select class="desk-input" name="discountKind" [value]="d.kind" (change)="editDiscount({ kind: $any($event.target).value })">
              <option value="">No discount</option><option value="percentage">Percent (%)</option><option value="fixed">Rupees (₹)</option>
            </select>
          </label>
          @if (d.kind) {
            <label>{{ d.kind === 'percentage' ? 'Percent' : 'Rupees' }}<input class="desk-input" name="discountAmount" inputmode="decimal" autocomplete="off" [placeholder]="d.kind === 'percentage' ? '10' : '50'" [value]="d.amount" (input)="editDiscount({ amount: $any($event.target).value })"></label>
            <label>Minimum bill in rupees (optional)<input class="desk-input" name="discountMinimum" inputmode="decimal" autocomplete="off" placeholder="500" [value]="d.minimum" (input)="editDiscount({ minimum: $any($event.target).value })"></label>
          }
          <p class="profile-note">Customers with this tag get it on their bill automatically. Staff can remove it or use another discount instead. If a customer has several tags, the bill takes the one that saves them most.</p>
          <div class="book-actions">
            <button class="book-primary" type="submit" [disabled]="busy()">Save discount</button>
            <button type="button" [disabled]="busy()" (click)="discount.set(null)">Cancel</button>
          </div>
          @if (discountError()) { <p class="desk-alert is-error" role="alert">{{ discountError() }}</p> }
        </form>
      } }
    } @empty {
      <p class="profile-note">No tags yet.</p>
      <div class="book-actions"><button type="button" [disabled]="busy()" (click)="addSuggested()">Add VIP, Regular, Corporate and Allergy</button></div>
    }
  </section>
  }
</section>`
})
export class CustomerTagsComponent {
  private readonly service = inject(CustomersService);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly permissions = inject(PermissionService);
  private readonly outlets = inject(OutletSelectionService);
  readonly kinds = CUSTOMER_TAG_KINDS;
  readonly nameMax = CUSTOMER_TAG_NAME_MAX;
  private readonly key = computed(() => {
    const t = this.tenant.activeTenantId(), o = this.outlets.selected(), u = this.auth.user()?.id;
    return this.permissions.hasPermission('customers:manage') && t && u && o?.isActive && o.tenantId === t ? JSON.stringify([t, o.id, u]) : null;
  });
  readonly scope = computed(() => this.key() !== null);
  readonly rows = signal<CustomerTagRow[] | null>(null);
  readonly loadError = signal('');
  readonly draft = signal<Draft>({ id: null, name: '', kind: 'general' });
  readonly busy = signal(false);
  readonly error = signal('');
  readonly confirming = signal<string | null>(null);
  /** Tag discounts are set by whoever manages the restaurant, like coupons. */
  readonly canDiscount = computed(() => this.permissions.hasPermission('tenant:manage'));
  readonly discount = signal<DiscountDraft | null>(null);
  readonly discountError = signal('');
  readonly discountText = tagDiscountText;
  private generation = 0;

  constructor() {
    effect(() => { this.key(); untracked(() => { this.rows.set(null); this.reset(); void this.load(); }); });
    inject(DestroyRef).onDestroy(() => this.generation++);
  }

  private current(): CustomerScope | null {
    const key = this.key();
    if (!key) return null;
    const [tenantId, outletId] = JSON.parse(key) as string[];
    return { tenantId, outletId };
  }

  async load() {
    const s = this.current(), seq = ++this.generation;
    if (!s) return;
    try {
      const rows = await this.service.tags(s);
      if (seq !== this.generation) return;
      if (!validCustomerTags(rows)) throw Error('Invalid tags');
      this.rows.set(rows); this.loadError.set('');
    } catch (e) { if (seq === this.generation) this.loadError.set(customerFailure(e, 'Tags')); }
  }

  edit(change: Partial<Draft>) { this.draft.update(d => ({ ...d, ...change })); }
  reset() { this.draft.set({ id: null, name: '', kind: 'general' }); this.error.set(''); this.confirming.set(null); this.discount.set(null); }
  startEdit(t: CustomerTagRow) { this.draft.set({ id: t.id, name: t.name, kind: t.kind }); this.error.set(''); this.confirming.set(null); }

  async save() {
    const s = this.current(), d = this.draft(), name = customerTagName(d.name);
    if (!s || this.busy()) return;
    if (!name) { this.error.set(`Enter a tag name of up to ${CUSTOMER_TAG_NAME_MAX} characters.`); return; }
    await this.run(async () => {
      if (d.id) await this.service.updateTag(s, d.id, name, d.kind); else await this.service.createTag(s, name, d.kind);
      this.reset();
    });
  }

  startDiscount(t: CustomerTagRow) {
    const d = t.discount;
    this.discountError.set(''); this.confirming.set(null);
    this.discount.set({ tag: t, kind: d?.kind ?? '', amount: d ? String(d.value / 100) : '', minimum: d?.minSubtotalMinor ? String(d.minSubtotalMinor / 100) : '' });
  }
  editDiscount(change: Partial<DiscountDraft>) { this.discount.update(d => d && { ...d, ...change }); this.discountError.set(''); }
  async saveDiscount() {
    const s = this.current(), d = this.discount();
    if (!s || !d || this.busy()) return;
    const read = readTagDiscount(d.kind, d.amount, d.minimum);
    if (typeof read === 'string') { this.discountError.set(read); return; }
    this.busy.set(true); this.discountError.set('');
    try { await this.service.setTagDiscount(s, d.tag.id, read); this.discount.set(null); await this.load(); }
    catch (e) { this.discountError.set(tagFailure(e)); }
    finally { this.busy.set(false); }
  }

  async remove(t: CustomerTagRow) {
    const s = this.current();
    if (!s || this.busy()) return;
    await this.run(async () => { await this.service.deleteTag(s, t.id); if (this.draft().id === t.id) this.reset(); this.confirming.set(null); });
  }

  async addSuggested() {
    const s = this.current();
    if (!s || this.busy()) return;
    await this.run(async () => {
      for (const t of SUGGESTED_CUSTOMER_TAGS) {
        try { await this.service.createTag(s, t.name, t.kind); }
        catch (e) { if (!(e instanceof HttpErrorResponse && e.status === 409)) throw e; }
      }
    });
  }

  private async run(work: () => Promise<void>) {
    this.busy.set(true); this.error.set('');
    try { await work(); }
    catch (e) { this.error.set(tagFailure(e)); }
    finally { this.busy.set(false); await this.load(); }
  }
}
