import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, input } from '@angular/core';
import type { Receipt } from './bill-receipt.component';
import { billCss, receiptStatus, renderBill } from './receipt-print';

/** Shows a bill on screen exactly as it prints. A shadow root keeps the app's own styles off the paper. */
@Component({
  selector: 'app-bill-paper', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '',
  styles: [':host{display:flex;justify-content:center;box-sizing:border-box;max-width:100%;overflow-x:auto;background:#fff;border:1px solid var(--border-strong)}'],
  host: { '[style.width.mm]': 'width()' },
})
export class BillPaperComponent {
  readonly receipt = input.required<Receipt>();
  readonly width = input.required<number>();
  readonly statusLabel = input<string>();
  readonly sample = input(false);
  constructor() {
    const root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = billCss();
    effect(() => {
      const r = this.receipt();
      root.replaceChildren(style, renderBill(document, r, this.width(), this.statusLabel() ?? receiptStatus(r.bill.status), this.sample()));
    });
  }
}
