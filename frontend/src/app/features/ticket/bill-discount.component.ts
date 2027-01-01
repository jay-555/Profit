import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { BillRules } from '../../core/tenant/bill-rules.service';
import { rupeesToMinor } from './bill-settle';

/** A bill discount as the table bill sends it. Percentage values are basis points (1000 = 10%). */
export interface TableDiscount { kind: 0 | 1; value: number; reason?: string | null; }

/** Words for the limit a cashier works within, or null when there is none to show. */
export function limitText(rules: BillRules | null, unlimited: boolean): string | null {
  if (unlimited || !rules?.configured) return null;
  if (rules.cashierDiscountLimitBps === 0 || rules.cashierDiscountCapMinor === 0) return 'Only owner coupons can be applied. Ask the owner for a discount.';
  const pct = (rules.cashierDiscountLimitBps / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + '%';
  const cap = rules.cashierDiscountCapMinor;
  return 'Your limit: up to ' + pct + (cap ? ', at most ₹' + (cap / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '') + ' per bill.';
}

/** Reads the typed discount, or explains what is wrong with it. */
export function readDiscount(kind: 0 | 1, amount: string, reason: string): TableDiscount | string {
  const why = reason.trim();
  if (why.length > 120) return 'Keep the reason under 120 characters.';
  if (kind === 1) {
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(amount.trim())) return 'Enter a percentage such as 10 or 12.5.';
    const bps = Math.round(Number(amount.trim()) * 100);
    if (bps <= 0 || bps > 10000) return 'Enter a percentage between 0.01 and 100.';
    return { kind, value: bps, reason: why || null };
  }
  const minor = rupeesToMinor(amount);
  if (minor === null || minor <= 0) return 'Enter the discount in rupees, such as 50.';
  return { kind, value: minor, reason: why || null };
}

/**
 * The discount box of the table bill. Collapsed until opened, so billing without a discount stays one tap.
 * The server checks every discount against the owner's limit; this box only shows the limit and sends the request.
 */
@Component({
  selector: 'app-bill-discount',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="bd" [open]="open() || expanded() || !!current()" (toggle)="open.set($any($event.target).open)">
      <summary>{{ current() ? 'Discount applied' : 'Add discount' }}</summary>
      <div class="bd-body" role="group" aria-label="Discount">
        <div class="bd-kind" role="radiogroup" aria-label="Discount type">
          <button type="button" role="radio" [attr.aria-checked]="kind() === 1" [class.on]="kind() === 1" [disabled]="busy()" (click)="kind.set(1)">%</button>
          <button type="button" role="radio" [attr.aria-checked]="kind() === 0" [class.on]="kind() === 0" [disabled]="busy()" (click)="kind.set(0)">₹</button>
        </div>
        <input class="bd-input" data-discount="amount" inputmode="decimal" autocomplete="off" [attr.aria-label]="kind() === 1 ? 'Discount percent' : 'Discount in rupees'"
          [placeholder]="kind() === 1 ? 'e.g. 10' : 'e.g. 50'" [value]="amount()" [disabled]="busy()"
          (input)="amount.set($any($event.target).value)" (keydown.enter)="apply()" />
        <input class="bd-input bd-reason" data-discount="reason" maxlength="120" autocomplete="off" aria-label="Reason for discount"
          placeholder="Reason (optional)" [value]="reason()" [disabled]="busy()" (input)="reason.set($any($event.target).value)" (keydown.enter)="apply()" />
        <div class="bd-actions">
          <button type="button" class="bd-apply" data-action="apply-discount" [disabled]="busy() || !amount().trim()" (click)="apply()">Apply</button>
          @if (current()) { <button type="button" class="bd-remove" data-action="remove-discount" [disabled]="busy()" (click)="remove()">Remove</button> }
        </div>
        @if (limit(); as l) { <p class="bd-muted">{{ l }}</p> }
        @if (error() || message(); as m) { <p class="bd-note" role="alert">{{ m }}</p> }
      </div>
    </details>
  `,
  styles: [`
    .bd { border: 1px solid var(--border-subtle, #E3E5EF); border-radius: 12px; background: #fff; padding: 8px 12px; }
    .bd summary { cursor: pointer; font-weight: 600; min-height: 32px; display: flex; align-items: center; }
    .bd-body { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; padding-top: 8px; }
    .bd-kind { display: inline-flex; border: 1px solid var(--border-strong, #C9CCDA); border-radius: 10px; overflow: hidden; }
    .bd-kind button { min-width: 44px; min-height: 44px; border: 0; background: #fff; font: inherit; font-weight: 700; cursor: pointer; }
    .bd-kind button.on { background: var(--accent-primary, #3B3FB0); color: #fff; }
    .bd-input { min-height: 44px; min-width: 0; width: 100%; box-sizing: border-box; border: 1px solid var(--border-strong, #C9CCDA); border-radius: 10px; padding: 0 10px; font: inherit; }
    .bd-reason, .bd-actions, .bd-muted, .bd-note { grid-column: 1 / -1; }
    .bd-actions { display: flex; gap: 8px; }
    .bd-apply, .bd-remove { min-height: 44px; padding: 0 16px; border-radius: 10px; font: inherit; font-weight: 600; cursor: pointer; border: 1px solid var(--border-strong, #C9CCDA); background: #fff; }
    .bd-apply { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; }
    .bd-apply:disabled, .bd-remove:disabled { opacity: .55; cursor: not-allowed; }
    .bd-muted { color: var(--ink-secondary, #5E6480); margin: 0; font-size: .9rem; }
    .bd-note { background: var(--status-warning-bg, #FFF4D6); border-radius: 10px; padding: 8px 10px; margin: 0; }
  `],
})
export class BillDiscountComponent {
  /** Opened from its own Discount button: show the box at once, without a second tap. */
  readonly expanded = input(false);
  readonly current = input<TableDiscount | null>(null);
  readonly rules = input<BillRules | null>(null);
  /** Owners and roles with discount rights have no limit. */
  readonly unlimited = input(false);
  readonly busy = input(false);
  /** The server's answer to the last discount, such as an over-limit refusal. */
  readonly message = input('');
  readonly changed = output<TableDiscount | null>();

  readonly open = signal(false);
  readonly kind = signal<0 | 1>(1);
  readonly amount = signal('');
  readonly reason = signal('');
  readonly error = signal('');
  readonly limit = computed(() => limitText(this.rules(), this.unlimited()));

  apply() {
    if (this.busy()) return;
    const read = readDiscount(this.kind(), this.amount(), this.reason());
    if (typeof read === 'string') { this.error.set(read); return; }
    this.error.set('');
    this.changed.emit(read);
  }

  remove() {
    if (this.busy()) return;
    this.error.set(''); this.amount.set(''); this.reason.set('');
    this.changed.emit(null);
  }
}
