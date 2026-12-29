import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, input, output, signal } from '@angular/core';
import { quickNotes, rupeesToMinor } from './bill-settle';
import { NOTE_MAX, PayMethod, payNote, tipMinorOf } from './digital-pay';

/** One tap on a payment type for the whole amount. `receivedMinor` is the cash handed over; null means exact. The tip is on top. */
export type QuickPayment = { tipMinor?: number } & (
  | { method: 'cash'; receivedMinor: number | null }
  | { method: 'upi' | 'due' }
  | { method: 'other'; note: string }
  | { method: 'card'; card: 'debit_card' | 'credit_card' });

/** The large payment buttons of the quick bill window. It only asks; the bill screen that holds it records and settles. */
@Component({
  selector: 'app-quick-settle',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (pickingCard()) {
      <div class="qs-methods" role="group" aria-label="Card type">
        <button type="button" data-pay="debit_card" [disabled]="busy()" (click)="payCard('debit_card')">Debit card</button>
        <button type="button" data-pay="credit_card" [disabled]="busy()" (click)="payCard('credit_card')">Credit card</button>
      </div>
      <button type="button" class="qs-back" [disabled]="busy()" (click)="pickingCard.set(false)">Back to payment types</button>
    } @else if (namingOther()) {
      <label class="qs-field">What is it?
        <input data-other-note autocomplete="off" [attr.maxlength]="noteMax" placeholder="Paytm wallet, meal card, voucher" [value]="note()" [disabled]="busy()"
          (input)="note.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); payOther()" />
      </label>
      <p class="qs-change">This name is printed on the receipt and shown at shift close.</p>
      <div class="qs-methods qs-one">
        <button type="button" data-pay="other-confirm" [disabled]="busy() || !validNote()" (click)="payOther()">Take {{ chargeMinor() / 100 | currency:'INR' }}</button>
      </div>
      <button type="button" class="qs-back" [disabled]="busy()" (click)="namingOther.set(false)">Back to payment types</button>
    } @else {
      @if (tips()) {
        <label class="qs-field">Tip (₹, optional)
          <input data-tip inputmode="decimal" autocomplete="off" maxlength="9" placeholder="No tip" [value]="tip()" [disabled]="busy()" (input)="tip.set($any($event.target).value)" />
        </label>
        @if (tipMinor() === null) { <p class="qs-short" role="alert">Enter the tip as an amount, such as 50.</p> }
        @else if (tipMinor()) { <p class="qs-change" role="status">To take with the tip <strong>{{ chargeMinor() / 100 | currency:'INR' }}</strong></p> }
      }
      @if (methods().includes('cash')) {
        <div class="qs-cash">
          <label>Cash received (₹)
            <input data-received inputmode="decimal" autocomplete="off" placeholder="Exact amount" [value]="received()" [disabled]="busy()"
              (input)="received.set($any($event.target).value)" />
          </label>
          @for (note of notes(); track note) {
            <button type="button" [attr.data-note]="note" [disabled]="busy()" (click)="received.set('' + note / 100)">{{ note / 100 | currency:'INR':'symbol':'1.0-0' }}</button>
          }
        </div>
        @if (cashProblem(); as problem) { <p class="qs-short" role="alert">{{ problem }}</p> }
        @else if (changeMinor(); as change) { <p class="qs-change" role="status">Change to return <strong>{{ change / 100 | currency:'INR' }}</strong></p> }
      }
      <div class="qs-methods" role="group" aria-label="Take the full amount by">
        @for (m of methods(); track m) {
          <button type="button" [attr.data-pay]="m" [class.qs-chosen]="startMethod() === m" [disabled]="busy() || (m !== 'due' && tipMinor() === null) || (m === 'cash' && !!cashProblem())" (click)="choose(m)">{{ label(m) }}</button>
        }
      </div>
    }
    <label class="qs-print"><input type="checkbox" data-print [checked]="printReceipt()" [disabled]="busy()" (change)="printReceiptChange.emit($any($event.target).checked)" /> Print receipt</label>
  `,
  styles: [`
    :host { display: grid; gap: 12px; }
    button { font: inherit; cursor: pointer; } button:disabled { opacity: .5; cursor: not-allowed; }
    .qs-methods { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .qs-methods button { min-height: 64px; border: 1px solid var(--accent-primary, #3B3FB0); border-radius: 12px; background: var(--accent-primary, #3B3FB0); color: #fff; font-size: 1.1rem; font-weight: 700; }
    .qs-methods [data-pay="due"] { background: #fff; color: var(--accent-ink, #2C2E80); }
    .qs-methods .qs-chosen { outline: 3px solid var(--ink-primary, #171933); outline-offset: 2px; }
    .qs-cash { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
    .qs-one { grid-template-columns: minmax(0, 1fr); }
    .qs-cash label, .qs-field { display: grid; gap: 4px; flex: 1 1 140px; font-size: .9rem; }
    .qs-cash input, .qs-field input { box-sizing: border-box; width: 100%; min-height: 44px; padding: 0 12px; border: 1px solid var(--border-strong, #8A90A6); border-radius: 10px; font: inherit; }
    .qs-cash button { min-height: 44px; padding: 0 12px; border: 1px solid var(--border-hairline, #D9DCE8); border-radius: 10px; background: #fff; }
    .qs-change, .qs-short { margin: 0; } .qs-change strong { font-size: 1.2rem; }
    .qs-short { color: var(--status-danger-ink, #A3182B); }
    .qs-print { display: flex; align-items: center; gap: 8px; min-height: 44px; }
    .qs-back { justify-self: start; min-height: 44px; padding: 0; border: 0; background: none; color: var(--accent-ink, #2C2E80); text-decoration: underline; }
  `],
})
export class QuickSettleComponent implements OnInit {
  readonly amountMinor = input.required<number>();
  readonly methods = input.required<PayMethod[]>();
  readonly debit = input(false);
  readonly credit = input(false);
  readonly busy = input(false);
  readonly printReceipt = input(true);
  readonly printReceiptChange = output<boolean>();
  readonly pay = output<QuickPayment>();

  /** What staff already chose on the order screen: shown as chosen, and never paid without a tap. */
  readonly startMethod = input<PayMethod | null>(null);
  readonly startReceived = input('');
  readonly received = signal('');
  readonly pickingCard = signal(false);
  /** Offer a tip on top of the bill. */
  readonly tips = input(false);
  readonly startTip = input('');
  readonly startNote = input('');
  readonly tip = signal('');
  readonly note = signal('');
  readonly namingOther = signal(false);
  readonly noteMax = NOTE_MAX;
  readonly tipMinor = computed(() => this.tips() ? tipMinorOf(this.tip()) : 0);
  readonly chargeMinor = computed(() => this.amountMinor() + (this.tipMinor() ?? 0));
  readonly validNote = computed(() => payNote(this.note()));
  readonly notes = computed(() => quickNotes(this.chargeMinor()));
  private readonly receivedMinor = computed(() => this.received().trim() ? rupeesToMinor(this.received()) : null);
  readonly cashProblem = computed(() => {
    if (!this.received().trim()) return '';
    const cash = this.receivedMinor();
    if (cash === null) return 'Enter the cash as an amount, such as 1000.';
    if (cash < this.amountMinor()) return 'This is less than the bill. For a part payment, open More options.';
    return cash < this.chargeMinor() ? 'This does not cover the bill and the tip.' : '';
  });
  readonly changeMinor = computed(() => {
    const cash = this.receivedMinor();
    return cash === null ? 0 : Math.max(0, cash - this.chargeMinor());
  });

  ngOnInit() {
    if (this.startMethod() === 'cash') this.received.set(this.startReceived());
    this.tip.set(this.startTip());
    this.note.set(this.startNote());
    // Other was already picked on the order screen, so only its name is left to ask.
    this.namingOther.set(this.startMethod() === 'other' && this.methods().includes('other'));
  }

  label(m: PayMethod) { return m === 'cash' ? 'Cash' : m === 'upi' ? 'UPI' : m === 'card' ? 'Card' : m === 'other' ? 'Other' : 'Due Amount'; }

  choose(m: PayMethod) {
    if (m === 'cash') this.pay.emit({ method: 'cash', receivedMinor: this.receivedMinor(), ...this.withTip() });
    else if (m === 'due') this.pay.emit({ method: 'due' });
    else if (m === 'upi') this.pay.emit({ method: 'upi', ...this.withTip() });
    else if (m === 'other') this.namingOther.set(true);
    else if (this.debit() && this.credit()) this.pickingCard.set(true);
    else this.payCard(this.debit() ? 'debit_card' : 'credit_card');
  }
  payCard(card: 'debit_card' | 'credit_card') { this.pay.emit({ method: 'card', card, ...this.withTip() }); }
  payOther() {
    const note = this.validNote();
    if (note && !this.busy()) this.pay.emit({ method: 'other', note, ...this.withTip() });
  }
  private withTip() { const tipMinor = this.tipMinor(); return tipMinor ? { tipMinor } : {}; }
}
