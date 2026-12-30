import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { quickNotes, rupeesToMinor } from './bill-settle';
import { NOTE_MAX, PayMethod, payNote, tipMinorOf } from './digital-pay';

type Card = 'debit_card' | 'credit_card';
/**
 * One tap on a payment type. It takes the whole balance unless `partMinor` says how much of it. `receivedMinor` is the cash
 * handed over; null means exact. The tip is on top. `reference` is the merchant's own, at outlets that check UPI and cards.
 */
export type QuickPayment = { tipMinor?: number; partMinor?: number } & (
  | { method: 'cash'; receivedMinor: number | null }
  | { method: 'upi'; reference?: string }
  | { method: 'due' }
  | { method: 'other'; note: string }
  | { method: 'card'; card: Card; reference?: string });

/** The same rule as the server: 5 to 64 letters, digits, hyphens or slashes. */
export function paymentReference(text: string): string | null {
  const value = text.trim();
  return /^[A-Za-z0-9/-]{5,64}$/.test(value) ? value : null;
}

/** The large payment buttons of the payment dialog. It only asks; the bill screen that holds it records and settles. */
@Component({
  selector: 'app-quick-settle',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (checking(); as way) {
      <label class="qs-field">{{ way === 'upi' ? 'UPI' : way === 'debit_card' ? 'Debit card' : 'Credit card' }} transaction reference
        <input data-reference autocomplete="off" maxlength="64" [value]="reference()" [disabled]="busy()"
          (input)="reference.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); payChecked()" />
      </label>
      <p class="qs-change">Find {{ takeMinor() / 100 | currency:'INR' }} in the merchant app or on the card machine, and copy its reference. A guest's screenshot is not enough.</p>
      @if (reference().trim() && !validReference()) { <p class="qs-short" role="alert">Use 5 to 64 letters, digits, hyphens or slashes.</p> }
      <div class="qs-methods qs-one">
        <button type="button" data-pay="checked" [disabled]="busy() || !validReference()" (click)="payChecked()">I checked it. Take {{ takeMinor() / 100 | currency:'INR' }}</button>
      </div>
      <button type="button" class="qs-back" [disabled]="busy()" (click)="checking.set(null)">Back to payment types</button>
    } @else if (pickingCard()) {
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
      <div class="qs-cash">
        <label>Amount received (₹)
          <input data-received inputmode="decimal" autocomplete="off" placeholder="Full amount" [value]="received()" [disabled]="busy()"
            (input)="received.set($any($event.target).value)" />
        </label>
        @if (methods().includes('cash')) {
          @for (note of notes(); track note) {
            <button type="button" [attr.data-note]="note" [disabled]="busy()" (click)="received.set('' + note / 100)">{{ note / 100 | currency:'INR':'symbol':'1.0-0' }}</button>
          }
        }
        @if (tips()) {
          <label class="qs-tip">Tip (₹)
            <input data-tip inputmode="decimal" autocomplete="off" maxlength="9" placeholder="None" [value]="tip()" [disabled]="busy()" (input)="tip.set($any($event.target).value)" />
          </label>
        }
      </div>
      @if (problem() || (methods().includes('cash') && cashProblem()); as text) { <p class="qs-short" role="alert">{{ text }}</p> }
      @else if (partMinor(); as part) { <p class="qs-change" role="status">Takes {{ part / 100 | currency:'INR' }} now. <strong>{{ (amountMinor() - part) / 100 | currency:'INR' }}</strong> stays to collect. No items can be added after this.</p> }
      @else {
        @if (tipMinor()) { <p class="qs-change" role="status">To take with the tip <strong>{{ chargeMinor() / 100 | currency:'INR' }}</strong></p> }
        @if (changeMinor(); as change) { <p class="qs-change" role="status">Change to return <strong>{{ change / 100 | currency:'INR' }}</strong></p> }
      }
      <div class="qs-methods" role="group" aria-label="Take the payment by">
        @for (m of methods(); track m) {
          <button type="button" [attr.data-pay]="m" [disabled]="busy() || (m !== 'due' && !!problem()) || (m === 'cash' && !!cashProblem())" (click)="choose(m)">{{ label(m) }}</button>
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
    .qs-cash { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
    .qs-one { grid-template-columns: minmax(0, 1fr); }
    .qs-cash label, .qs-field { display: grid; gap: 4px; flex: 1 1 140px; font-size: .9rem; }
    .qs-cash .qs-tip { flex: 0 1 84px; }
    .qs-cash input, .qs-field input { box-sizing: border-box; width: 100%; min-height: 44px; padding: 0 12px; border: 1px solid var(--border-strong, #8A90A6); border-radius: 10px; font: inherit; }
    .qs-cash button { min-height: 44px; padding: 0 12px; border: 1px solid var(--border-hairline, #D9DCE8); border-radius: 10px; background: #fff; }
    .qs-change, .qs-short { margin: 0; } .qs-change strong { font-size: 1.2rem; }
    .qs-short { color: var(--status-danger-ink, #A3182B); }
    .qs-print { display: flex; align-items: center; gap: 8px; min-height: 44px; }
    .qs-back { justify-self: start; min-height: 44px; padding: 0; border: 0; background: none; color: var(--accent-ink, #2C2E80); text-decoration: underline; }
  `],
})
export class QuickSettleComponent {
  readonly amountMinor = input.required<number>();
  readonly methods = input.required<PayMethod[]>();
  readonly debit = input(false);
  readonly credit = input(false);
  /** The outlet checks UPI and cards with the merchant, so they need the merchant's reference. */
  readonly checks = input(false);
  readonly busy = input(false);
  readonly printReceipt = input(true);
  readonly printReceiptChange = output<boolean>();
  readonly pay = output<QuickPayment>();

  /** What was typed: more than the balance is cash to give change on, less is a part payment. */
  readonly received = signal('');
  readonly pickingCard = signal(false);
  /** Offer a tip on top of the bill. */
  readonly tips = input(false);
  readonly tip = signal('');
  readonly note = signal('');
  readonly namingOther = signal(false);
  readonly checking = signal<'upi' | Card | null>(null);
  readonly reference = signal('');
  readonly noteMax = NOTE_MAX;
  readonly validReference = computed(() => paymentReference(this.reference()));
  readonly tipMinor = computed(() => this.tips() ? tipMinorOf(this.tip()) : 0);
  readonly chargeMinor = computed(() => this.takeMinor() + (this.partMinor() ? 0 : this.tipMinor() ?? 0));
  readonly validNote = computed(() => payNote(this.note()));
  readonly notes = computed(() => quickNotes(this.amountMinor() + (this.tipMinor() ?? 0)));
  private readonly receivedMinor = computed(() => this.received().trim() ? rupeesToMinor(this.received()) : null);
  /** Part of the balance, when less than all of it was typed. */
  readonly partMinor = computed(() => {
    const typed = this.receivedMinor();
    return typed !== null && typed > 0 && typed < this.amountMinor() ? typed : null;
  });
  readonly takeMinor = computed(() => this.partMinor() ?? this.amountMinor());
  /** Stops every way of paying except leaving it all as Due. */
  readonly problem = computed(() => {
    if (this.received().trim() && !this.receivedMinor()) return 'Enter the amount in rupees, such as 1000.';
    if (this.tipMinor() === null) return 'Enter the tip as an amount, such as 50.';
    return this.partMinor() && this.tipMinor() ? 'Add the tip with the last payment.' : '';
  });
  readonly cashProblem = computed(() => {
    const cash = this.receivedMinor();
    return cash !== null && !this.partMinor() && cash < this.chargeMinor() ? 'This does not cover the bill and the tip.' : '';
  });
  readonly changeMinor = computed(() => {
    const cash = this.receivedMinor();
    return cash === null || this.partMinor() ? 0 : Math.max(0, cash - this.chargeMinor());
  });

  constructor() {
    // After a part payment the rest is a new question.
    let last: number | null = null;
    effect(() => {
      const amount = this.amountMinor();
      if (last !== null && last !== amount) untracked(() => {
        this.received.set(''); this.tip.set(''); this.note.set(''); this.reference.set('');
        this.pickingCard.set(false); this.namingOther.set(false); this.checking.set(null);
      });
      last = amount;
    });
  }

  label(m: PayMethod) { return m === 'cash' ? 'Cash' : m === 'upi' ? 'UPI' : m === 'card' ? 'Card' : m === 'other' ? 'Other' : 'Due (pay later)'; }

  choose(m: PayMethod) {
    if (m === 'cash') this.pay.emit({ method: 'cash', receivedMinor: this.partMinor() ? null : this.receivedMinor(), ...this.extras() });
    else if (m === 'due') this.pay.emit({ method: 'due' });
    else if (m === 'upi') { if (this.checks()) this.checking.set('upi'); else this.pay.emit({ method: 'upi', ...this.extras() }); }
    else if (m === 'other') this.namingOther.set(true);
    else if (this.debit() && this.credit()) this.pickingCard.set(true);
    else this.payCard(this.debit() ? 'debit_card' : 'credit_card');
  }
  payCard(card: Card) {
    if (this.checks()) this.checking.set(card); else this.pay.emit({ method: 'card', card, ...this.extras() });
  }
  payChecked() {
    const way = this.checking(), reference = this.validReference();
    if (!way || !reference || this.busy()) return;
    this.pay.emit(way === 'upi' ? { method: 'upi', reference, ...this.extras() } : { method: 'card', card: way, reference, ...this.extras() });
  }
  payOther() {
    const note = this.validNote();
    if (note && !this.busy()) this.pay.emit({ method: 'other', note, ...this.extras() });
  }
  private extras() {
    const partMinor = this.partMinor(), tipMinor = this.tipMinor();
    return partMinor ? { partMinor } : tipMinor ? { tipMinor } : {};
  }
}
