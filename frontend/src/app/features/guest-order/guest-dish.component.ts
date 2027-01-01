import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output } from '@angular/core';
import { ModalComponent } from '../../shared/ui/modal.component';
import { GuestMenuGroup, GuestMenuItem, GuestOrderLine } from './guest-order.models';

/** Asks for the size and add-ons of one dish before it goes in the order. */
@Component({
  selector: 'app-guest-dish',
  standalone: true,
  imports: [CurrencyPipe, ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-modal [open]="!!item()" [heading]="item()?.name ?? ''" (closed)="closed.emit()">
      @if (item(); as dish) {
        @if (dish.description) { <p>{{ dish.description }}</p> }
        @if (dish.variants.length) {
          <fieldset>
            <legend>Size</legend>
            @for (variant of dish.variants; track variant.id) {
              <label><input type="radio" name="guest-size" [checked]="variantId() === variant.id" (change)="variantId.set(variant.id)" />
                <span>{{ variant.name }}</span><b>{{ variant.price | currency: currency() }}</b></label>
            }
          </fieldset>
        }
        @for (group of dish.groups; track group.id) {
          <fieldset>
            <legend>{{ group.name }} <small>{{ rule(group) }}</small></legend>
            @for (option of group.options; track option.id) {
              <label><input [type]="single(group) ? 'radio' : 'checkbox'" [name]="'guest-' + group.id" [checked]="chosen().includes(option.id)"
                  [disabled]="!single(group) && !chosen().includes(option.id) && picked(group) >= group.maxSelections" (change)="toggle(group, option.id)" />
                <span>{{ option.name }}</span>
                @if (option.price) { <b>+{{ option.price | currency: currency() }}</b> }</label>
            }
          </fieldset>
        }
      }
      <button modal-actions type="button" class="book-primary" [disabled]="!complete()" (click)="add()">
        Add {{ price() | currency: currency() }}
      </button>
    </app-modal>
  `,
  styles: `
    fieldset { margin: 12px 0 0; padding: 0; border: 0; }
    legend { padding: 0 0 4px; font-weight: 650; }
    legend small { color: var(--ink-muted); font-weight: 500; }
    label { display: flex; align-items: center; gap: 10px; min-height: 44px; border-bottom: 1px solid var(--border-hairline); }
    label span { flex: 1; overflow-wrap: anywhere; }
    label b { font-weight: 600; }
    input { flex: none; width: 20px; height: 20px; accent-color: var(--accent-primary); }
    .book-primary { width: 100%; }
  `
})
export class GuestDishComponent {
  readonly item = input<GuestMenuItem | null>(null);
  readonly currency = input.required<string>();
  readonly added = output<GuestOrderLine>();
  readonly closed = output<void>();

  readonly variantId = linkedSignal(() => this.item()?.variants[0]?.id ?? null);
  readonly chosen = linkedSignal<GuestMenuItem | null, string[]>({ source: this.item, computation: () => [] });
  readonly complete = computed(() => !!this.item()?.groups.every(group => this.picked(group) >= group.minSelections));
  readonly price = computed(() => {
    const item = this.item();
    if (!item) return 0;
    const base = item.variants.find(variant => variant.id === this.variantId())?.price ?? item.price;
    return item.groups.flatMap(group => group.options).filter(option => this.chosen().includes(option.id))
      .reduce((sum, option) => sum + option.price, base);
  });

  single(group: GuestMenuGroup): boolean {
    return group.minSelections === 1 && group.maxSelections === 1;
  }

  rule(group: GuestMenuGroup): string {
    const { minSelections: min, maxSelections: max } = group;
    if (min === 0) return `optional, up to ${max}`;
    return min === max ? `choose ${min}` : `choose ${min} to ${max}`;
  }

  picked(group: GuestMenuGroup): number {
    return group.options.filter(option => this.chosen().includes(option.id)).length;
  }

  toggle(group: GuestMenuGroup, optionId: string): void {
    this.chosen.update(chosen => {
      if (this.single(group)) return [...chosen.filter(id => !group.options.some(option => option.id === id)), optionId];
      return chosen.includes(optionId) ? chosen.filter(id => id !== optionId) : [...chosen, optionId];
    });
  }

  add(): void {
    const item = this.item();
    if (!item || !this.complete()) return;
    this.added.emit({ menuItemId: item.id, variantId: this.variantId(), modifierOptionIds: this.chosen(), quantity: 1, notes: null });
  }
}
