import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { InventoryApiService } from '../../core/inventory/inventory-api.service';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { MenuItem } from '../menu/models/menu.models';
import {
  AdjustInventoryRequest,
  InventoryItem,
  InventoryMovement,
  InventoryStockLevel,
  InventorySupplier,
  MenuItemRecipeLine,
  OutletStockItem,
  RecipeIngredientInput,
  RestockInventoryRequest,
  UpdateOutletParRequest,
  UpsertInventoryItemRequest,
  UpsertInventorySupplierRequest
} from './models/inventory.models';

@Injectable({ providedIn: 'root' })
export class InventoryStore {
  private readonly api = inject(InventoryApiService);
  private readonly menuApi = inject(MenuApiService);
  private readonly permissionService = inject(PermissionService);
  private readonly outletSelection = inject(OutletSelectionService);

  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  readonly suppliers = signal<InventorySupplier[]>([]);
  readonly items = signal<InventoryItem[]>([]);
  readonly stock = signal<OutletStockItem[]>([]);
  readonly movements = signal<InventoryMovement[]>([]);
  readonly recipes = signal<MenuItemRecipeLine[]>([]);
  readonly menuItems = signal<MenuItem[]>([]);

  private loadAllSeq = 0;
  private outletScopeSeq = 0;

  readonly levelFilter = signal<'all' | InventoryStockLevel>('all');
  readonly storeCategoryFilter = signal('all');
  readonly searchQuery = signal('');

  readonly selectedOutletId = computed(() => this.outletSelection.selected()?.id ?? null);
  readonly canManageInventory = computed(() =>
    this.permissionService.hasPermission('inventory:manage')
  );

  readonly storeCategories = computed(() => {
    const unique = new Set<string>(this.stock().map((s) => s.storeCategory));
    return [...unique].sort((a, b) => a.localeCompare(b));
  });

  readonly shortCount = computed(
    () => this.stock().filter((s) => s.stockLevel !== 'healthy').length
  );

  readonly totalValuation = computed(() =>
    Math.round(this.stock().reduce((sum, s) => sum + s.valuation, 0))
  );

  readonly filteredStock = computed(() => {
    const level = this.levelFilter();
    const cat = this.storeCategoryFilter();
    const q = this.searchQuery().trim().toLowerCase();

    return this.stock().filter((s) => {
      if (level !== 'all' && s.stockLevel !== level) return false;
      if (cat !== 'all' && s.storeCategory !== cat) return false;
      if (q) {
        const hit =
          s.name.toLowerCase().includes(q) ||
          (s.sku?.toLowerCase().includes(q) ?? false) ||
          (s.supplierName?.toLowerCase().includes(q) ?? false);
        if (!hit) return false;
      }
      return true;
    });
  });

  async loadAll(): Promise<void> {
    const seq = ++this.loadAllSeq;
    this.loading.set(true);
    this.errorMessage.set(null);
    const outletId = this.selectedOutletId();
    try {
      const [suppliers, items, recipes, menuItems] = await Promise.all([
        this.api.getSuppliers(),
        this.api.getItems(),
        this.api.getRecipes(),
        this.menuApi.getMenuItems()
      ]);
      if (seq !== this.loadAllSeq) return;
      this.suppliers.set(suppliers);
      this.items.set(items);
      this.recipes.set(recipes);
      this.menuItems.set(menuItems);

      const currentOutletId = this.selectedOutletId();
      if (currentOutletId) {
        await this.loadOutletScope(currentOutletId);
      } else {
        this.outletScopeSeq++;
        this.stock.set([]);
        this.movements.set([]);
      }
    } catch (error) {
      if (seq !== this.loadAllSeq) return;
      this.errorMessage.set(this.formatError(error));
    } finally {
      if (seq === this.loadAllSeq) {
        this.loading.set(false);
      }
    }
  }

  async loadOutletScope(outletId: string): Promise<void> {
    const seq = ++this.outletScopeSeq;
    this.stock.set([]);
    this.movements.set([]);
    try {
      const [stock, movements] = await Promise.all([
        this.api.getStock(outletId),
        this.api.getMovements(outletId, null, 150)
      ]);
      if (seq !== this.outletScopeSeq || this.selectedOutletId() !== outletId) {
        return;
      }
      this.stock.set(stock);
      this.movements.set(movements);
    } catch (error) {
      if (seq !== this.outletScopeSeq || this.selectedOutletId() !== outletId) {
        return;
      }
      this.errorMessage.set(this.formatError(error));
    }
  }

  async saveSupplier(
    supplierId: string | null,
    request: UpsertInventorySupplierRequest
  ): Promise<boolean> {
    const res = await this.runMutation(async () => {
      if (supplierId) {
        await this.api.updateSupplier(supplierId, request);
        this.successMessage.set('Supplier updated.');
      } else {
        await this.api.createSupplier(request);
        this.successMessage.set('Supplier created.');
      }
      await this.loadAll();
      return true;
    });
    return res === true;
  }

  async saveItem(
    itemId: string | null,
    request: UpsertInventoryItemRequest
  ): Promise<boolean> {
    const outletId = this.selectedOutletId();
    const res = await this.runMutation(async () => {
      if (itemId) {
        await this.api.updateItem(itemId, request);
        this.successMessage.set('Ingredient updated.');
      } else {
        await this.api.createItem(request, outletId);
        this.successMessage.set('Ingredient added to pantry catalog.');
      }
      await this.loadAll();
      return true;
    });
    return res === true;
  }

  async updatePar(
    itemId: string,
    request: UpdateOutletParRequest,
    targetOutletId?: string
  ): Promise<boolean> {
    const outletId = this.resolveTargetOutlet(targetOutletId);
    if (!outletId) return false;
    const res = await this.runMutation(async () => {
      await this.api.updatePar(outletId, itemId, request);
      this.successMessage.set('Par level updated.');
      if (this.selectedOutletId() === outletId) {
        await this.loadOutletScope(outletId);
      }
      return true;
    });
    return res === true;
  }

  async restock(
    itemId: string,
    request: RestockInventoryRequest,
    targetOutletId?: string
  ): Promise<boolean> {
    const outletId = this.resolveTargetOutlet(targetOutletId);
    if (!outletId) return false;
    const payload: RestockInventoryRequest = {
      ...request,
      idempotencyKey: request.idempotencyKey?.trim() || this.createIdempotencyKey()
    };
    const res = await this.runMutation(async () => {
      await this.api.restock(outletId, itemId, payload);
      this.successMessage.set('Stock received and ledger recorded.');
      if (this.selectedOutletId() === outletId) {
        await this.loadOutletScope(outletId);
      }
      return true;
    });
    return res === true;
  }

  async adjustStock(
    itemId: string,
    request: AdjustInventoryRequest,
    targetOutletId?: string
  ): Promise<boolean> {
    const outletId = this.resolveTargetOutlet(targetOutletId);
    if (!outletId) return false;
    const res = await this.runMutation(async () => {
      await this.api.adjustStock(outletId, itemId, request);
      this.successMessage.set('Stock adjustment logged.');
      if (this.selectedOutletId() === outletId) {
        await this.loadOutletScope(outletId);
      }
      return true;
    });
    return res === true;
  }

  async saveRecipe(menuItemId: string, ingredients: RecipeIngredientInput[]): Promise<boolean> {
    const res = await this.runMutation(async () => {
      await this.api.saveRecipe(menuItemId, ingredients);
      this.successMessage.set('Dish recipe saved.');
      this.recipes.set(await this.api.getRecipes());
      return true;
    });
    return res === true;
  }

  private async runMutation<T>(action: () => Promise<T>): Promise<T | null> {
    this.saving.set(true);
    this.errorMessage.set(null);
    this.successMessage.set(null);
    try {
      return await action();
    } catch (error) {
      this.errorMessage.set(this.formatError(error));
      return null;
    } finally {
      this.saving.set(false);
    }
  }

  private resolveTargetOutlet(targetOutletId?: string): string | null {
    const selected = this.selectedOutletId();
    if (!selected) {
      this.errorMessage.set('Select an outlet first.');
      return null;
    }
    if (targetOutletId && targetOutletId !== selected) {
      this.errorMessage.set('Active outlet changed before submission. Refresh and retry.');
      return null;
    }
    return selected;
  }

  private createIdempotencyKey(): string {
    return globalThis.crypto?.randomUUID?.() ?? `inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  private formatError(error: unknown): string {
    if (error instanceof HttpErrorResponse && error.status === 503) {
      const detail = error.error?.detail;
      if (typeof detail === 'string' && detail.length > 0) {
        return detail;
      }
    }
    return extractApiErrorMessage(error);
  }
}
