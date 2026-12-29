import { CurrencyPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PaymentPreferences } from '../../core/tenant/payment-preferences.service';
import { BillRulesService } from '../../core/tenant/bill-rules.service';
import { CashDesk, rupeesToMinor } from './bill-settle';
import { NOTE_MAX, PayMethod, enabledPayMethods, tipMinorOf, tipsOffered } from './digital-pay';

/** How staff expect to be paid, chosen on the order screen and carried into Settle & Save. It takes no money by itself. */
export interface PayChoice { method: PayMethod; received: string; /** Rupees on top of the bill. */ tip?: string; /** What an Other payment is. */ note?: string; }

export interface QuoteLine { menuItemId: string | null; unitMinor: number; quantity: number; }
interface Quote { subtotalMinor: number; taxMinor: number; roundingMinor: number; totalMinor: number; }

/**
 * The billing section of the order panel: the total with tax, the way the guest will pay and the change to return.
 * The total comes from a server question that saves nothing. When it cannot be answered the total before tax is shown and said so.
 */
@Component({
  selector: 'app-bill-summary',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bs-top">
      <small aria-live="polite">
        @if (quote(); as q) {
          Items {{ q.subtotalMinor / 100 | currency:'INR' }} · Tax {{ q.taxMinor / 100 | currency:'INR' }}@if (q.roundingMinor) { · Round off {{ q.roundingMinor / 100 | currency:'INR' }} }
        } @else if (failed()) { Before tax. Tax is added on the bill. } @else { Working out tax… }
      </small>
      <div class="bs-total tk-total"><span>Total</span><strong>{{ totalMinor() / 100 | currency:'INR' }}</strong></div>
    </div>
    @if (!totalOnly()) {
    <div class="bs-methods" role="radiogroup" aria-label="Payment type">
      @for (m of methods(); track m) {
        <label [class.on]="choice().method === m">
          <input type="radio" name="bs-method" [value]="m" [checked]="choice().method === m" (change)="pick(m)" />{{ label(m) }}
        </label>
      }
    </div>
    <div class="bs-row">
      @if (choice().method === 'cash') {
        <label class="bs-cash">Cash received
          <input inputmode="decimal" autocomplete="off" maxlength="10" placeholder="Exact" [value]="choice().received" (input)="receive($any($event.target).value)" />
        </label>
      }
      @if (choice().method === 'other') {
        <label class="bs-cash bs-note">What is it?
          <input autocomplete="off" [attr.maxlength]="noteMax" placeholder="Paytm wallet, voucher" [value]="choice().note ?? ''" (input)="describe($any($event.target).value)" />
        </label>
      }
      @if (tips() && choice().method !== 'due') {
        <label class="bs-cash">Tip
          <input class="bs-tip" inputmode="decimal" autocomplete="off" maxlength="9" placeholder="None" [value]="choice().tip ?? ''" (input)="tipTyped($any($event.target).value)" />
        </label>
      }
      @if (choice().method === 'cash') {
        @if (change() !== null) {
          <span class="bs-change" role="status">{{ change()! < 0 ? 'Short by' : 'Return' }} <strong>{{ (change()! < 0 ? -change()! : change()!) / 100 | currency:'INR' }}</strong></span>
        }
      }
      @if (choice().method !== 'cash' && tipMinor()) {
        <span class="bs-change" role="status">Charge <strong>{{ (totalMinor() + tipMinor()!) / 100 | currency:'INR' }}</strong></span>
      }
      <label class="bs-print"><input type="checkbox" [checked]="print()" (change)="setPrint($any($event.target).checked)" />Print receipt</label>
    </div>
    }
  `,
  styles: [`
    :host { display: grid; gap: 6px; padding: 8px 10px; border-radius: 10px; background: var(--ink-primary, #171933); color: #fff; }
    .bs-top { display: grid; gap: 2px; }
    small { opacity: .8; }
    .bs-total { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
    .bs-total strong { font-size: 1.5rem; font-variant-numeric: tabular-nums; }
    .bs-methods { display: flex; flex-wrap: wrap; gap: 4px; }
    .bs-methods label { flex: 1 1 0; min-width: 64px; min-height: 40px; display: flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid rgb(255 255 255 / 30%); border-radius: 8px; font-weight: 600; cursor: pointer; }
    .bs-methods label.on { background: #fff; color: var(--ink-primary, #171933); }
    .bs-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; font-size: .85rem; }
    .bs-cash { display: flex; align-items: center; gap: 6px; }
    .bs-cash input { width: 90px; min-height: 36px; padding: 0 8px; border: 0; border-radius: 8px; font: inherit; text-align: right; }
    .bs-cash .bs-tip { width: 64px; }
    .bs-note { flex: 1 1 100%; } .bs-note input { flex: 1; min-width: 0; text-align: left; }
    .bs-print { display: flex; align-items: center; gap: 6px; min-height: 36px; margin-left: auto; }
    /* Beside the dishes on a computer: a little shorter, with cash, tip and print on one line. */
    @media (min-width: 900px) {
      :host { gap: 4px; padding: 6px 10px; }
      .bs-methods label { min-height: 36px; }
      .bs-row { gap: 4px 8px; }
      .bs-cash input { width: 76px; min-height: 32px; } .bs-cash .bs-tip { width: 54px; }
      .bs-print { min-height: 32px; }
    }
  `],
})
export class BillSummaryComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly rules = inject(BillRulesService);

  readonly outletId = input.required<string>();
  readonly tenantId = input.required<string>();
  /** The running order, or '' before the first KOT. */
  readonly sessionId = input('');
  /** Dishes on the screen that are not sent yet. */
  readonly lines = input<readonly QuoteLine[]>([]);
  /** The screen's own total before tax, shown until the server answers or when it cannot. */
  readonly beforeTaxMinor = input(0);
  /** Changes whenever the running order does, so the total is asked for again. */
  readonly revision = input('');
  /** Nothing can be paid yet, so only the total is shown. */
  readonly totalOnly = input(false);
  readonly choice = model<PayChoice>({ method: 'cash', received: '' });

  private readonly answer = signal<{ key: string; quote: Quote | null } | null>(null);
  private readonly key = computed(() => JSON.stringify([this.tenantId(), this.outletId(), this.sessionId(), this.lines(), this.revision()]));
  private readonly empty = computed(() => !this.sessionId() && !this.lines().length);
  /** Only an answer about what is on the screen now is shown; an older one never stands in for it. */
  readonly quote = computed<Quote | null>(() => this.empty() ? { subtotalMinor: 0, taxMinor: 0, roundingMinor: 0, totalMinor: 0 }
    : this.answer()?.key === this.key() ? this.answer()!.quote : null);
  readonly failed = computed(() => !this.empty() && this.answer()?.key === this.key() && !this.answer()!.quote);
  readonly totalMinor = computed(() => this.quote()?.totalMinor ?? this.beforeTaxMinor());

  private readonly prefs = signal<PaymentPreferences | null>(null);
  private readonly dues = signal(false);
  readonly methods = computed(() => enabledPayMethods(this.prefs(), this.dues()));
  readonly noteMax = NOTE_MAX;
  readonly tips = computed(() => tipsOffered(this.prefs()));
  /** The tip in paise, or null when what was typed is not an amount. */
  readonly tipMinor = computed(() => this.choice().method === 'due' ? 0 : tipMinorOf(this.choice().tip));
  readonly change = computed(() => {
    const cash = this.choice().received.trim() ? rupeesToMinor(this.choice().received) : null;
    return cash === null || !this.quote() || !this.totalMinor() ? null : cash - this.totalMinor() - (this.tipMinor() ?? 0);
  });
  private readonly desk = new CashDesk();
  readonly print = this.desk.printOnSettle;

  constructor() {
    effect(onCleanup => {
      const key = this.key();
      if (this.empty()) return;
      // A short wait, so a run of taps on dishes asks once.
      const timer = setTimeout(() => untracked(() => void this.ask(key)), 250);
      onCleanup(() => clearTimeout(timer));
    });
  }

  ngOnInit() { void this.loadMethods(); }

  private get headers() { return { 'X-Tenant-Id': this.tenantId(), 'X-Outlet-Id': this.outletId() }; }

  private async ask(key: string) {
    let quote: Quote | null = null;
    try {
      const body = { sessionId: this.sessionId() || null, lines: this.lines() };
      const r = await firstValueFrom(this.http.post<Quote>(environment.apiBaseUrl + '/tenants/current/billing/quote', body, { headers: this.headers }).pipe(timeout(10000)));
      if (r && [r.subtotalMinor, r.taxMinor, r.roundingMinor, r.totalMinor].every(Number.isSafeInteger)) quote = r;
    } catch { /* the total before tax is shown instead */ }
    if (key === this.key()) this.answer.set({ key, quote });
  }

  private async loadMethods() {
    try {
      const p = await firstValueFrom(this.http.get<PaymentPreferences>(environment.apiBaseUrl + '/tenants/current/payment-preferences/collection', { headers: this.headers }).pipe(timeout(15000)));
      if (p && [p.cash, p.upi, p.debitCard, p.creditCard].every(v => typeof v === 'boolean')) this.prefs.set(p);
    } catch { /* cash is offered; Settle & Save checks again */ }
    try { this.dues.set((await this.rules.get())?.duesEnabled === true); } catch { /* no Due button */ }
  }

  label(m: PayMethod) { return m === 'cash' ? 'Cash' : m === 'upi' ? 'UPI' : m === 'card' ? 'Card' : m === 'other' ? 'Other' : 'Due'; }
  pick(method: PayMethod) { this.choice.update(c => ({ ...c, method })); }
  receive(received: string) { this.choice.update(c => ({ ...c, received })); }
  tipTyped(tip: string) { this.choice.update(c => ({ ...c, tip })); }
  describe(note: string) { this.choice.update(c => ({ ...c, note })); }
  setPrint(on: boolean) { this.desk.setPrintOnSettle(on); }
}
