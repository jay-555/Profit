import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';

/**
 * Coupon field in the table bill discount area. Staff type a code; the parent looks it up and previews the bill.
 * Cashier discount limits do not apply to owner coupons.
 */
@Component({
  selector: 'app-bill-coupon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bc" role="group" aria-label="Coupon">
      <label class="bc-label" for="bill-coupon-code">Coupon code</label>
      @if (applied(); as code) {
        <p class="bc-applied" role="status">Coupon {{ code }} applied</p>
        <button type="button" class="bc-remove" data-action="remove-coupon" [disabled]="busy()" (click)="remove.emit()">Remove coupon</button>
      } @else {
        <div class="bc-row">
          <input id="bill-coupon-code" class="bc-input" data-coupon="code" maxlength="32" autocomplete="off" spellcheck="false"
            placeholder="e.g. SAVE10" [value]="code()" [disabled]="busy()"
            (input)="code.set($any($event.target).value)" (keydown.enter)="submit()" />
          <button type="button" class="bc-apply" data-action="apply-coupon" [disabled]="busy() || !code().trim()" (click)="submit()">Apply coupon</button>
        </div>
      }
      @if (message()) { <p class="bc-note" role="alert">{{ message() }}</p> }
    </div>
  `,
  styles: [`
    .bc { border: 1px solid var(--border-subtle, #E3E5EF); border-radius: 12px; background: #fff; padding: 8px 12px; display: grid; gap: 8px; }
    .bc-label { font-weight: 600; }
    .bc-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
    .bc-input { min-height: 44px; min-width: 0; width: 100%; box-sizing: border-box; border: 1px solid var(--border-strong, #C9CCDA); border-radius: 10px; padding: 0 10px; font: inherit; text-transform: uppercase; }
    .bc-apply, .bc-remove { min-height: 44px; padding: 0 16px; border-radius: 10px; font: inherit; font-weight: 600; cursor: pointer; border: 1px solid var(--border-strong, #C9CCDA); background: #fff; }
    .bc-apply { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; }
    .bc-apply:disabled, .bc-remove:disabled { opacity: .55; cursor: not-allowed; }
    .bc-applied { margin: 0; font-weight: 600; }
    .bc-note { background: var(--status-warning-bg, #FFF4D6); border-radius: 10px; padding: 8px 10px; margin: 0; }
  `],
})
export class BillCouponComponent {
  readonly applied = input<string | null>(null);
  readonly busy = input(false);
  readonly message = input('');
  readonly apply = output<string>();
  readonly remove = output<void>();
  readonly code = signal('');

  submit() {
    if (this.busy()) return;
    this.apply.emit(this.code().trim());
  }
}
