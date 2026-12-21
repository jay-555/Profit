import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import {
  CUSTOMER_TAG_KINDS, CUSTOMER_TAG_NAME_MAX, CustomerScope, CustomerTagKind, CustomerTagRow, CustomersService,
  SUGGESTED_CUSTOMER_TAGS, customerTagName, validCustomerTags
} from '../../core/tenant/customers.service';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { customerFailure } from './customers.component';

interface Draft { id: string | null; name: string; kind: CustomerTagKind }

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
        <span>{{ t.customers }} {{ t.customers === 1 ? 'customer' : 'customers' }}</span>
        <span class="book-actions">
          @if (confirming() === t.id) {
            <button type="button" class="danger" [disabled]="busy()" (click)="remove(t)" [attr.aria-label]="'Confirm delete ' + t.name">{{ t.customers ? 'Delete and untag ' + t.customers : 'Confirm delete' }}</button>
            <button type="button" [disabled]="busy()" (click)="confirming.set(null)">Keep</button>
          } @else {
            <button type="button" [disabled]="busy()" (click)="startEdit(t)">Edit</button>
            <button type="button" [disabled]="busy()" (click)="confirming.set(t.id)">Delete</button>
          }
        </span>
      </div>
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
  reset() { this.draft.set({ id: null, name: '', kind: 'general' }); this.error.set(''); this.confirming.set(null); }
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
