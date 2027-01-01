import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';

export interface SplitChoiceLine { orderItemId: string; itemName: string; quantity: number; totalMinor: number; }
export interface SplitAssignment { orderItemId: string; billIndex: number; quantity: number; }

/** Split bill into separate numbered bills. This is not the payment-share control on one bill. */
@Component({
  selector: 'app-bill-split',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="sp" aria-label="Split bill">
      <h3>Split bill</h3>
      <p class="sp-note">Each portion becomes its own bill with its own number. To collect one bill in shares, use Split into equal parts on the payment step.</p>
      @if (!mode()) {
        <div class="sp-choice" data-split-choice>
          <button type="button" class="sp-btn" data-action="split-equal" [disabled]="busy()" (click)="mode.set('equal')">Equal portions</button>
          <button type="button" class="sp-btn" data-action="split-item" [disabled]="busy()" (click)="startItem()">Split by item</button>
          <button type="button" class="sp-link" (click)="cancel.emit()">Back to the bill</button>
        </div>
      } @else if (mode() === 'equal') {
        <label>Number of bills
          <select data-equal-count [value]="count()" (change)="count.set(+$any($event.target).value)">
            @for (n of counts; track n) { <option [value]="n">{{ n }} bills</option> }
          </select>
        </label>
        <p class="sp-muted">The {{ count() }} bills add up to {{ totalMinor() / 100 | currency:'INR' }}.</p>
        <button type="button" class="sp-btn sp-primary" data-action="confirm-equal" [disabled]="busy()" (click)="confirmEqual.emit(count())">Create {{ count() }} bills</button>
        <button type="button" class="sp-link" (click)="mode.set(null)">Back</button>
      } @else {
        <label>Number of bills
          <select data-item-count [value]="count()" (change)="setCount(+$any($event.target).value)">
            @for (n of counts; track n) { <option [value]="n">{{ n }} bills</option> }
          </select>
        </label>
        <table class="sp-table">
          <thead><tr><th>Item</th><th>Qty</th>@for (n of billIndexes(); track n) { <th>Bill {{ n + 1 }}</th> }</tr></thead>
          <tbody>
            @for (line of lines(); track line.orderItemId) {
              <tr>
                <td>{{ line.itemName }}</td>
                <td>{{ line.quantity }}</td>
                @for (n of billIndexes(); track n) {
                  <td>
                    <input type="number" min="0" [max]="line.quantity" [attr.data-assign]="line.orderItemId + '-' + n"
                      [value]="assigned(line.orderItemId, n)" (input)="setAssigned(line.orderItemId, n, +$any($event.target).value)" />
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
        @if (itemError()) { <p class="sp-note" role="alert">{{ itemError() }}</p> }
        <button type="button" class="sp-btn sp-primary" data-action="confirm-item" [disabled]="busy() || !!itemError()" (click)="confirmItem.emit(assignments())">Create {{ count() }} bills</button>
        <button type="button" class="sp-link" (click)="mode.set(null)">Back</button>
      }
    </section>
  `,
  styles: [`
    .sp { display: grid; gap: 10px; }
    h3 { margin: 0; }
    .sp-note { margin: 0; background: var(--status-warning-bg, #FFF4D6); border-radius: 10px; padding: 8px 10px; }
    .sp-muted { margin: 0; color: var(--ink-secondary, #5E6480); }
    .sp-choice { display: grid; gap: 8px; }
    .sp-btn { min-height: 48px; border: 1px solid var(--border-strong); border-radius: 12px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    .sp-primary { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; }
    .sp-link { background: none; border: 0; padding: 4px 0; font: inherit; color: var(--accent-primary, #3B3FB0); text-decoration: underline; cursor: pointer; justify-self: start; }
    label { display: grid; gap: 4px; font-weight: 600; }
    select, input { min-height: 40px; font: inherit; padding: 6px 8px; border: 1px solid var(--border-strong); border-radius: 8px; }
    .sp-table { width: 100%; border-collapse: collapse; }
    .sp-table th, .sp-table td { text-align: left; padding: 4px; }
    .sp-table input { width: 4.5rem; }
  `],
})
export class BillSplitComponent {
  readonly lines = input.required<SplitChoiceLine[]>();
  readonly totalMinor = input.required<number>();
  readonly busy = input(false);
  readonly cancel = output<void>();
  readonly confirmEqual = output<number>();
  readonly confirmItem = output<SplitAssignment[]>();
  readonly mode = signal<'equal' | 'item' | null>(null);
  readonly count = signal(2);
  readonly counts = [2, 3, 4, 5, 6];
  readonly billIndexes = computed(() => Array.from({ length: this.count() }, (_, i) => i));
  private readonly qty = signal<Record<string, number[]>>({});
  readonly assignments = computed(() => {
    const rows: SplitAssignment[] = [];
    for (const line of this.lines()) {
      const parts = this.qty()[line.orderItemId] ?? [];
      parts.forEach((quantity, billIndex) => { if (quantity > 0) rows.push({ orderItemId: line.orderItemId, billIndex, quantity }); });
    }
    return rows;
  });
  readonly itemError = computed(() => {
    for (const line of this.lines()) {
      const parts = this.qty()[line.orderItemId] ?? [];
      const sum = parts.reduce((s, n) => s + n, 0);
      if (sum !== line.quantity) return `Assign every ${line.itemName} to a bill.`;
    }
    for (let i = 0; i < this.count(); i++) {
      if (!this.assignments().some(a => a.billIndex === i)) return `Bill ${i + 1} needs at least one item.`;
    }
    return '';
  });

  startItem() {
    this.mode.set('item');
    this.resetQty();
  }
  setCount(n: number) { this.count.set(n); this.resetQty(); }
  assigned(itemId: string, bill: number) { return this.qty()[itemId]?.[bill] ?? 0; }
  setAssigned(itemId: string, bill: number, value: number) {
    const next = { ...this.qty() };
    const parts = [...(next[itemId] ?? Array.from({ length: this.count() }, () => 0))];
    parts[bill] = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    next[itemId] = parts;
    this.qty.set(next);
  }
  private resetQty() {
    const next: Record<string, number[]> = {};
    for (const line of this.lines()) {
      const parts = Array.from({ length: this.count() }, () => 0);
      parts[0] = line.quantity;
      next[line.orderItemId] = parts;
    }
    this.qty.set(next);
  }
}
