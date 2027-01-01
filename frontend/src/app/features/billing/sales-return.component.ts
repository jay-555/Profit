import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PermissionService } from '../../core/auth/permission.service';
import { Receipt, validReceipt } from '../orders/bill-receipt.component';
import { ReceiptPrinter } from '../ticket/bill-settle';
import { CreditNote, REFUND_WAYS, RETURN_NOTE_MAX, RETURN_REASONS, ReturnView, ReturnableLine, refundWay, returnReason } from './credit-note';

const REFUSED: Record<string, string> = {
  approval_required: 'A manager must approve this return.',
  approval_invalid: 'The manager ID or PIN is not right, or that person cannot approve returns.',
  approval_same_person: 'A different person must approve. You cannot approve your own return.',
  return_changed: 'This bill changed. Check the dishes and the refund, then try again.',
  return_not_paid: 'This bill is not paid yet, so there is nothing to give back.',
  return_too_late: 'This bill is too old. GST allows a credit note until 30 November after the financial year of the bill.',
  return_free: 'This was a free bill, so there is no money to give back.',
  return_nothing_left: 'Everything on this bill has already come back or was corrected.',
  return_exceeds_paid: 'The refund is more than the money received for this bill. Money still due cannot be given back.',
  returns_unavailable: 'Sales return is not switched on yet. It needs a database update.',
  bill_not_found: 'This bill was not found, or another bill took its place.',
};

/** The refund for the chosen dishes. The round-off goes back only when nothing is left on the bill, as on the server. */
export function returnTotal(view: ReturnView, picked: ReadonlyMap<string, number>): number {
  const dishes = view.lines.reduce((sum, l) => sum + (l.amounts[(picked.get(l.billLineId) ?? 0) - 1] ?? 0), 0);
  const all = view.lines.every(l => l.totalMinor === 0 || (l.returned + (picked.get(l.billLineId) ?? 0) === l.quantity));
  return dishes + (dishes && all ? view.roundingMinor : 0);
}

/** Dishes given back on one paid bill: which, why, how the money goes back, and a second person's approval. */
@Component({
  selector: 'app-sales-return',
  standalone: true,
  imports: [CurrencyPipe, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
@if (!hidden()) {
<section class="sr" aria-label="Sales return" [attr.aria-busy]="busy()">
  @if (heading()) { <h3>Sales return</h3> }
  @if (loading()) { <p role="status">Loading the bill…</p> }
  @if (view(); as v) {
    @if (saved(); as note) {
      <div class="sr-done" role="status" data-return-done>
        <strong>Give back {{ note.totalMinor / 100 | currency:'INR' }} by {{ refundWay(note.refundMethod) }}</strong>
        <span>Credit note {{ note.creditNoteNumber }} is saved.</span>
        @if (note.refundMethod !== 'cash') { <span>The app does not send this money. Refund it from your {{ refundWay(note.refundMethod) }} app or machine.</span> }
      </div>
    }
    @for (r of v.returns; track r.id) {
      <article class="sr-note" [attr.data-credit-note]="r.creditNoteNumber">
        <div><strong>{{ r.creditNoteNumber }}</strong><small>{{ r.createdAt | date:'dd MMM yyyy, h:mm a':'+0530' }} · {{ dishes(r) }}</small>
          <small>{{ returnReason(r.reasonCode) }}{{ r.note ? ': ' + r.note : '' }} · {{ refundWay(r.refundMethod) }}</small></div>
        <strong>{{ r.totalMinor / 100 | currency:'INR' }}</strong>
        <button type="button" class="sr-link" [disabled]="!receipt()" (click)="print(r)">Print credit note</button>
      </article>
    }
    @if (saved()) {
      <button type="button" class="sr-go" data-action="return-finish" (click)="finished.emit()">Done</button>
    } @else if (v.blocked) {
      <p role="status" data-return-blocked>{{ refused(v.blocked) }}</p>
    } @else if (canReturn()) {
      <p class="sr-lead">Paid {{ v.totalMinor / 100 | currency:'INR' }} on {{ v.issuedAt | date:'dd MMM, h:mm a':'+0530' }}. Choose what came back.</p>
      <ul class="sr-lines">
        @for (l of v.lines; track l.billLineId) {
          <li [class.off]="!l.amounts.length">
            <label><input type="checkbox" [checked]="picked().has(l.billLineId)" [disabled]="locked() || !l.amounts.length" (change)="toggle(l, $any($event.target).checked)" />
              <span>{{ l.quantity }} × {{ l.name }}@if (l.share) { <small>Your part of a shared dish</small> } @if (l.returned) { <small>{{ l.returned }} already returned</small> }</span></label>
            @if (picked().get(l.billLineId); as n) {
              @if (l.amounts.length > 1) {
                <span class="sr-step" role="group" [attr.aria-label]="'How many ' + l.name + ' came back'">
                  <button type="button" aria-label="One less" [disabled]="locked() || n === 1" (click)="set(l, n - 1)">−</button><output>{{ n }}</output>
                  <button type="button" aria-label="One more" [disabled]="locked() || n === l.amounts.length" (click)="set(l, n + 1)">+</button></span>
              }
            }
            <strong>{{ (l.amounts[(picked().get(l.billLineId) ?? l.amounts.length) - 1] ?? 0) / 100 | currency:'INR' }}</strong>
          </li>
        }
      </ul>
      <label class="sr-field">Reason
        <select data-return-reason [value]="reason()" [disabled]="locked()" (change)="reason.set($any($event.target).value)">
          <option value="">Choose a reason</option>
          @for (r of reasons; track r.code) { <option [value]="r.code" [selected]="reason() === r.code">{{ r.label }}</option> }
        </select></label>
      <label class="sr-field">Note{{ reason() === 'other' ? ' (required)' : ' (optional)' }}
        <input data-return-note autocomplete="off" [attr.maxlength]="noteMax" [value]="note()" [disabled]="locked()" (input)="note.set($any($event.target).value)" /></label>
      <div class="sr-field"><span id="sr-way">Give money back by</span>
        <div class="sr-ways" role="radiogroup" aria-labelledby="sr-way">
          @for (w of ways; track w.code) { <button type="button" role="radio" [attr.data-way]="w.code" [attr.aria-checked]="way() === w.code" [disabled]="locked()" (click)="way.set(w.code)">{{ w.label }}</button> }
        </div></div>
      <p class="sr-total"><span>Refund with tax</span><strong data-return-total>{{ total() / 100 | currency:'INR' }}</strong></p>
      @if (total() > v.refundableMinor) { <p class="sr-error" role="alert">{{ refused('return_exceeds_paid') }}</p> }
      <fieldset class="sr-approve"><legend>Approval by a manager other than you</legend>
        <label class="sr-field">Mobile number or employee ID <input data-approver type="text" autocomplete="off" maxlength="64" [value]="employeeId()" [disabled]="busy()" (input)="employeeId.set($any($event.target).value)" /></label>
        <label class="sr-field">PIN <input data-approver-pin class="pin-text" type="text" inputmode="numeric" autocomplete="off" data-1p-ignore data-lpignore="true" maxlength="6" [value]="pin()" [disabled]="busy()" (input)="pin.set($any($event.target).value)" /></label>
      </fieldset>
      <p class="sr-hint">A credit note is made. The bill is not edited, and stock is not added back.</p>
      <label class="sr-print"><input type="checkbox" data-print [checked]="printNote()" [disabled]="busy()" (change)="printNote.set($any($event.target).checked)" /> Print credit note</label>
      @if (error()) { <p class="sr-error" role="alert">{{ error() }}</p> }
      <button type="button" class="sr-go" data-action="return" [disabled]="busy() || !valid()" (click)="go()">{{ busy() ? 'Saving…' : 'Approve and refund ' + (total() / 100 | currency:'INR') }}</button>
    }
  } @else if (error()) {
    <p class="sr-error" role="alert">{{ error() }}</p><button type="button" class="sr-link" (click)="load()">Try again</button>
  }
</section>
}`,
  styles: [`
    .sr { display: grid; gap: 12px; } h3, p { margin: 0; }
    button { font: inherit; cursor: pointer; } button:disabled { opacity: .5; cursor: not-allowed; }
    small { display: block; color: var(--ink-secondary, #565B73); }
    .sr-lines { list-style: none; margin: 0; padding: 0; }
    .sr-lines li { display: flex; align-items: center; gap: 12px; min-height: 52px; border-top: 1px solid var(--border-hairline, #D9DCE8); }
    .sr-lines li.off { opacity: .55; }
    .sr-lines label { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; min-height: 44px; overflow-wrap: anywhere; }
    input[type=checkbox] { width: 20px; height: 20px; flex: none; accent-color: var(--accent-primary, #3B3FB0); }
    .sr-step { display: inline-flex; align-items: center; gap: 8px; }
    .sr-step button { width: 44px; height: 44px; border: 1px solid var(--border-strong, #8A90A6); border-radius: 10px; background: #fff; font-size: 1.1rem; }
    .sr-step output { min-width: 1.5ch; text-align: center; font-weight: 700; }
    .sr-field { display: grid; gap: 4px; font-size: .9rem; }
    .sr-field input, .sr-field select { box-sizing: border-box; width: 100%; min-height: 44px; padding: 0 12px; border: 1px solid var(--border-strong, #8A90A6); border-radius: 10px; background: #fff; font: inherit; }
    .sr-ways { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .sr-ways button { min-height: 44px; border: 1px solid var(--border-strong, #8A90A6); border-radius: 10px; background: #fff; font-weight: 600; }
    .sr-ways button[aria-checked='true'] { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; }
    .sr-total { display: flex; justify-content: space-between; align-items: baseline; } .sr-total strong { font-size: 1.5rem; }
    .sr-approve { display: grid; align-items: end; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px; margin: 0; min-width: 0; padding: 8px 12px 12px; border: 1px solid var(--border-hairline, #D9DCE8); border-radius: 10px; }
    .sr-hint { font-size: .85rem; color: var(--ink-secondary, #565B73); }
    .sr-print { display: flex; align-items: center; gap: 8px; min-height: 44px; }
    .sr-go { min-height: 56px; border: 0; border-radius: 12px; background: var(--accent-primary, #3B3FB0); color: #fff; font-size: 1.1rem; font-weight: 700; }
    .sr-link { justify-self: start; min-height: 44px; padding: 0; border: 0; background: none; color: var(--accent-ink, #2C2E80); text-decoration: underline; }
    .sr-error { color: var(--status-danger, #B3261E); }
    .sr-done { display: grid; gap: 4px; padding: 14px; border-radius: 12px; background: var(--status-success-tint, #E4F4EA); } .sr-done strong { font-size: 1.2rem; }
    .sr-note { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 8px 0; border-top: 1px solid var(--border-hairline, #D9DCE8); } .sr-note > div { flex: 1; min-width: 180px; }
  `],
})
export class SalesReturnComponent {
  readonly scope = input.required<{ tenantId: string; outletId: string }>();
  readonly billId = input.required<string>();
  /** Shown inside a page rather than a window: it has its own title, and stays away until the database update is in. */
  readonly heading = input(false);
  /** A return was saved. */
  readonly returned = output<CreditNote>();
  readonly finished = output<void>();

  private readonly http = inject(HttpClient);
  private readonly printer = inject(ReceiptPrinter);
  private readonly permissions = inject(PermissionService);
  readonly canReturn = computed(() => this.permissions.hasPermission('billing:checkout') && this.permissions.hasPermission('payments:collect'));
  readonly reasons = RETURN_REASONS; readonly ways = REFUND_WAYS; readonly noteMax = RETURN_NOTE_MAX;
  readonly returnReason = returnReason; readonly refundWay = refundWay;

  readonly view = signal<ReturnView | null>(null);
  readonly receipt = signal<Receipt | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly picked = signal<ReadonlyMap<string, number>>(new Map());
  readonly reason = signal('');
  readonly note = signal('');
  readonly way = signal('cash');
  readonly employeeId = signal('');
  readonly pin = signal('');
  readonly printNote = signal(true);
  readonly saved = signal<CreditNote | null>(null);
  private readonly unavailable = signal(false);
  /** The return sent without a clear answer. The next tap sends exactly the same one, so nothing is refunded twice. */
  private readonly pending = signal<Record<string, unknown> | null>(null);
  readonly locked = computed(() => this.busy() || !!this.pending());
  readonly hidden = computed(() => this.heading() && (this.unavailable() || (!this.canReturn() && !this.view()?.returns.length)));
  readonly total = computed(() => { const v = this.view(); return v ? returnTotal(v, this.picked()) : 0; });
  readonly valid = computed(() => this.total() > 0 && this.total() <= (this.view()?.refundableMinor ?? 0)
    && !!this.reason() && (this.reason() !== 'other' || !!this.note().trim()) && !!this.employeeId().trim() && /^[0-9]{6}$/.test(this.pin()));
  private generation = 0;

  constructor() {
    effect(() => { this.scope(); this.billId(); untracked(() => { this.reset(); void this.load(); }); });
  }

  refused(code: string) { return REFUSED[code] ?? 'The return was not saved. Check the details and try again.'; }
  dishes(r: CreditNote) { return r.lines.map(l => `${l.quantity} × ${l.name}`).join(', '); }
  toggle(l: ReturnableLine, on: boolean) { this.set(l, on ? l.amounts.length : 0); }
  set(l: ReturnableLine, count: number) {
    const next = new Map(this.picked());
    if (count > 0) next.set(l.billLineId, count); else next.delete(l.billLineId);
    this.picked.set(next); this.error.set('');
  }

  private url() { return environment.apiBaseUrl + '/tenants/current/billing/bills/' + encodeURIComponent(this.billId()); }
  private options() { return { headers: { 'X-Tenant-Id': this.scope().tenantId, 'X-Outlet-Id': this.scope().outletId } }; }
  private reset() {
    this.generation++;
    this.view.set(null); this.receipt.set(null); this.saved.set(null); this.pending.set(null); this.unavailable.set(false); this.clear();
  }
  private clear() { this.picked.set(new Map()); this.reason.set(''); this.note.set(''); this.employeeId.set(''); this.pin.set(''); this.error.set(''); this.busy.set(false); }

  async load() {
    const run = ++this.generation;
    this.loading.set(true); this.error.set('');
    try {
      const view = await firstValueFrom(this.http.get<ReturnView>(this.url() + '/returns', this.options()).pipe(timeout(15000)));
      if (run !== this.generation) return;
      if (!view || !Array.isArray(view.lines) || !Array.isArray(view.returns)) throw new Error('view');
      this.view.set(view); this.way.set(view.refundMethod);
      // The credit note prints the seller's details from the bill, and is ready before the tap.
      const receipt = await firstValueFrom(this.http.get<Receipt>(this.url() + '/receipt', this.options()).pipe(timeout(15000))).catch(() => null);
      if (run === this.generation && receipt && validReceipt(receipt, view.billId, view.totalMinor)) this.receipt.set(receipt);
    } catch (e) {
      if (run !== this.generation) return;
      const code = e instanceof HttpErrorResponse ? e.error?.code : null;
      this.unavailable.set(code === 'returns_unavailable');
      this.error.set(REFUSED[code] ?? 'The bill could not be loaded. Check the connection and try again.');
    } finally { if (run === this.generation) this.loading.set(false); }
  }

  async go() {
    const view = this.view();
    if (!view || this.busy() || !this.valid()) return;
    const ask = this.pending() ?? {
      operationId: crypto.randomUUID(), lines: [...this.picked()].map(([billLineId, quantity]) => ({ billLineId, quantity })),
      reasonCode: this.reason(), note: this.note().trim() || null, refundMethod: this.way(), expectedTotalMinor: this.total(),
    };
    const run = this.generation, body = { ...ask, approverEmployeeId: this.employeeId().trim(), approverPin: this.pin() };
    this.busy.set(true); this.error.set(''); this.pin.set('');
    const target = this.printNote() && this.receipt() ? this.printer.open() : null;
    try {
      const note = await firstValueFrom(this.http.post<CreditNote>(this.url() + '/returns', body, this.options()).pipe(timeout(20000)));
      const receipt = this.receipt();
      if (target && receipt) this.printer.printCreditNote(target, receipt, note);
      if (run !== this.generation) return;
      this.pending.set(null); this.clear(); this.saved.set(note);
      this.view.set({ ...view, returns: [...view.returns.filter(r => r.id !== note.id), note] });
      this.returned.emit(note);
    } catch (e) {
      this.printer.close(target);
      if (run !== this.generation) return;
      const status = e instanceof HttpErrorResponse ? e.status : 0;
      const code = e instanceof HttpErrorResponse ? e.error?.code : null;
      if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
        // A wrong PIN says nothing about a return that may already be saved, so an unanswered one stays as it was.
        if (status !== 403) this.pending.set(null);
        this.error.set(REFUSED[code] ?? 'The return was not saved. Check the details and try again.');
        if (status === 409) { const message = this.error(); this.picked.set(new Map()); await this.load(); if (this.view()) this.error.set(message); }
      } else if (status === 429) {
        this.error.set('Too many tries. Wait a minute, then try again.');
      } else {
        this.pending.set(ask);
        this.error.set('No answer yet, so the return may already be saved. Enter the PIN and tap again. It will not be refunded twice.');
      }
    } finally { if (run === this.generation || !this.pending()) this.busy.set(false); }
  }

  print(note: CreditNote) {
    const receipt = this.receipt(), target = receipt ? this.printer.open() : null;
    if (receipt && target) this.printer.printCreditNote(target, receipt, note);
  }
}
