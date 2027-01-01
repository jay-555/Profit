import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export interface Totals {
  subtotalMinor: number;
  discountMinor: number;
  serviceMinor: number;
  taxableMinor: number;
  taxMinor: number;
  roundingMinor: number;
  totalMinor: number;
}

export function validTotals(t: Totals): boolean {
  return !!t && [t.subtotalMinor, t.discountMinor, t.serviceMinor, t.taxableMinor, t.taxMinor, t.totalMinor]
    .every(n => Number.isSafeInteger(n) && n >= 0 && n <= 100000000000)
    && Number.isSafeInteger(t.roundingMinor) && t.roundingMinor >= -49 && t.roundingMinor <= 50
    && t.discountMinor <= t.subtotalMinor && t.totalMinor === t.taxableMinor + t.taxMinor + t.roundingMinor;
}

@Component({
  selector: 'app-bill-totals',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let t = totals();
    <dl aria-label="Invoice breakdown">
      <dt>Subtotal</dt><dd>{{ t.subtotalMinor / 100 | currency:'INR' }}</dd>
      <dt>Discount</dt><dd>{{ -t.discountMinor / 100 | currency:'INR' }}</dd>
      <dt>Service charge</dt><dd>{{ t.serviceMinor / 100 | currency:'INR' }}</dd>
      <dt>Taxable amount</dt><dd>{{ t.taxableMinor / 100 | currency:'INR' }}</dd>
      <dt>GST</dt><dd>{{ t.taxMinor / 100 | currency:'INR' }}</dd>
      <dt>Round-off</dt><dd>{{ t.roundingMinor / 100 | currency:'INR' }}</dd>
      <dt>{{ preview() ? 'Preview total' : 'Invoice total' }}</dt>
      <dd>{{ t.totalMinor / 100 | currency:'INR' }}</dd>
    </dl>
  `,
  styles: [`
    dl { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,auto); gap:.55rem 0; margin:0; }
    dt { color:var(--ink-secondary); padding-right:.5rem; }
    dd { margin:0; text-align:right; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
    dl > :nth-last-child(-n+2) {
      border-top:1px solid var(--border-hairline); padding-top:.75rem;
      color:var(--ink-primary); font-size:1.05rem; font-weight:700;
    }
  `]
})
export class BillTotalsComponent {
  readonly totals = input.required<Totals>();
  readonly preview = input(false);
}
