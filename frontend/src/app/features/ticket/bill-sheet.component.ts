import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { BillView } from './bill-settle';

/** The itemised bill on the left of the Bill & Settle screen: lines, then subtotal, discount, service, tax split, round-off, total. */
@Component({
  selector: 'app-bill-sheet',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let v = view();
    <ul class="bs-lines">
      @for (l of v.lines; track l.id) {
        <li>
          <span class="bs-qty">{{ l.quantity }} ×</span>
          <span class="bs-name">{{ l.name }}@for (x of l.extras; track $index) {<small>{{ x }}</small>}</span>
          <span class="bs-rate">{{ l.unitMinor / 100 | currency:'INR' }}</span>
          <span class="bs-amt">{{ l.totalMinor / 100 | currency:'INR' }}</span>
        </li>
      }
    </ul>
    <dl class="bs-totals">
      @if (v.subtotalMinor) { <div><dt>Subtotal</dt><dd>{{ v.subtotalMinor / 100 | currency:'INR' }}</dd></div> }
      @if (v.discountMinor) { <div><dt>{{ v.couponCode ? 'Coupon ' + v.couponCode : 'Discount' }}</dt><dd>−{{ v.discountMinor / 100 | currency:'INR' }}</dd></div> }
      @if (v.serviceMinor) { <div><dt>Service charge</dt><dd>{{ v.serviceMinor / 100 | currency:'INR' }}</dd></div> }
      <div><dt>Taxable</dt><dd>{{ v.taxableMinor / 100 | currency:'INR' }}</dd></div>
      @for (t of v.taxes; track t.label) { <div><dt>{{ t.label }}</dt><dd>{{ t.amountMinor / 100 | currency:'INR' }}</dd></div> }
      @if (v.roundingMinor) { <div><dt>Round-off</dt><dd>{{ v.roundingMinor / 100 | currency:'INR' }}</dd></div> }
      <div class="bs-grand"><dt>Total</dt><dd>{{ v.totalMinor / 100 | currency:'INR' }}</dd></div>
    </dl>
  `,
  styles: [`
    :host { display: grid; gap: 12px; min-width: 0; }
    .bs-lines { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; max-height: 46vh; overflow: auto; }
    .bs-lines li { display: grid; grid-template-columns: 3ch minmax(0, 1fr) auto auto; gap: 10px; align-items: baseline; }
    .bs-name { overflow-wrap: anywhere; } .bs-name small { display: block; color: var(--ink-secondary, #5E6480); font-size: .8rem; }
    .bs-rate { color: var(--ink-secondary, #5E6480); font-size: .85rem; } .bs-amt { font-variant-numeric: tabular-nums; text-align: right; }
    .bs-totals { margin: 0; display: grid; gap: 4px; border-top: 1px solid var(--border-subtle, #E3E5EF); padding-top: 8px; }
    .bs-totals div { display: flex; justify-content: space-between; gap: 12px; } .bs-totals dt, .bs-totals dd { margin: 0; } .bs-totals dd { font-variant-numeric: tabular-nums; }
    .bs-grand { font-size: 1.15rem; font-weight: 700; border-top: 1px dashed var(--border-strong); padding-top: 8px; }
  `],
})
export class BillSheetComponent {
  readonly view = input.required<BillView>();
}
