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
          <p class="cp-note" role="alert">A cash payment of {{ a.amountMinor / 100 | currency:'INR' }} (received {{ a.cashTenderedMinor / 100 | currency:'INR' }}) was started and may not have reached the server. Tap Settle to finish it; it will not be recorded twice. Do not collect cash again.</p>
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
        @if (desk().changeMinor() !== null) {
          <p class="cp-change" role="status">Change to return <strong>{{ desk().changeMinor()! / 100 | currency:'INR' }}</strong></p>
        } @else if (desk().shortMinor() !== null) {
          <p class="cp-short" role="alert">Short by <strong>{{ desk().shortMinor()! / 100 | currency:'INR' }}</strong></p>
        }
      }
      @if (message()) { <p class="cp-note" role="alert">{{ message() }}</p> }
      @if (!canCollect()) { <p class="cp-note">Your role can view this bill but cannot take cash.</p> }
      <label class="cp-check"><input type="checkbox" [checked]="desk().printOnSettle()" (change)="desk().setPrintOnSettle($any($event.target).checked)" /> Print receipt</label>
      <button type="button" class="cp-primary" data-action="settle" [disabled]="!ready()" (click)="settle.emit()">
        @if (busy()) { Settling… } @else if (desk().dueMinor()) { {{ verb() }} {{ desk().dueMinor() / 100 | currency:'INR' }} } @else { {{ closeLabel() }} }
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
    .cp-check { display: flex; gap: 8px; align-items: center; }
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
  readonly settle = output<void>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  locked() { return this.busy() || !!this.desk().recovery() || !this.canCollect(); }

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
    else if (e.altKey && /^[1-9]$/.test(e.key)) {
      const amount = this.desk().noteOptions()[Number(e.key) - 1];
      if (amount !== undefined) { e.preventDefault(); this.pick(amount); }
    }
  }
}
