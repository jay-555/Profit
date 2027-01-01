import { PageStateComponent } from '../../shared/ui/page-state.component';
import { DatePipe, DecimalPipe } from '@angular/common';
import {
  Component,
  HostListener,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { InventoryStore } from './inventory.store';
import { SupplyComponent } from './supply.component';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import {
  AdjustInventoryRequest,
  InventoryItem,
  InventorySupplier,
  OutletStockItem,
  RecipeIngredientInput,
  RestockInventoryRequest,
  UpdateOutletParRequest,
  UpsertInventoryItemRequest,
  UpsertInventorySupplierRequest
} from './models/inventory.models';

@Component({
  selector: 'app-inventory',
  standalone: true,
  imports: [FormsModule, DatePipe, DecimalPipe, SupplyComponent, OperationsHeaderComponent, PageStateComponent],
  templateUrl: './inventory.component.html',
  styleUrl: './inventory.component.css'
})
export class InventoryComponent implements OnInit {
  readonly store = inject(InventoryStore);
  readonly tenantService = inject(TenantService);
  readonly outletSelection = inject(OutletSelectionService);

  readonly defaultStores = [
    'Dry Store',
    'Cold Room',
    'Dairy & Fresh',
    'Produce',
    'Bar',
    'Packaging'
  ];

  readonly activeTab = signal<'stock' | 'catalog' | 'recipes' | 'ledger' | 'supply'>('stock');
  readonly drawerError = signal<string | null>(null);

  readonly restockTarget = signal<OutletStockItem | null>(null);
  restockForm: Omit<RestockInventoryRequest, 'unitCost'> & { unitCost: number | null } = {
    quantity: 1,
    unitCost: 0,
    movementType: 'grn_receipt',
    reason: ''
  };

  readonly adjustTarget = signal<OutletStockItem | null>(null);
  adjustForm: AdjustInventoryRequest = {
    movementType: 'wastage',
    quantity: 1,
    reason: ''
  };

  readonly parTarget = signal<OutletStockItem | null>(null);
  parForm: UpdateOutletParRequest = { parLevel: 0, reorderPoint: 0 };

  readonly itemDrawerOpen = signal(false);
  readonly editingItemId = signal<string | null>(null);
  itemForm: UpsertInventoryItemRequest = {
    name: '',
    sku: '',
    storeCategory: 'Dry Store',
    baseUnit: 'kg',
    defaultSupplierId: null,
    isActive: true,
    initialParLevel: 0,
    initialReorderPoint: 0
  };

  readonly supplierDrawerOpen = signal(false);
  readonly editingSupplierId = signal<string | null>(null);
  supplierForm: UpsertInventorySupplierRequest = {
    name: '',
    contactName: '',
    phone: '',
    email: '',
    gstNumber: '',
    isActive: true
  };

  readonly selectedRecipeMenuItemId = signal<string | null>(null);
  readonly selectedRecipeVariantId = signal<string | null>(null);
  readonly recipeDraftLines = signal<RecipeIngredientInput[]>([]);
  readonly selectedRecipeDish = computed(() => {
    const id = this.selectedRecipeMenuItemId();
    return id ? this.store.menuItems().find((m) => m.id === id) ?? null : null;
  });
  readonly selectedRecipeVariants = computed(() => this.selectedRecipeDish()?.variants ?? []);
  readonly sellingPrice = signal<number | null>(null);
  readonly recipeCost = computed(() => {
    const dish = this.selectedRecipeDish();
    const outlet = this.store.selectedOutletId();
    const lines = this.recipeLinesForDish();
    if (!dish || !outlet || !lines.length) return null;
    const stock = new Map(this.store.stock().filter(item => item.outletId === outlet)
      .map(item => [item.inventoryItemId, item]));
    const scale = { kg: 1000, g: 1, l: 1000, ml: 1, pcs: 1 };
    const family = { kg: 'mass', g: 'mass', l: 'volume', ml: 'volume', pcs: 'pieces' };
    let cost = 0;
    for (const line of lines) {
      const ingredient = stock.get(line.inventoryItemId);
      if (!ingredient || ingredient.avgUnitCost <= 0 || family[line.unit] !== family[ingredient.baseUnit]) return null;
      cost += line.quantityRequired * ingredient.avgUnitCost * scale[line.unit] / scale[ingredient.baseUnit];
    }
    return cost;
  });
  readonly shortages = computed(() => this.store.stock()
    .filter(item => item.outletId === this.store.selectedOutletId() && item.stockLevel !== 'healthy')
    .sort((a,b) => (b.parLevel - b.quantityOnHand) - (a.parLevel - a.quantityOnHand)));
  readonly recipeLinesForDish = computed(() => {
    const id = this.selectedRecipeMenuItemId();
    const variantId = this.selectedRecipeVariantId();
    return id
      ? this.store.recipes().filter((r) => r.menuItemId === id && (r.variantId ?? null) === variantId)
      : [];
  });

  private initialized = false;

  constructor() {
    effect(() => {
      this.selectedRecipeMenuItemId();
      this.selectedRecipeVariantId();
      this.store.selectedOutletId();
      this.sellingPrice.set(null);
    });
    effect(() => {
      const outletId = this.outletSelection.selected()?.id ?? null;
      if (this.initialized) {
        untracked(() => {
          this.restockTarget.set(null);
          this.adjustTarget.set(null);
          this.parTarget.set(null);
          this.drawerError.set(null);
          if (outletId) {
            void this.store.loadOutletScope(outletId);
          } else {
            this.store.stock.set([]);
            this.store.movements.set([]);
          }
        });
      }
    });
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.restockTarget.set(null);
    this.adjustTarget.set(null);
    this.parTarget.set(null);
    this.itemDrawerOpen.set(false);
    this.supplierDrawerOpen.set(false);
  }

  async ngOnInit(): Promise<void> {
    this.initialized = true;
    await this.store.loadAll();
  }

  closeDrawers(event: MouseEvent): void {
    if (event.target !== event.currentTarget) return;
    this.onEscape();
  }

  levelLabel(row: OutletStockItem): string {
    if (row.stockLevel === 'healthy') return 'In Stock';
    if (row.stockLevel === 'low') return 'Low';
    return 'Critical';
  }

  openRestockDrawer(row: OutletStockItem): void {
    this.drawerError.set(null);
    this.restockTarget.set(row);
    const idempotencyKey =
      globalThis.crypto?.randomUUID?.() ??
      `grn-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    this.restockForm = {
      quantity: Math.max(1, row.parLevel - row.quantityOnHand || 1),
      unitCost: row.avgUnitCost,
      movementType: 'grn_receipt',
      reason: '',
      idempotencyKey
    };
  }

  async submitRestock(): Promise<void> {
    const row = this.restockTarget();
    if (!row) return;
    if (Number(this.restockForm.quantity) <= 0) {
      this.drawerError.set('Quantity must be greater than zero.');
      return;
    }
    const { unitCost } = this.restockForm;
    if (unitCost == null || !Number.isFinite(unitCost)) {
      this.drawerError.set('Enter a unit cost. Use 0 for free stock.');
      return;
    }
    if (unitCost < 0) {
      this.drawerError.set('Unit cost must be non-negative.');
      return;
    }
    const ok = await this.store.restock(
      row.inventoryItemId,
      {
        ...this.restockForm,
        quantity: Number(this.restockForm.quantity),
        unitCost
      },
      row.outletId
    );
    if (ok) this.restockTarget.set(null);
    else this.drawerError.set(this.store.errorMessage());
  }

  openAdjustDrawer(row: OutletStockItem): void {
    this.drawerError.set(null);
    this.adjustTarget.set(row);
    this.adjustForm = {
      movementType: 'wastage',
      quantity: 1,
      reason: '',
      expectedVersion: row.version ?? 0
    };
  }

  async submitAdjust(): Promise<void> {
    const row = this.adjustTarget();
    if (!row) return;
    if (!this.adjustForm.reason.trim()) {
      this.drawerError.set('Reason is required for wastage or stock adjustment.');
      return;
    }
    const ok = await this.store.adjustStock(
      row.inventoryItemId,
      {
        ...this.adjustForm,
        quantity: Number(this.adjustForm.quantity),
        expectedVersion: row.version ?? this.adjustForm.expectedVersion ?? 0
      },
      row.outletId
    );
    if (ok) this.adjustTarget.set(null);
    else this.drawerError.set(this.store.errorMessage());
  }

  openParDrawer(row: OutletStockItem): void {
    this.drawerError.set(null);
    this.parTarget.set(row);
    this.parForm = { parLevel: row.parLevel, reorderPoint: row.reorderPoint };
  }

  async submitPar(): Promise<void> {
    const row = this.parTarget();
    if (!row) return;
    const ok = await this.store.updatePar(
      row.inventoryItemId,
      {
        parLevel: Number(this.parForm.parLevel || 0),
        reorderPoint: Number(this.parForm.reorderPoint || 0)
      },
      row.outletId
    );
    if (ok) this.parTarget.set(null);
    else this.drawerError.set(this.store.errorMessage());
  }

  openNewItemDrawer(): void {
    this.drawerError.set(null);
    this.editingItemId.set(null);
    this.itemForm = {
      name: '',
      sku: '',
      storeCategory: 'Dry Store',
      baseUnit: 'kg',
      defaultSupplierId: null,
      isActive: true,
      initialParLevel: 0,
      initialReorderPoint: 0
    };
    this.itemDrawerOpen.set(true);
  }

  openEditItemDrawer(item: InventoryItem): void {
    this.drawerError.set(null);
    this.editingItemId.set(item.id);
    this.itemForm = {
      name: item.name,
      sku: item.sku ?? '',
      storeCategory: item.storeCategory,
      baseUnit: item.baseUnit,
      defaultSupplierId: item.defaultSupplierId,
      isActive: item.isActive
    };
    this.itemDrawerOpen.set(true);
  }

  async submitItem(): Promise<void> {
    if (!this.itemForm.name.trim()) {
      this.drawerError.set('Ingredient name is required.');
      return;
    }
    const ok = await this.store.saveItem(this.editingItemId(), this.itemForm);
    if (ok) this.itemDrawerOpen.set(false);
    else this.drawerError.set(this.store.errorMessage());
  }

  openNewSupplierDrawer(): void {
    this.drawerError.set(null);
    this.editingSupplierId.set(null);
    this.supplierForm = {
      name: '',
      contactName: '',
      phone: '',
      email: '',
      gstNumber: '',
      isActive: true
    };
    this.supplierDrawerOpen.set(true);
  }

  openEditSupplierDrawer(sup: InventorySupplier): void {
    this.drawerError.set(null);
    this.editingSupplierId.set(sup.id);
    this.supplierForm = {
      name: sup.name,
      contactName: sup.contactName ?? '',
      phone: sup.phone ?? '',
      email: sup.email ?? '',
      gstNumber: sup.gstNumber ?? '',
      isActive: sup.isActive
    };
    this.supplierDrawerOpen.set(true);
  }

  async submitSupplier(): Promise<void> {
    if (!this.supplierForm.name.trim()) {
      this.drawerError.set('Supplier name is required.');
      return;
    }
    const ok = await this.store.saveSupplier(this.editingSupplierId(), this.supplierForm);
    if (ok) this.supplierDrawerOpen.set(false);
    else this.drawerError.set(this.store.errorMessage());
  }

  selectRecipeDish(menuItemId: string | null): void {
    this.selectedRecipeMenuItemId.set(menuItemId);
    this.selectedRecipeVariantId.set(null);
    this.loadDraftLinesForSelection();
  }

  selectRecipeVariant(variantId: string | null): void {
    this.selectedRecipeVariantId.set(variantId || null);
    this.loadDraftLinesForSelection();
  }

  private loadDraftLinesForSelection(): void {
    const menuItemId = this.selectedRecipeMenuItemId();
    const variantId = this.selectedRecipeVariantId();
    if (!menuItemId) {
      this.recipeDraftLines.set([]);
      return;
    }
    const existing = this.store
      .recipes()
      .filter((r) => r.menuItemId === menuItemId && (r.variantId ?? null) === variantId)
      .map((r) => ({
        inventoryItemId: r.inventoryItemId,
        quantityRequired: r.quantityRequired,
        unit: r.unit,
        variantId
      }));
    this.recipeDraftLines.set(existing);
  }

  addRecipeLine(): void {
    const firstIng = this.store.items()[0];
    if (!firstIng) return;
    const variantId = this.selectedRecipeVariantId();
    this.recipeDraftLines.update((lines) => [
      ...lines,
      { inventoryItemId: firstIng.id, quantityRequired: 0.1, unit: firstIng.baseUnit, variantId }
    ]);
  }

  syncRecipeUnit(index: number): void {
    const lines = [...this.recipeDraftLines()];
    const ing = this.store.items().find((i) => i.id === lines[index].inventoryItemId);
    if (ing) {
      lines[index] = { ...lines[index], unit: ing.baseUnit };
      this.recipeDraftLines.set(lines);
    }
  }

  removeRecipeLine(index: number): void {
    this.recipeDraftLines.update((lines) => lines.filter((_, i) => i !== index));
  }

  async saveRecipe(): Promise<void> {
    const dishId = this.selectedRecipeMenuItemId();
    if (!dishId) return;
    const variantId = this.selectedRecipeVariantId();
    const otherVariantLines: RecipeIngredientInput[] = this.store
      .recipes()
      .filter((r) => r.menuItemId === dishId && (r.variantId ?? null) !== variantId)
      .map((r) => ({
        inventoryItemId: r.inventoryItemId,
        quantityRequired: r.quantityRequired,
        unit: r.unit,
        variantId: r.variantId
      }));
    const currentLines: RecipeIngredientInput[] = this.recipeDraftLines().map((l) => ({
      ...l,
      variantId,
      quantityRequired: Number(l.quantityRequired)
    }));
    await this.store.saveRecipe(dishId, [...otherVariantLines, ...currentLines]);
  }

  exportCsv(): void {
    const rows = this.store.filteredStock().map((r) =>
      [r.name, r.sku ?? '', r.storeCategory, r.quantityOnHand, r.baseUnit, r.parLevel, r.avgUnitCost, r.stockLevel]
        .map((val) => `"${String(val).replaceAll('"', '""')}"`)
        .join(',')
    );
    const csv = ['Name,SKU,Store,OnHand,Unit,ParLevel,AvgUnitCost,Level', ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pantry-stock.csv';
    link.click();
    URL.revokeObjectURL(url);
  }
}
