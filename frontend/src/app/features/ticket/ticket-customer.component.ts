import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { CustomerCaptureMode, DiningCustomer, DiningCustomerFlags, DiningCustomerMatch, DiningCustomerScope, DiningCustomerTag, LiveTablesService } from '../../core/tenant/live-tables.service';
import { CustomerBusiness, readBusiness } from '../../core/tenant/customer-business';
import { GstDetailsFormComponent } from '../../shared/ui/gst-details-form.component';
import { ModalComponent } from '../../shared/ui/modal.component';

/** Last four digits only, so the number is not read out across the floor. */
export function maskPhone(phone: string): string {
  return '••••' + phone.replace(/\D/g, '').slice(-4);
}

/** Words for why a customer could not be found or saved. */
export function customerError(e: unknown, fallback: string): string {
  if (!(e instanceof HttpErrorResponse)) return fallback;
  if (e.status === 403) return 'You do not have permission to add customers.';
  if (e.status === 429) return 'Too many lookups. Wait a few seconds and try again.';
  if (e.status === 503) return 'Customer records are not set up on the server yet.';
  const detail = (e.error as { detail?: unknown } | null)?.detail;
  return (e.status === 400 || e.status === 404 || e.status === 409) && typeof detail === 'string' && detail ? detail : fallback;
}

const kinds = new Set(['general', 'vip', 'allergy']);
/** Keeps only well-formed tags and a one-line allergy note, so a bad reply cannot break the ticket. */
export function customerFlags(raw: DiningCustomerFlags | null | undefined): { tags: DiningCustomerTag[]; allergyNote: string | null; consent: boolean | null; business: CustomerBusiness | null } {
  const tags = Array.isArray(raw?.tags)
    ? raw!.tags.filter(t => !!t && typeof t.name === 'string' && !!t.name.trim() && kinds.has(t.kind)).slice(0, 10) : [];
  const note = typeof raw?.allergyNote === 'string' ? raw.allergyNote.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  return { tags, allergyNote: note || null, consent: typeof raw?.marketingConsent === 'boolean' ? raw.marketingConsent : null, business: readBusiness(raw?.business) };
}

type Lookup = { state: 'idle' } | { state: 'finding' } | { state: 'found'; match: DiningCustomerMatch } | { state: 'new' };

/**
 * The Customer button in the ticket header, next to Guests. Staff type a mobile number; a known customer is linked in one
 * tap and a new one is added with an optional name. Works for tables and takeaway, and locks once the bill is issued.
 */
@Component({
  selector: 'app-ticket-customer',
  standalone: true,
  imports: [ModalComponent, DatePipe, GstDetailsFormComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (mode() && mode() !== 'off') {
      <button type="button" class="tc-chip" [class.on]="!!customer()" [class.needed]="needed()" [disabled]="locked() && !customer()"
        (click)="openSheet()" [attr.aria-label]="chipLabel()">
        @if (customer(); as c) {
          <span class="tc-name">{{ c.name || 'Customer' }}</span><span class="tc-phone">{{ masked(c.phone) }}</span>
          @if (flags().allergyNote || hasAllergyTag()) { <span class="tc-tag" data-kind="allergy">Allergy</span> }
          @for (t of chipTags(); track t.name) { <span class="tc-tag" [attr.data-kind]="t.kind">{{ t.name }}</span> }
        } @else {
          + Customer@if (mode() === 'required_before_bill') { <span class="tc-req">needed for bill</span> }
        }
      </button>
    }

    <app-modal [open]="sheetOpen()" heading="Customer" (closed)="closeSheet()">
      <div class="tc-sheet">
        @if (customer() && !changing()) {
          <div class="tc-card" role="status">
            <strong>{{ customer()!.name || 'Name not saved' }}</strong>
            <span>{{ masked(customer()!.phone) }}</span>
            @if (flags().tags.length) { <span class="tc-tags">@for (t of flags().tags; track t.name) { <span class="tc-tag" [attr.data-kind]="t.kind">{{ t.name }}</span> }</span> }
          </div>
          @if (flags().allergyNote) { <p class="tc-allergy" role="note">Allergy: {{ flags().allergyNote }}</p> }
          @if (canManage() && flags().consent !== null) {
            <label class="tc-consent"><input type="checkbox" [checked]="flags().consent" [disabled]="consentBusy()" (change)="setConsent($any($event.target).checked)">
              Customer agrees to receive offers by SMS or WhatsApp</label>
          }
          @if (flags().business; as b) {
            @if (editingBusiness()) {
              <app-gst-details-form [value]="b" [busy]="busy()" [error]="businessError()" (saved)="saveBusiness($event)" (cancelled)="editingBusiness.set(false)" />
            } @else {
              @if (b.gstin) { <div class="tc-card"><strong>{{ b.name }}</strong><span>GSTIN {{ b.gstin }}</span><span>{{ b.address }}</span></div> }
              @if (canManage() && !locked()) {
                <button type="button" class="tc-gst" (click)="startBusiness()">{{ b.gstin ? 'Edit GST details' : '+ GSTIN for a business bill' }}</button>
              }
            }
          }
          @if (locked()) {
            <p class="tc-muted">The bill is issued, so the customer can no longer change.</p>
          }
        } @else {
          <label class="tc-field">Mobile number
            <input type="tel" inputmode="tel" autocomplete="off" maxlength="40" placeholder="10-digit mobile"
              [value]="phone()" [disabled]="busy()" [attr.aria-invalid]="phone().trim() && !validPhone() ? 'true' : null"
              (input)="changePhone($any($event.target).value)" />
          </label>
          <p class="tc-muted">Used for this bill and the customer's visit history.</p>
          @if (phone().trim() && !validPhone()) { <p class="tc-muted">Enter a valid mobile number.</p> }
          @switch (lookup().state) {
            @case ('finding') { <p class="tc-muted" role="status">Finding customer…</p> }
            @case ('found') {
              <div class="tc-card" role="status">
                <strong>{{ foundMatch()?.name || 'Name not saved' }}</strong>
                <span>
                  {{ foundMatch()?.visits ?? 0 }} {{ (foundMatch()?.visits ?? 0) === 1 ? 'visit' : 'visits' }}
                  @if (foundMatch()?.lastVisitAt) { · last {{ foundMatch()!.lastVisitAt | date: 'd MMM' }} }
                </span>
                @if (foundFlags().tags.length) { <span class="tc-tags">@for (t of foundFlags().tags; track t.name) { <span class="tc-tag" [attr.data-kind]="t.kind">{{ t.name }}</span> }</span> }
              </div>
              @if (foundFlags().allergyNote) { <p class="tc-allergy" role="note">Allergy: {{ foundFlags().allergyNote }}</p> }
            }
            @case ('new') {
              <p class="tc-muted">New customer.</p>
              <label class="tc-field">Name (optional)
                <input autocomplete="off" maxlength="120" [value]="name()" [disabled]="busy()" (input)="name.set($any($event.target).value)" />
              </label>
            }
          }
        }
        @if (error()) { <p class="tc-error" role="alert">{{ error() }}</p> }
      </div>
      <div modal-actions class="tc-actions">
        @if (customer() && !changing()) {
          @if (editingBusiness()) {
            <!-- The GST form has its own Save and Cancel. -->
          } @else if (!locked() && canManage()) {
            <button type="button" [disabled]="busy()" (click)="remove()">Remove</button>
            <button type="button" class="tc-primary" [disabled]="busy()" (click)="startChange()">Change</button>
          } @else {
            <button type="button" (click)="closeSheet()">Close</button>
          }
        } @else {
          <button type="button" [disabled]="busy()" (click)="closeSheet()">Cancel</button>
          @if (lookup().state === 'found' || lookup().state === 'new') {
            <button type="button" class="tc-primary" [disabled]="busy() || !normalized()" (click)="save()">
              {{ busy() ? 'Saving…' : lookup().state === 'found' ? 'Link' : 'Add and link' }}
            </button>
          }
        }
      </div>
    </app-modal>
  `,
  styles: [`
    :host { display: contents; }
    .tc-chip { min-height: 34px; display: inline-flex; align-items: center; gap: 6px; padding: 0 12px; border: 1px dashed var(--border-strong);
      border-radius: 999px; background: #fff; font: inherit; font-size: .85rem; color: var(--accent-ink, #2C2E80); cursor: pointer; max-width: 260px; }
    .tc-chip.on { border-style: solid; color: var(--ink-primary); }
    .tc-chip.needed { border-color: var(--status-warning-ink, #8A5A00); }
    .tc-chip:disabled { opacity: .55; cursor: not-allowed; }
    .tc-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tc-phone, .tc-req { color: var(--ink-tertiary, #5E6480); font-variant-numeric: tabular-nums; }
    .tc-req { font-size: .75rem; }
    .tc-sheet { display: flex; flex-direction: column; gap: 10px; min-width: min(360px, 80vw); }
    .tc-field { display: flex; flex-direction: column; gap: 4px; font-size: .85rem; }
    .tc-field input { min-height: 44px; padding: 0 12px; border: 1px solid var(--border-strong); border-radius: 10px; font: inherit; }
    .tc-card { display: grid; gap: 2px; padding: 10px 12px; border: 1px solid var(--border-hairline, #E3E5EE); border-radius: 10px; overflow-wrap: anywhere; }
    .tc-card span, .tc-muted { color: var(--ink-tertiary, #5E6480); font-size: .85rem; margin: 0; }
    .tc-tag { font-size: .72rem; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: var(--bg-muted); color: var(--ink-primary); }
    .tc-tag[data-kind=vip] { background: var(--accent-tint); color: var(--accent-ink); }
    .tc-tag[data-kind=allergy] { background: var(--status-warning-bg); color: var(--status-warning-ink); }
    .tc-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
    .tc-allergy { margin: 0; padding: 8px 10px; border-radius: 8px; background: var(--status-warning-bg); color: var(--status-warning-ink); font-weight: 600; }
    .tc-consent { display: flex; align-items: center; gap: 8px; min-height: 44px; font-size: .9rem; }
    .tc-consent input { width: 20px; height: 20px; }
    .tc-gst { align-self: flex-start; min-height: 44px; padding: 0 14px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; cursor: pointer; }
    .tc-error { margin: 0; padding: 8px 10px; border-radius: 8px; background: var(--status-danger-bg); color: var(--status-danger-ink); }
    .tc-actions { display: flex; gap: 8px; justify-content: flex-end; }
    .tc-actions button { min-height: 44px; padding: 0 16px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; cursor: pointer; }
    .tc-actions .tc-primary { background: var(--accent-primary, #3B3FB0); border-color: var(--accent-primary, #3B3FB0); color: #fff; }
  `],
})
export class TicketCustomerComponent {
  private readonly api = inject(LiveTablesService);
  readonly scope = input.required<DiningCustomerScope>();
  /** Empty on a new order: the customer is then only chosen here, and the order screen saves it after the first KOT. */
  readonly sessionId = input.required<string>();
  readonly draft = input<DiningCustomer | null>(null);
  /** True once the bill is issued or the session is closed. */
  readonly locked = input(false);
  readonly canManage = input(false);
  readonly changed = output<DiningCustomer | null>();
  /** The linked customer's allergy note, whenever it is read or the customer changes. */
  readonly allergy = output<string | null>();
  readonly flags = signal(customerFlags(null));

  readonly mode = signal<CustomerCaptureMode | null>(null);
  readonly customer = signal<DiningCustomer | null>(null);
  readonly sheetOpen = signal(false);
  readonly changing = signal(false);
  readonly phone = signal('');
  readonly name = signal('');
  readonly lookup = signal<Lookup>({ state: 'idle' });
  readonly busy = signal(false);
  readonly consentBusy = signal(false);
  readonly error = signal('');
  readonly editingBusiness = signal(false);
  readonly businessError = signal('');

  readonly validPhone = computed(() => normalizeDiningCustomer(this.phone(), '')?.phone ?? null);
  readonly normalized = computed(() => normalizeDiningCustomer(this.phone(), this.lookup().state === 'new' ? this.name() : ''));
  readonly foundMatch = computed(() => { const l = this.lookup(); return l.state === 'found' ? l.match : null; });
  readonly foundFlags = computed(() => customerFlags(this.foundMatch()));
  readonly hasAllergyTag = computed(() => this.flags().tags.some(t => t.kind === 'allergy'));
  /** The chip shows VIP tags by name; allergy shows as one badge and other tags stay in the sheet, so the header stays short. */
  readonly chipTags = computed(() => this.flags().tags.filter(t => t.kind === 'vip').slice(0, 2));
  readonly needed = computed(() => this.mode() === 'required_before_bill' && !this.customer());
  readonly chipLabel = computed(() => {
    const c = this.customer();
    return c ? `Customer ${c.name ?? ''} ${this.masked(c.phone)}. Open to change.` : 'Add customer';
  });
  readonly masked = maskPhone;

  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private alive = true;

  constructor() {
    effect(() => {
      const scope = this.scope(), session = this.sessionId();
      untracked(() => void this.load(scope, session));
    });
    // A held order that is resumed, or cleared, changes who is on the new order.
    effect(() => {
      const draft = this.draft();
      untracked(() => { if (!this.sessionId() && this.customer()?.phone !== draft?.phone) { this.customer.set(draft); this.flags.set(customerFlags(null)); } });
    });
    inject(DestroyRef).onDestroy(() => { this.alive = false; this.cancelLookup(); });
  }

  /** Reads the outlet rule and the session's customer. Staff without customer access simply see no button. */
  async load(scope = this.scope(), session = this.sessionId()) {
    try {
      const [capture, current] = await Promise.all([
        firstValueFrom(this.api.customerCapture(scope).pipe(timeout(15000))),
        session ? firstValueFrom(this.api.readSessionCustomer(scope, session).pipe(timeout(15000))) : Promise.resolve(null),
      ]);
      if (!this.alive || scope !== this.scope() || session !== this.sessionId()) return;
      this.mode.set(capture?.mode ?? 'optional');
      if (!session) { this.customer.set(this.draft()); return; }
      this.customer.set(current?.customer ?? null);
      this.setFlags(current?.customer ? customerFlags(current) : customerFlags(null));
    } catch (e) {
      if (!this.alive) return;
      // 403: no customer access. 404: no open session. 503: older server. In each case the ticket works as before.
      this.mode.set(null);
      this.customer.set(null);
      this.setFlags(customerFlags(null));
    }
  }

  openSheet() {
    this.resetEntry();
    this.changing.set(!this.customer());
    this.sheetOpen.set(true);
  }
  closeSheet() {
    if (this.busy()) return;
    this.cancelLookup();
    this.sheetOpen.set(false);
  }
  startChange() { this.resetEntry(); this.changing.set(true); }

  changePhone(value: string) {
    this.cancelLookup();
    this.phone.set(value);
    this.name.set('');
    this.error.set('');
    this.lookup.set({ state: 'idle' });
    const phone = this.validPhone();
    if (!phone) return;
    const generation = this.generation;
    this.lookup.set({ state: 'finding' });
    this.timer = setTimeout(() => void this.find(phone, generation), 300);
  }

  private async find(phone: string, generation: number) {
    this.timer = undefined;
    try {
      const result = await firstValueFrom(this.api.findCustomer(this.scope(), phone).pipe(timeout(15000)));
      if (!this.alive || generation !== this.generation) return;
      this.lookup.set(result?.customer ? { state: 'found', match: result.customer } : { state: 'new' });
    } catch (e) {
      if (!this.alive || generation !== this.generation) return;
      this.lookup.set({ state: 'idle' });
      this.error.set(customerError(e, 'Could not look up this number. Try again.'));
    }
  }

  async save() {
    const customer = this.normalized();
    if (!customer || this.busy()) return;
    if (!this.sessionId()) {
      const chosen = { phone: customer.phone, name: customer.name ?? this.foundMatch()?.name ?? null };
      this.setFlags({ ...this.foundFlags(), consent: null, business: null });
      this.customer.set(chosen);
      this.changed.emit(chosen);
      this.closeSheet();
      return;
    }
    this.busy.set(true); this.error.set('');
    try {
      await firstValueFrom(this.api.attachCustomer(this.scope(), this.sessionId(), customer).pipe(timeout(15000)));
      if (!this.alive) return;
      const saved = { phone: customer.phone, name: customer.name ?? this.foundMatch()?.name ?? null };
      this.setFlags(this.foundFlags());
      this.customer.set(saved);
      this.changed.emit(saved);
      this.busy.set(false);
      this.closeSheet();
      void this.refreshFlags(saved.phone);
    } catch (e) {
      if (!this.alive) return;
      this.busy.set(false);
      this.error.set(customerError(e, 'Could not save the customer. Try again.'));
    }
  }

  async remove() {
    if (this.busy()) return;
    if (!this.sessionId()) {
      this.customer.set(null);
      this.setFlags(customerFlags(null));
      this.changed.emit(null);
      this.closeSheet();
      return;
    }
    this.busy.set(true); this.error.set('');
    try {
      await firstValueFrom(this.api.detachCustomer(this.scope(), this.sessionId()).pipe(timeout(15000)));
      if (!this.alive) return;
      this.customer.set(null);
      this.setFlags(customerFlags(null));
      this.changed.emit(null);
      this.busy.set(false);
      this.closeSheet();
    } catch (e) {
      if (!this.alive) return;
      this.busy.set(false);
      this.error.set(customerError(e, 'Could not remove the customer. Try again.'));
    }
  }

  /** Records the customer's answer right away; the server logs who recorded it. */
  async setConsent(consent: boolean) {
    if (this.consentBusy()) return;
    this.consentBusy.set(true); this.error.set('');
    try {
      await firstValueFrom(this.api.setCustomerConsent(this.scope(), this.sessionId(), consent).pipe(timeout(15000)));
      if (this.alive) this.flags.update(f => ({ ...f, consent }));
    } catch (e) {
      if (this.alive) this.error.set(customerError(e, 'Could not save the customer\'s answer. Try again.'));
    } finally { if (this.alive) this.consentBusy.set(false); }
  }

  startBusiness() { this.businessError.set(''); this.editingBusiness.set(true); }
  /** Saves the business on the customer, so this bill and their later ones print it. */
  async saveBusiness(business: CustomerBusiness) {
    if (this.busy()) return;
    this.busy.set(true); this.businessError.set('');
    try {
      await firstValueFrom(this.api.setCustomerBusiness(this.scope(), this.sessionId(), business).pipe(timeout(15000)));
      if (!this.alive) return;
      this.flags.update(f => ({ ...f, business }));
      this.editingBusiness.set(false);
    } catch (e) {
      if (this.alive) this.businessError.set(customerError(e, 'Could not save the GST details. Try again.'));
    } finally { if (this.alive) this.busy.set(false); }
  }

  /** Reads the linked customer's tags, allergy note and consent after a link, if they are still the one on the table. */
  private async refreshFlags(phone: string) {
    const scope = this.scope(), session = this.sessionId();
    try {
      const current = await firstValueFrom(this.api.readSessionCustomer(scope, session).pipe(timeout(15000)));
      if (this.alive && scope === this.scope() && session === this.sessionId() && current?.customer?.phone === phone && this.customer()?.phone === phone)
        this.setFlags(customerFlags(current));
    } catch { /* the chip keeps what the lookup showed */ }
  }

  private setFlags(flags: ReturnType<typeof customerFlags>) {
    this.flags.set(flags);
    this.allergy.emit(flags.allergyNote);
  }

  private resetEntry() {
    this.cancelLookup();
    this.phone.set(''); this.name.set(''); this.error.set('');
    this.editingBusiness.set(false); this.businessError.set('');
    this.lookup.set({ state: 'idle' });
  }
  private cancelLookup() {
    this.generation++;
    if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined; }
  }
}
