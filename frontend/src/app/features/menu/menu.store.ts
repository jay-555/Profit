import { Injectable, computed, inject, signal } from '@angular/core';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { MenuApiService } from '../../core/menu/menu-api.service';
import {
  CategorySortOrderItem,
  DietaryType,
  KitchenStation,
  MenuAvailabilityLog,
  MenuCategory,
  MenuItem,
  MenuTaxCategory,
  Outlet,
  SharedAddonGroup,
  SoldOutUntil,
  TimedMenu,
  UpsertKitchenStationRequest,
  UpsertMenuCategoryRequest,
  UpsertMenuItemRequest,
  UpsertOutletMenuItemRequest,
  UpsertOutletRequest
} from './models/menu.models';

@Injectable({ providedIn: 'root' })
export class MenuStore {
  private readonly menuApi = inject(MenuApiService);
  private readonly permissionService = inject(PermissionService);

  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly loadError = signal<string | null>(null);
  private loadGeneration = 0;
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  readonly outlets = signal<Outlet[]>([]);
  readonly stations = signal<KitchenStation[]>([]);
  readonly categories = signal<MenuCategory[]>([]);
  readonly items = signal<MenuItem[]>([]);
  /** Null when the tax categories could not be loaded, so missing rules are unknown. */
  readonly taxCategories = signal<MenuTaxCategory[] | null>(null);
  /** Empty when they could not be loaded, such as before the database update that adds them. */
  readonly sharedAddonGroups = signal<SharedAddonGroup[]>([]);
  /** Empty when they could not be loaded, like the shared add-ons. */
  readonly timedMenus = signal<TimedMenu[]>([]);
  readonly availabilityLogs = signal<MenuAvailabilityLog[]>([]);

  readonly selectedOutletId = signal<string | null>(null);
  readonly selectedCategoryId = signal<string | null>(null);
  readonly dietaryFilter = signal<'all' | DietaryType>('all');
  readonly onlySoldOut = signal(false);
  readonly searchQuery = signal('');
  readonly includeArchived = signal(false);

  readonly canManageMenu = computed(() => this.permissionService.hasPermission('menu:manage'));
  readonly canChangeStock = computed(() =>
    this.permissionService.hasPermission('menu:toggle_availability')
  );

  readonly activeCategories = computed(() =>
    [...this.categories()]
      .filter((c) => !c.archivedAt && c.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
  );

  readonly outletScopedItems = computed(() => {
    const outletId = this.selectedOutletId();
    return this.items().filter((item) => {
      if (!outletId) {
        return true;
      }
      const ov = item.outletOverrides.find((o) => o.outletId === outletId);
      return ov ? ov.isEnabled : true;
    });
  });

  readonly totalItemCount = computed(() => this.outletScopedItems().length);

  readonly soldOutCount = computed(
    () => this.outletScopedItems().filter((item) => !this.effectiveAvailability(item)).length
  );

  readonly filteredItems = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const diet = this.dietaryFilter();
    const catId = this.selectedCategoryId();
    const onlySoldOut = this.onlySoldOut();

    return this.outletScopedItems().filter((item) => {
      if (catId && item.categoryId !== catId) {
        return false;
      }
      if (diet !== 'all' && item.dietaryType !== diet) {
        return false;
      }
      if (onlySoldOut && this.effectiveAvailability(item)) {
        return false;
      }
      if (query) {
        const matchName = item.name.toLowerCase().includes(query);
        const matchCode = item.shortCode?.toLowerCase().includes(query) ?? false;
        if (!matchName && !matchCode) {
          return false;
        }
      }
      return true;
    });
  });

  /** Guests pay a variant's own price, so the list shows the lowest one. */
  lowestVariantPrice(item: MenuItem): number | null {
    return item.variants.length > 0 ? Math.min(...item.variants.map((variant) => variant.price)) : null;
  }

  effectivePrice(item: MenuItem): number {
    const fromVariants = this.lowestVariantPrice(item);
    if (fromVariants !== null) {
      return fromVariants;
    }
    const outletId = this.selectedOutletId();
    if (!outletId) {
      return item.effectivePrice ?? item.basePrice;
    }
    const override = item.outletOverrides.find((o) => o.outletId === outletId);
    return override?.priceOverride ?? item.basePrice;
  }

  hasPriceOverride(item: MenuItem): boolean {
    const outletId = this.selectedOutletId();
    if (!outletId || item.variants.length > 0) {
      return false;
    }
    const override = item.outletOverrides.find((o) => o.outletId === outletId);
    return override?.priceOverride !== null && override?.priceOverride !== undefined;
  }

  effectiveAvailability(item: MenuItem): boolean {
    const outletId = this.selectedOutletId();
    if (!outletId) {
      return item.effectiveAvailable ?? item.isAvailable;
    }
    const override = item.outletOverrides.find((o) => o.outletId === outletId);
    return item.isAvailable && (!override || (override.isEnabled && override.isAvailable));
  }

  /** A dish inside this combo that is sold out, which stops the combo too. */
  soldOutPart(item: MenuItem): string | null {
    const part = item.comboItems?.find((each) => {
      const dish = this.items().find((other) => other.id === each.menuItemId);
      return dish && (!this.effectiveAvailability(dish) || dish.variants.find((variant) => variant.id === each.variantId)?.isAvailable === false);
    });
    return part?.itemName ?? null;
  }

  /** True when this outlet cannot restore the dish because it is sold out at every outlet. */
  isSoldOutEverywhere(item: MenuItem): boolean {
    return this.selectedOutletId() !== null && !item.isAvailable;
  }

  /** Of the given outlets, those that cannot bill a dish with this tax category. */
  outletsWithoutTaxRule(taxCategory: string, outletIds: string[]): string[] {
    const known = this.taxCategories();
    if (!known) {
      return [];
    }
    const name = taxCategory.trim().toLowerCase();
    const category = known.find((c) => c.name === name);
    return category ? outletIds.filter((id) => category.outletsWithoutRule.includes(id)) : outletIds;
  }

  lacksTaxRule(item: MenuItem): boolean {
    return this.outletsWithoutTaxRule(item.taxCategory, this.sellingOutletIds(item)).length > 0;
  }

  /** Active outlets on screen that sell the dish. */
  private sellingOutletIds(item: MenuItem): string[] {
    const selected = this.selectedOutletId();
    return this.outlets()
      .filter((o) => o.isActive && (!selected || o.id === selected))
      .filter((o) => item.outletOverrides.find((ov) => ov.outletId === o.id)?.isEnabled !== false)
      .map((o) => o.id);
  }

  /** Who cooks a dish at an outlet: its own station when that is there, otherwise its category's kitchen. */
  kitchenAt(stationId: string | null | undefined, categoryId: string, outletId: string): KitchenStation | null {
    const working = (id: string | null | undefined) =>
      this.stations().find((s) => s.id === id && s.isActive && (s.outletId === null || s.outletId === outletId));
    const category = this.categories().find((c) => c.id === categoryId);
    return working(stationId) ?? working(category?.kitchens?.find((k) => k.outletId === outletId)?.stationId) ?? null;
  }

  /** The names of outlets on screen that sell the dish but have nobody to cook it, so its orders are refused there. */
  outletsWithoutKitchen(item: MenuItem): string[] {
    return this.sellingOutletIds(item)
      .filter((outletId) => !this.kitchenAt(item.stationId, item.categoryId, outletId))
      .map((outletId) => this.outlets().find((o) => o.id === outletId)?.name ?? 'an outlet');
  }

  /** What still stops an outlet from selling: dishes with no kitchen there, and tax categories with no rule there. */
  readonly setupLeft = computed(() => {
    if (!this.canManageMenu()) return [];
    const items = this.items().filter((item) => !item.archivedAt);
    const selected = this.selectedOutletId();
    return this.outlets().filter((o) => o.isActive).map((outlet) => {
      const sold = items.filter((item) => item.outletOverrides.find((ov) => ov.outletId === outlet.id)?.isEnabled !== false);
      const taxes = [...new Set(sold.map((item) => item.taxCategory))];
      let withoutKitchen = sold.filter((item) => !this.kitchenAt(item.stationId, item.categoryId, outlet.id)).length;
      let withoutTax = taxes.filter((tax) => this.outletsWithoutTaxRule(tax, [outlet.id]).length > 0);
      // Only the chosen outlet's own dish settings are loaded, so another one is named only when nothing at all can be sold there.
      if (selected && selected !== outlet.id) {
        if (withoutKitchen < sold.length) withoutKitchen = 0;
        if (withoutTax.length < taxes.length) withoutTax = [];
      }
      return { outletId: outlet.id, name: outlet.name, withoutKitchen, withoutTax };
    }).filter((outlet) => outlet.withoutKitchen > 0 || outlet.withoutTax.length > 0);
  });

  /** Gives every category that has no kitchen at an outlet this one, adding the station first when only its name is given. */
  async setKitchenForOutlet(outletId: string, station: { id: string } | { name: string }): Promise<boolean> {
    const result = await this.runMutation(async () => {
      const stationId = 'id' in station
        ? station.id
        : (await this.menuApi.createKitchenStation({ name: station.name, outletId, sortOrder: this.stations().length, isActive: true })).id;
      for (const category of this.categories().filter((c) => !c.archivedAt && !c.kitchens?.some((k) => k.outletId === outletId && this.kitchenAt(k.stationId, c.id, outletId)))) {
        await this.menuApi.updateCategory(category.id, {
          name: category.name, slug: category.slug, description: category.description, sortOrder: category.sortOrder, isActive: category.isActive,
          defaults: {
            taxCategory: category.defaultTaxCategory ?? null, prepMinutes: category.defaultPrepMinutes ?? null,
            kitchens: [...(category.kitchens ?? []).filter((k) => k.outletId !== outletId), { outletId, stationId }]
          }
        });
      }
      await this.loadAll();
      this.successMessage.set(`${this.outlets().find((o) => o.id === outletId)?.name ?? 'The outlet'} has a kitchen for every category.`);
      return true;
    });
    return result === true;
  }

  /** Moves the dishes of a category to another one, then deletes it. */
  async moveDishesAndDeleteCategory(categoryId: string, toCategoryId: string): Promise<boolean> {
    const result = await this.runMutation(async () => {
      const dishes = this.items().filter((item) => item.categoryId === categoryId && !item.archivedAt);
      if (dishes.length > 0) {
        const moved = await this.menuApi.bulkEditDishes({ dishes: dishes.map((item) => ({ id: item.id, expectedUpdatedAt: item.updatedAt })), categoryId: toCategoryId });
        if (moved.problems.length > 0) throw new Error(moved.problems[0].message);
      }
      await this.menuApi.deleteCategory(categoryId);
      await this.loadAll();
      this.successMessage.set('Dishes moved and category deleted.');
      return true;
    });
    return result === true;
  }

  async loadAll(): Promise<void> {
    const generation = ++this.loadGeneration;
    this.loading.set(true);
    this.loadError.set(null);
    this.errorMessage.set(null);
    try {
      const [outlets, stations, categories, items, taxCategories, sharedAddonGroups, timedMenus] = await Promise.all([
        this.menuApi.getOutlets(),
        this.menuApi.getKitchenStations(),
        this.menuApi.getCategories(this.includeArchived()),
        this.menuApi.getMenuItems({
          outletId: this.selectedOutletId(),
          includeArchived: this.includeArchived()
        }),
        // The menu stays usable without them; only the missing tax rule warnings are lost.
        this.menuApi.getTaxCategories().catch(() => null),
        this.canManageMenu() ? this.menuApi.getSharedAddonGroups().catch(() => []) : [],
        this.canManageMenu() ? this.menuApi.getTimedMenus().catch(() => []) : []
      ]);
      if (generation !== this.loadGeneration) return;
      this.outlets.set(outlets);
      this.stations.set(stations);
      this.categories.set(categories);
      this.items.set(items);
      this.taxCategories.set(taxCategories);
      this.sharedAddonGroups.set(sharedAddonGroups);
      this.timedMenus.set(timedMenus);
    } catch (error) {
      if (generation === this.loadGeneration) this.loadError.set(extractApiErrorMessage(error));
    } finally {
      if (generation === this.loadGeneration) this.loading.set(false);
    }
  }

  async setOutlet(outletId: string | null): Promise<void> {
    this.selectedOutletId.set(outletId);
    await this.reloadItems();
  }

  async setIncludeArchived(includeArchived: boolean): Promise<void> {
    this.includeArchived.set(includeArchived);
    await this.loadAll();
  }

  async reloadItems(): Promise<void> {
    await this.loadAll();
  }

  async createOrUpdateItem(
    itemId: string | null,
    request: UpsertMenuItemRequest,
    outletOverrides?: { outletId: string; request: UpsertOutletMenuItemRequest }[]
  ): Promise<MenuItem | null> {
    return this.runMutation(async () => {
      const saved = itemId
        ? await this.menuApi.updateMenuItem(itemId, request)
        : await this.menuApi.createMenuItem(request);

      if (outletOverrides && outletOverrides.length > 0) {
        await Promise.all(
          outletOverrides.map((entry) =>
            this.menuApi.upsertOutletOverride(saved.id, entry.outletId, entry.request)
          )
        );
      }

      this.successMessage.set(itemId ? 'Dish updated.' : 'Dish created.');
      await this.reloadItems();
      return saved;
    });
  }

  async saveOutletOverride(
    itemId: string,
    outletId: string,
    request: UpsertOutletMenuItemRequest
  ): Promise<boolean> {
    const result = await this.runMutation(async () => {
      await this.menuApi.upsertOutletOverride(itemId, outletId, request);
      this.successMessage.set('Outlet override saved.');
      await this.reloadItems();
      return true;
    });
    return result === true;
  }

  async toggleStock(item: MenuItem, reason?: string | null, until: SoldOutUntil = null): Promise<boolean> {
    const nextAvailable = !this.effectiveAvailability(item);
    const selectedOutlet = this.selectedOutletId();
    const result = await this.runMutation(async () => {
      if (selectedOutlet) {
        await this.menuApi.toggleOutletAvailability(item.id, selectedOutlet, {
          isAvailable: nextAvailable,
          reason: reason ?? null,
          ...(until && !nextAvailable ? { until } : {})
        });
      } else {
        await this.menuApi.toggleAvailability(item.id, {
          isAvailable: nextAvailable,
          outletId: null,
          reason: reason ?? null,
          ...(until && !nextAvailable ? { until } : {})
        });
      }
      this.successMessage.set(
        nextAvailable ? `${item.name} is back in stock.` : `${item.name} is marked sold out.`
      );
      await this.reloadItems();
      return true;
    });
    return result === true;
  }

  async loadAvailabilityLogs(itemId: string): Promise<MenuAvailabilityLog[]> {
    this.errorMessage.set(null);
    try {
      const logs = await this.menuApi.getAvailabilityLogs(itemId);
      this.availabilityLogs.set(logs);
      return logs;
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
      return [];
    }
  }

  async setItemArchived(itemId: string, archived: boolean): Promise<boolean> {
    const result = await this.runMutation(async () => {
      await this.menuApi.setMenuItemArchived(itemId, archived);
      this.successMessage.set(archived ? 'Dish archived.' : 'Dish restored and back in stock.');
      await this.reloadItems();
      return true;
    });
    return result === true;
  }

  async deleteItem(itemId: string): Promise<boolean> {
    const result = await this.runMutation(async () => {
      await this.menuApi.deleteMenuItem(itemId);
      this.successMessage.set('Dish deleted.');
      await this.reloadItems();
      return true;
    });
    return result === true;
  }

  async saveCategory(categoryId: string | null, request: UpsertMenuCategoryRequest): Promise<boolean> {
    const result = await this.runMutation(async () => {
      if (categoryId) {
        await this.menuApi.updateCategory(categoryId, request);
        this.successMessage.set('Category updated.');
      } else {
        await this.menuApi.createCategory(request);
        this.successMessage.set('Category created.');
      }
      await this.loadAll();
      return true;
    });
    return result === true;
  }

  async reorderCategories(items: CategorySortOrderItem[]): Promise<boolean> {
    const result = await this.runMutation(async () => {
      const updated = await this.menuApi.reorderCategories({ items });
      this.categories.set(updated);
      this.successMessage.set('Category order updated.');
      return true;
    });
    return result === true;
  }

  async setCategoryArchived(categoryId: string, archived: boolean): Promise<boolean> {
    const result = await this.runMutation(async () => {
      await this.menuApi.setCategoryArchived(categoryId, archived);
      this.successMessage.set(archived ? 'Category archived.' : 'Category restored.');
      await this.loadAll();
      return true;
    });
    return result === true;
  }

  async deleteCategory(categoryId: string): Promise<boolean> {
    const result = await this.runMutation(async () => {
      await this.menuApi.deleteCategory(categoryId);
      this.successMessage.set('Category deleted.');
      await this.loadAll();
      return true;
    });
    return result === true;
  }

  async saveOutlet(outletId: string | null, request: UpsertOutletRequest): Promise<boolean> {
    const result = await this.runMutation(async () => {
      if (outletId) {
        await this.menuApi.updateOutlet(outletId, request);
      } else {
        await this.menuApi.createOutlet(request);
      }
      await this.loadAll();
      return true;
    });
    return result === true;
  }

  async saveStation(stationId: string | null, request: UpsertKitchenStationRequest): Promise<boolean> {
    const result = await this.runMutation(async () => {
      if (stationId) {
        await this.menuApi.updateKitchenStation(stationId, request);
      } else {
        await this.menuApi.createKitchenStation(request);
      }
      await this.loadAll();
      return true;
    });
    return result === true;
  }

  async deleteStation(stationId: string, leaveDishesWithoutStation: boolean): Promise<boolean> {
    const result = await this.runMutation(async () => {
      await this.menuApi.deleteKitchenStation(stationId, leaveDishesWithoutStation);
      await this.loadAll();
      return true;
    });
    return result === true;
  }

  private async runMutation<T>(action: () => Promise<T>): Promise<T | null> {
    if (this.saving() || this.loading() || this.loadError()) return null;
    this.saving.set(true);
    this.errorMessage.set(null);
    this.successMessage.set(null);
    try {
      return await action();
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
      return null;
    } finally {
      this.saving.set(false);
    }
  }
}
