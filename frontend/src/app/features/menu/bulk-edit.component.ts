import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { ModalComponent } from '../../shared/ui/modal.component';
import { MenuStore } from './menu.store';
import { BulkEditDishesRequest, BulkEditDishesResult, DietaryType, KitchenStation, MenuItem, OrderType } from './models/menu.models';

type Change = 'price' | 'category' | 'station' | 'tax' | 'diet' | 'hsn' | 'packing' | 'soldOut' | 'restore';

/** Changes one thing on many dishes. Prices are shown before and after, and nothing is saved until then. */
@Component({
  selector: 'app-bulk-edit',
  standalone: true,
  imports: [DecimalPipe, FormsModule, ModalComponent],
  templateUrl: './bulk-edit.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './bulk-edit.component.css'
})
export class BulkEditComponent {
  private readonly api = inject(MenuApiService);
  readonly store = inject(MenuStore);

  readonly dishes = input.required<MenuItem[]>();
  readonly closed = output<void>();
  readonly saved = output<string>();

  readonly change = signal<Change>('price');
  /** Which price changes: the usual one, or the takeaway or delivery price. */
  readonly priceOf = signal<'usual' | OrderType>('usual');
  readonly taxCategory = signal('');
  readonly diet = signal<DietaryType | ''>('');
  readonly taxCategories = computed(() => [...new Set(['food', ...(this.store.taxCategories() ?? []).map((tax) => tax.name)])].sort());
  readonly direction = signal<'increase' | 'decrease'>('increase');
  readonly unit = signal<'percent' | 'amount'>('percent');
  readonly priceStep = signal<number | null>(null);
  readonly roundTo = signal(1);
  readonly categoryId = signal('');
  readonly stationId = signal('');
  readonly hsnCode = signal('');
  readonly packingCharge = signal<number | null>(null);
  readonly reason = signal('');

  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly preview = signal<BulkEditDishesResult | null>(null);

  readonly count = computed(() => (this.dishes().length === 1 ? '1 dish' : `${this.dishes().length} dishes`));
  readonly stations = computed(() => this.store.stations().filter((station) => station.isActive));
  readonly where = computed(() => {
    const outletId = this.store.selectedOutletId();
    return outletId ? (this.store.outlets().find((outlet) => outlet.id === outletId)?.name ?? 'this outlet') : 'every outlet';
  });
  /** Guests never pay the base price of a dish with variants, so it would only confuse here. */
  readonly shownPrices = computed(() => {
    const withVariants = new Set(this.dishes().filter((dish) => dish.variants.length > 0).map((dish) => dish.id));
    return (this.preview()?.prices ?? []).filter((price) => price.variantId || !withVariants.has(price.dishId));
  });
  readonly samePriceNotes = computed(() => {
    const open = this.dishes().filter((dish) => dish.isOpenPrice).length;
    const outletPriced = this.dishes().filter((dish) =>
      dish.variants.length === 0 && dish.outletOverrides.some((outlet) => outlet.priceOverride !== null)).length;
    return [
      open > 0 ? `${open} open price ${open === 1 ? 'dish stays' : 'dishes stay'} the same, because staff type the price.` : '',
      outletPriced > 0 ? `${outletPriced} ${outletPriced === 1 ? 'dish has' : 'dishes have'} a separate outlet price. That price stays the same.` : ''
    ].filter(Boolean);
  });

  stationName(station: KitchenStation): string {
    const outlet = this.store.outlets().find((o) => o.id === station.outletId);
    return outlet ? `${station.name} (${outlet.name})` : station.name;
  }

  /** Any edit to the form makes the prices on screen out of date. */
  edit<T>(field: { set(value: T): void }, value: T): void {
    field.set(value);
    this.preview.set(null);
    this.error.set(null);
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    const missing = this.missing();
    if (missing) {
      this.error.set(missing);
      return;
    }
    const checkOnly = this.change() === 'price' && !this.preview();
    this.busy.set(true);
    this.error.set(null);
    try {
      const result = await this.api.bulkEditDishes({ ...this.request(), checkOnly });
      if (result.problems.length > 0) {
        this.error.set(this.problemText(result));
      } else if (!checkOnly) {
        this.saved.emit(`${this.count()} updated.`);
      } else if (result.prices.length === 0) {
        this.error.set('No price would change. Try a bigger change or different rounding.');
      } else {
        this.preview.set(result);
      }
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  close(): void {
    if (!this.busy()) this.closed.emit();
  }

  private missing(): string | null {
    if (this.change() === 'price' && !((this.priceStep() ?? 0) > 0)) return 'Enter how much to change prices by, such as 10.';
    if (this.change() === 'category' && !this.categoryId()) return 'Choose a category.';
    if (this.change() === 'tax' && !this.taxCategory()) return 'Choose a tax category.';
    if (this.change() === 'diet' && !this.diet()) return 'Choose Veg, Non-veg, Egg or Vegan.';
    if (this.change() === 'station' && !this.stationId()) return 'Choose a kitchen station.';
    if (this.change() === 'hsn' && !/^(\d{4}|\d{6}|\d{8})?$/.test(this.plainHsn())) return 'An HSN code has 4, 6 or 8 digits, such as 996331.';
    if (this.change() === 'packing' && !((this.packingCharge() ?? -1) >= 0)) return 'Enter the packing charge, or 0 for none.';
    return null;
  }

  private request(): BulkEditDishesRequest {
    const dishes = this.dishes().map((dish) => ({ id: dish.id, expectedUpdatedAt: dish.updatedAt }));
    switch (this.change()) {
      case 'price': {
        const value = this.direction() === 'increase' ? this.priceStep()! : -this.priceStep()!;
        const orderType = this.priceOf();
        return { dishes, priceChange: { kind: this.unit(), value, roundTo: this.roundTo(), ...(orderType === 'usual' ? {} : { orderType }) } };
      }
      case 'category':
        return { dishes, categoryId: this.categoryId() };
      case 'tax':
        return { dishes, taxCategory: this.taxCategory() };
      case 'diet':
        return { dishes, dietaryType: this.diet() as DietaryType };
      case 'station':
        return { dishes, stationId: this.stationId() };
      case 'hsn':
        return { dishes, hsnCode: this.plainHsn() };
      case 'packing':
        return { dishes, packingCharge: this.packingCharge()! };
      default:
        return {
          dishes,
          isAvailable: this.change() === 'restore',
          outletId: this.store.selectedOutletId(),
          reason: this.reason().trim() || null
        };
    }
  }

  private plainHsn(): string {
    return this.hsnCode().replace(/\s/g, '');
  }

  private problemText(result: BulkEditDishesResult): string {
    const shown = result.problems.slice(0, 3).map((problem) => problem.message).join(' ');
    const more = result.problems.length - 3;
    return `Nothing was changed. ${shown}${more > 0 ? ` ${more} more ${more === 1 ? 'problem' : 'problems'} like this.` : ''}`;
  }
}
