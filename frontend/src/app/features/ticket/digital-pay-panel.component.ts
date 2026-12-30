import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { DigitalDesk, NOTE_MAX } from './digital-pay';

/**
 * UPI, card or Other collection on the ticket bill dialog: amount (full or part), optional tip and reference, and one Record payment.
 * The payment itself is confirmed outside this app.
 */
@Component({
  selector: 'app-digital-pay-panel',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    @if (desk().ledger(); as l) {
      <div class="dp-due"><span>{{ desk().remainingMinor() ? 'To collect' : 'Paid in full' }}</span><strong>{{ (desk().remainingMinor() || l.totalMinor) / 100 | currency:'INR' }}</strong></div>
      @if (desk().remainingMinor()) {
        @if (desk().recovery(); as a) {
          <p class="dp-note" role="alert">A {{ label() }} payment of {{ a.amountMinor / 100 | currency:'INR' }} was started and may not have reached the server.
            Tap Record payment to finish it; it will not be recorded twice. Do not collect again.</p>
        }
        @if (cardChoice()) {
          <div class="dp-cards" role="radiogroup" aria-label="Card type">
            @if (debit()) {
              <button type="button" role="radio" data-card="debit_card" [attr.aria-checked]="cardKind() === 'debit_card'" [disabled]="locked()" (click)="pickCard.emit('debit_card')">Debit card</button>
            }
            @if (credit()) {
              <button type="button" role="radio" data-card="credit_card" [attr.aria-checked]="cardKind() === 'credit_card'" [disabled]="locked()" (click)="pickCard.emit('credit_card')">Credit card</button>
            }
          </div>
        }
        @if (noteNeeded()) {
          <label class="dp-ref">What is it?
            <input data-other-note autocomplete="off" [attr.maxlength]="noteMax" placeholder="Paytm wallet, meal card, voucher" [value]="desk().noteText()" [disabled]="locked()"
              (input)="desk().note.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); record.emit()" />
          </label>
        }
        <label class="dp-amount">Amount (₹)
          <input data-amount inputmode="decimal" autocomplete="off" [value]="desk().amountText()" [disabled]="locked()"
            (input)="amountTyped($any($event.target).value)" (keydown.enter)="$event.preventDefault(); record.emit()" />
        </label>
        @if (desk().amountMinor() === null && desk().amountText()) {
          <p class="dp-short" role="alert">Enter ₹0.01 to {{ desk().remainingMinor() / 100 | currency:'INR' }} with up to two decimal places.</p>
        } @else if (desk().balanceAfter(); as left) {
          @if (left > 0) { <p class="dp-left" role="status">Balance after this payment <strong>{{ left / 100 | currency:'INR' }}</strong></p> }
        }
        @if (tips()) {
          <label class="dp-ref">Tip (₹, optional)
            <input data-tip inputmode="decimal" autocomplete="off" maxlength="9" placeholder="No tip" [value]="desk().tipText()" [disabled]="locked()"
              (input)="desk().tip.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); record.emit()" />
          </label>
          @if (desk().tipMinor() === null) { <p class="dp-short" role="alert">Enter the tip as an amount, such as 50.</p> }
          @else if (desk().tipMinor() && desk().chargeMinor(); as charge) { <p class="dp-left" role="status">To take with the tip <strong>{{ charge / 100 | currency:'INR' }}</strong></p> }
        }
        <label class="dp-ref">Reference (optional)
          <input data-reference autocomplete="off" maxlength="200" placeholder="UTR or approval code" [value]="desk().reference()" [disabled]="locked()"
            (input)="desk().reference.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); record.emit()" />
        </label>
        <p class="dp-muted">{{ noteNeeded() ? 'This payment' : label() }} is confirmed outside this app. Record the amount only after that payment is verified.</p>
      }
      @if (message()) { <p class="dp-note" role="alert">{{ message() }}</p> }
      @if (!canCollect()) { <p class="dp-note">Your role can view this bill but cannot take payment.</p> }
      <label class="dp-check"><input type="checkbox" [checked]="printOnSettle()" (change)="printChange.emit($any($event.target).checked)" /> Print receipt</label>
      <button type="button" class="dp-primary" data-action="record-payment" [disabled]="!ready()" (click)="record.emit()">
        @if (busy()) { Recording… } @else if (desk().remainingMinor()) { Record payment {{ (desk().chargeMinor() ?? desk().remainingMinor()) / 100 | currency:'INR' }} } @else { {{ closeLabel() }} }
        <kbd>F8</kbd>
      </button>
    } @else { <p class="dp-muted" role="status">Checking payments…</p> }
  `,
  styles: [`
    :host { display: grid; gap: 12px; min-width: 0; }
    .dp-due { display: grid; gap: 2px; } .dp-due span { color: var(--ink-secondary, #5E6480); } .dp-due strong { font-size: 2rem; font-variant-numeric: tabular-nums; }
    .dp-amount, .dp-ref { display: grid; gap: 4px; font-weight: 600; }
    .dp-amount input, .dp-ref input { box-sizing: border-box; width: 100%; min-width: 0; font: inherit; padding: 8px 12px; border: 2px solid var(--border-strong); border-radius: 12px; min-height: 52px; font-variant-numeric: tabular-nums; }
    .dp-amount input { font-size: 1.5rem; }
    .dp-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .dp-cards button { min-height: 44px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    .dp-cards button[aria-checked='true'] { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; }
    .dp-left { margin: 0; color: var(--ink-secondary, #5E6480); } .dp-left strong { color: inherit; }
    .dp-short { margin: 0; color: var(--status-danger-ink, #B42318); }
    .dp-check { display: flex; gap: 8px; align-items: center; }
    .dp-note { background: var(--status-warning-bg); border-radius: 10px; padding: 8px 10px; margin: 0; } .dp-muted { color: var(--ink-secondary, #5E6480); margin: 0; }
    .dp-primary { min-height: 56px; border: 0; border-radius: 12px; background: var(--accent-primary, #3B3FB0); color: #fff; font: inherit; font-size: 1.1rem; font-weight: 600; cursor: pointer; }
    .dp-primary:disabled, .dp-cards button:disabled { opacity: .55; cursor: not-allowed; }
    @media (pointer: coarse) { kbd { display: none; } }
    kbd { font: inherit; font-size: .72rem; opacity: .75; border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; margin-left: 6px; }
  `],
})
export class DigitalPayPanelComponent {
  readonly desk = input.required<DigitalDesk>();
  readonly busy = input(false);
  readonly canCollect = input(false);
  readonly ready = input(false);
  readonly message = input('');
  readonly label = input('UPI');
  readonly closeLabel = input('Close bill');
  readonly printOnSettle = input(true);
  readonly cardChoice = input(false);
  readonly debit = input(false);
  readonly credit = input(false);
  readonly cardKind = input<'debit_card' | 'credit_card' | null>(null);
  /** An Other payment has to say what it was. */
  readonly noteNeeded = input(false);
  readonly tips = input(false);
  readonly noteMax = NOTE_MAX;
  readonly record = output<void>();
  readonly pickCard = output<'debit_card' | 'credit_card'>();
  readonly printChange = output<boolean>();
  readonly amountEdited = output<void>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  amountTyped(value: string) {
    if (this.locked()) return;
    this.desk().amount.set(value);
    this.amountEdited.emit();
  }

  locked() { return this.busy() || !!this.desk().recovery() || !this.canCollect(); }

  focusAmount() {
    setTimeout(() => { const el = this.host.nativeElement.querySelector<HTMLInputElement>('[data-amount]'); if (el && !el.disabled) el.focus(); });
  }

  onKey(e: KeyboardEvent) {
    if (e.key === 'F8') { e.preventDefault(); this.record.emit(); }
  }
}
