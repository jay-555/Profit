import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { AreaPrices, MenuItem } from './models/menu.models';

interface PriceRow {
  key: string;
  menuItemId: string;
  variantId: string | null;
  name: string;
  category: string;
  usualPrice: number;
}

const rowKey = (menuItemId: string, variantId: string | null) => `${menuItemId}/${variantId ?? ''}`;

/** What dishes cost at the tables of one dining area, such as an AC hall. A blank price means the usual one. */
@Component({
  selector: 'app-area-prices',
  standalone: true,
  imports: [DecimalPipe, FormsModule, PageStateComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './area-prices.component.html',
  styleUrl: './area-prices.component.css'
})
export class AreaPricesComponent {
  private readonly api = inject(MenuApiService);
  private readonly confirmDialog = inject(ConfirmService);

  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly areas = signal<AreaPrices[]>([]);
  private readonly dishes = signal<MenuItem[]>([]);
  readonly areaId = signal('');
  readonly query = signal('');
  readonly raiseBy = signal<number | null>(null);
  readonly roundTo = signal(5);
  /** What is typed for each row. A row without an entry is blank. */
  readonly prices = signal<ReadonlyMap<string, number>>(new Map());
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly message = signal<string | null>(null);

  readonly area = computed(() => this.areas().find((area) => area.areaId === this.areaId()) ?? null);
  readonly rows = computed<PriceRow[]>(() => {
    const outletId = this.area()?.outletId;
    // Staff type the price of an open price dish on each order.
    return this.dishes().filter((dish) => !dish.isOpenPrice).flatMap((dish): PriceRow[] => {
      const row = { menuItemId: dish.id, category: dish.categoryName };
      if (dish.variants.length > 0) {
        return dish.variants.map((variant) => ({
          ...row, key: rowKey(dish.id, variant.id), variantId: variant.id, name: `${dish.name} (${variant.name})`, usualPrice: variant.price
        }));
      }
      const atOutlet = dish.outletOverrides.find((outlet) => outlet.outletId === outletId)?.priceOverride;
      return [{ ...row, key: rowKey(dish.id, null), variantId: null, name: dish.name, usualPrice: atOutlet ?? dish.basePrice }];
    });
  });
  readonly shownRows = computed(() => {
    const query = this.query().trim().toLowerCase();
    return this.rows().filter((row) => `${row.name} ${row.category}`.toLowerCase().includes(query));
  });
  readonly changed = computed(() => {
    const saved = this.savedPrices();
    return saved.size !== this.prices().size || [...this.prices()].some(([key, price]) => saved.get(key) !== price);
  });
  readonly ownPriceCount = computed(() => this.prices().size);
  private readonly savedPrices = computed(() => this.pricesOf(this.area()));

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const [areas, dishes] = await Promise.all([this.api.getAreaPrices(), this.api.getMenuItems()]);
      this.dishes.set(dishes.filter((dish) => !dish.archivedAt));
      this.areas.set(areas);
      this.show(this.area() ?? areas[0]);
    } catch (error) {
      this.loadError.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async chooseArea(select: HTMLSelectElement): Promise<void> {
    const next = this.areas().find((area) => area.areaId === select.value);
    if (await this.mayLeave()) this.show(next);
    else select.value = this.areaId();
  }

  /** Asks first when prices on screen are not saved. */
  async mayLeave(): Promise<boolean> {
    return !this.changed() || this.confirmDialog.ask({
      title: 'Leave without saving?',
      message: `The prices you entered for ${this.area()?.areaName} are not saved yet.`,
      confirmLabel: 'Leave',
      cancelLabel: 'Keep editing',
      tone: 'danger'
    });
  }

  setPrice(row: PriceRow, price: number | null): void {
    const prices = new Map(this.prices());
    if (typeof price === 'number') prices.set(row.key, price);
    else prices.delete(row.key);
    this.prices.set(prices);
    this.message.set(null);
  }

  /** Fills the rows on screen with their usual price plus a percentage. Nothing is saved until Save. */
  fill(): void {
    const percent = this.raiseBy();
    if (typeof percent !== 'number' || percent === 0 || percent <= -100) {
      this.error.set('Enter how much to raise prices by, such as 10. Use -10 to lower them.');
      return;
    }
    const prices = new Map(this.prices());
    const step = this.roundTo();
    // Paise, so that ₹100 raised by 10% is 110 and not 110.00000000000001.
    for (const row of this.shownRows()) {
      const price = Math.round(row.usualPrice * (100 + percent)) / 100;
      if (row.usualPrice > 0) prices.set(row.key, step > 0 ? Math.round(price / step) * step : price);
    }
    this.prices.set(prices);
    this.error.set(null);
    this.message.set(null);
  }

  clearShown(): void {
    const prices = new Map(this.prices());
    for (const row of this.shownRows()) prices.delete(row.key);
    this.prices.set(prices);
    this.message.set(null);
  }

  async save(): Promise<void> {
    const area = this.area();
    if (!area || this.saving()) return;
    const rows = this.rows().filter((row) => this.prices().has(row.key));
    const wrong = rows.find((row) => this.prices().get(row.key)! < 0);
    if (wrong) {
      this.error.set(`The price of ${wrong.name} cannot be below 0.`);
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.message.set(null);
    try {
      const saved = await this.api.saveAreaPrices(area.areaId,
        rows.map((row) => ({ menuItemId: row.menuItemId, variantId: row.variantId, price: this.prices().get(row.key)! })));
      this.areas.update((areas) => areas.map((each) => (each.areaId === saved.areaId ? saved : each)));
      this.prices.set(this.pricesOf(saved));
      this.message.set(`Prices for ${saved.areaName} saved. New orders at its tables use them.`);
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  private show(area: AreaPrices | undefined): void {
    this.areaId.set(area?.areaId ?? '');
    this.prices.set(this.pricesOf(area ?? null));
    this.error.set(null);
    this.message.set(null);
  }

  /** Leaves out dishes that are off the menu, which have no row here. */
  private pricesOf(area: AreaPrices | null): Map<string, number> {
    const listed = new Set(this.rows().map((row) => row.key));
    return new Map((area?.prices ?? [])
      .map((price): [string, number] => [rowKey(price.menuItemId, price.variantId), price.price])
      .filter(([key]) => listed.has(key)));
  }
}
