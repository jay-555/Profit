import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { CashDesk } from './bill-settle';

/**
 * The right-hand cash panel of the Bill & Settle screen: amount to collect, the cash the guest handed over, quick note
 * amounts, change or shortfall, and Settle. It only shows state; the screen that holds it records and settles.
 */
@Component({
  selector: 'app-cash-panel',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    @if (desk().ledger(); as l) {
      <div class="cp-due"><span>{{ desk().dueMinor() ? 'To collect' : 'Paid in full' }}</span><strong>{{ (desk().dueMinor() || l.totalMinor) / 100 | currency:'INR' }}</strong></div>
      @if (desk().dueMinor()) {
        @if (desk().recovery(); as a) {
          <p class="cp-note" role="alert">A payment was started and may not have reached the server:
            @if (a.amountMinor) { cash {{ a.amountMinor / 100 | currency:'INR' }} (received {{ a.cashTenderedMinor / 100 | currency:'INR' }}) }
            @if (a.tipMinor) { with a tip of {{ a.tipMinor / 100 | currency:'INR' }} }
            @if (a.dueMinor) { {{ a.amountMinor ? 'and' : '' }} {{ a.dueMinor / 100 | currency:'INR' }} left as Due Amount }.
            Tap Settle to finish it; it will not be recorded twice. Do not collect cash again.</p>
        }
        @if (showModes() && dues() && !desk().recovery()) {
          <div class="cp-modes" role="radiogroup" aria-label="Payment type">
            <button type="button" role="radio" data-mode="cash" [attr.aria-checked]="desk().mode() === 'cash'" [disabled]="locked()" (click)="mode('cash')">Cash</button>
            <button type="button" role="radio" data-mode="due" [attr.aria-checked]="desk().mode() === 'due'" [disabled]="locked()" (click)="mode('due')">Due Amount</button>
          </div>
        }
        @if (desk().mode() === 'due' && !desk().recovery()) {
          <label class="cp-tender">Cash paid now (₹)
            <input data-tender inputmode="decimal" autocomplete="off" placeholder="0" [value]="desk().tender()" [disabled]="locked()"
              (input)="desk().tender.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); settle.emit()" />
          </label>
          @if (desk().owedMinor(); as owed) {
            <p class="cp-owed" role="status">Due Amount from the customer <strong>{{ owed / 100 | currency:'INR' }}</strong></p>
            <p class="cp-muted">Kept against the customer on this table. Collect it later from Billing, Due Amount.</p>
          } @else {
            <p class="cp-short" role="alert">Cash paid now must be less than {{ desk().dueMinor() / 100 | currency:'INR' }}. To take it all in cash, choose Cash.</p>
          }
        } @else {
          <label class="cp-tender">Amount (₹)
            <input data-cash-amount inputmode="decimal" autocomplete="off" [value]="desk().amountText()" [disabled]="locked()"
              (input)="amountTyped($any($event.target).value)" (keydown.enter)="$event.preventDefault(); settle.emit()" />
          </label>
          @if (desk().amountMinor() === null && desk().amountText()) {
            <p class="cp-short" role="alert">Enter ₹0.01 to {{ desk().dueMinor() / 100 | currency:'INR' }} with up to two decimal places.</p>
          } @else if (desk().balanceAfter(); as left) {
            @if (left > 0) { <p class="cp-left" role="status">Balance after this payment <strong>{{ left / 100 | currency:'INR' }}</strong></p> }
          }
          <label class="cp-tender">Cash received (₹)
            <input data-tender inputmode="decimal" autocomplete="off" [value]="desk().tenderText()" [disabled]="locked()"
              (input)="desk().tender.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); settle.emit()" />
          </label>
          <div class="cp-notes" role="group" aria-label="Quick cash amounts">
            @for (amount of desk().noteOptions(); track amount; let i = $index) {
              <button type="button" [attr.data-note]="i" [disabled]="locked()" (click)="pick(amount)">
                {{ i === 0 ? 'Exact' : (amount / 100 | currency:'INR':'symbol':'1.0-0') }} <kbd>Alt+{{ i + 1 }}</kbd>
              </button>
            }
          </div>
          @if (tips() && !desk().partPayment() && (desk().tipText() || ((desk().tenderedMinor() ?? 0) > (desk().amountMinor() ?? desk().dueMinor())))) {
            <div class="cp-tip">
              <label>Tip (₹)
                <input data-tip inputmode="decimal" autocomplete="off" placeholder="0" [value]="desk().tipText()" [disabled]="locked()"
                  (input)="desk().tip.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); settle.emit()" />
              </label>
              @if (!desk().recovery()) { <button type="button" data-action="keep-change" [disabled]="locked()" (click)="desk().keepChangeAsTip()">Keep change as tip</button> }
            </div>
            @if (desk().tipMinor() === null) { <p class="cp-short" role="alert">Enter the tip as an amount, such as 20.</p> }
          }
          @if (desk().changeMinor() !== null) {
            <p class="cp-change" role="status">Change to return <strong>{{ desk().changeMinor()! / 100 | currency:'INR' }}</strong></p>
          } @else if (desk().shortMinor() !== null) {
            <p class="cp-short" role="alert">Short by <strong>{{ desk().shortMinor()! / 100 | currency:'INR' }}</strong>@if (desk().tipMinor()) { (bill plus tip)}</p>
          }
        }
      }
      @if (message()) { <p class="cp-note" role="alert">{{ message() }}</p> }
      @if (!canCollect()) { <p class="cp-note">Your role can view this bill but cannot take cash.</p> }
      <label class="cp-check"><input type="checkbox" [checked]="desk().printOnSettle()" (change)="desk().setPrintOnSettle($any($event.target).checked)" /> Print receipt</label>
      <button type="button" class="cp-primary" data-action="settle" [disabled]="!ready()" (click)="settle.emit()">
        @if (busy()) { {{ desk().partPayment() ? 'Recording…' : 'Settling…' }} } @else if (desk().dueMinor() && desk().owedMinor()) { {{ verb() }}, {{ desk().owedMinor()! / 100 | currency:'INR' }} Due Amount } @else if (desk().partPayment()) { Record payment {{ desk().amountMinor()! / 100 | currency:'INR' }} } @else if (desk().dueMinor()) { {{ verb() }} {{ (desk().amountMinor() ?? desk().dueMinor()) / 100 | currency:'INR' }} } @else { {{ closeLabel() }} }
        <kbd>F8</kbd>
      </button>
    } @else { <p class="cp-muted" role="status">Checking payments…</p> }
  `,
  styles: [`
    :host { display: grid; gap: 12px; min-width: 0; }
    .cp-due { display: grid; gap: 2px; } .cp-due span { color: var(--ink-secondary, #5E6480); } .cp-due strong { font-size: 2rem; font-variant-numeric: tabular-nums; }
    .cp-tender { display: grid; gap: 4px; font-weight: 600; }
    .cp-tender input { box-sizing: border-box; width: 100%; min-width: 0; font: inherit; font-size: 1.5rem; padding: 8px 12px; border: 2px solid var(--border-strong); border-radius: 12px; min-height: 52px; font-variant-numeric: tabular-nums; }
    .cp-notes { display: flex; flex-wrap: wrap; gap: 8px; }
    .cp-notes button { min-height: 44px; padding: 0 14px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    .cp-change { margin: 0; color: var(--status-success-ink, #1B7A3D); font-size: 1.1rem; } .cp-change strong { font-size: 1.6rem; display: block; }
    .cp-short { margin: 0; color: var(--status-danger-ink, #B42318); font-size: 1.1rem; }
    .cp-left { margin: 0; color: var(--ink-secondary, #5E6480); }
    .cp-check { display: flex; gap: 8px; align-items: center; }
    .cp-modes { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .cp-modes button { min-height: 44px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    .cp-modes button[aria-checked='true'] { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; }
    .cp-tip { display: flex; gap: 8px; align-items: end; flex-wrap: wrap; }
    .cp-tip label { display: grid; gap: 4px; font-weight: 600; flex: 1 1 120px; }
    .cp-tip input { box-sizing: border-box; width: 100%; font: inherit; padding: 8px 10px; border: 1px solid var(--border-strong); border-radius: 10px; min-height: 44px; }
    .cp-tip button { min-height: 44px; padding: 0 12px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; cursor: pointer; }
    .cp-owed { margin: 0; color: var(--status-warning-ink, #8A5A00); font-size: 1.1rem; } .cp-owed strong { font-size: 1.6rem; display: block; }
    .cp-note { background: var(--status-warning-bg); border-radius: 10px; padding: 8px 10px; margin: 0; } .cp-muted { color: var(--ink-secondary, #5E6480); margin: 0; }
    .cp-primary { min-height: 56px; border: 0; border-radius: 12px; background: var(--accent-primary, #3B3FB0); color: #fff; font: inherit; font-size: 1.1rem; font-weight: 600; cursor: pointer; }
    .cp-primary:disabled, .cp-notes button:disabled { opacity: .55; cursor: not-allowed; }
    @media (pointer: coarse) { kbd { display: none; } }
    kbd { font: inherit; font-size: .72rem; opacity: .75; border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; margin-left: 6px; }
  `],
})
export class CashPanelComponent {
  readonly desk = input.required<CashDesk>();
  readonly busy = input(false);
  readonly canCollect = input(false);
  /** Whether Settle may be pressed now (enough cash, rights, nothing in flight). */
  readonly ready = input(false);
  readonly message = input('');
  readonly verb = input('Settle');
  readonly closeLabel = input('Close bill');
  /** Show Cash / Due (owner allows dues and this cashier can settle). */
  readonly dues = input(false);
  /** Ticket bill dialog puts Cash and Due on the method row, so the inner radios stay off there. */
  readonly showModes = input(true);
  /** Show the tip box (needs the one-step settle). */
  readonly tips = input(false);
  readonly settle = output<void>();
  readonly amountEdited = output<void>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  locked() { return this.busy() || !!this.desk().recovery() || !this.canCollect(); }

  mode(m: 'cash' | 'due') { if (this.locked()) return; this.desk().setMode(m); this.focusTender(); }

  amountTyped(value: string) {
    if (this.locked()) return;
    this.desk().amount.set(value);
    this.amountEdited.emit();
  }

  pick(amountMinor: number) {
    if (this.locked()) return;
    this.desk().setTender(amountMinor);
    setTimeout(() => { const b = this.host.nativeElement.querySelector<HTMLButtonElement>('[data-action="settle"]'); if (b && !b.disabled) b.focus(); });
  }

  focusTender() {
    setTimeout(() => { const el = this.host.nativeElement.querySelector<HTMLInputElement>('[data-tender]'); if (el && !el.disabled) el.focus(); });
  }

  onKey(e: KeyboardEvent) {
    if (e.key === 'F8') { e.preventDefault(); this.settle.emit(); }
    else if (e.altKey && /^[1-9]$/.test(e.key) && this.desk().mode() === 'cash') {
      const amount = this.desk().noteOptions()[Number(e.key) - 1];
      if (amount !== undefined) { e.preventDefault(); this.pick(amount); }
    }
  }
}
