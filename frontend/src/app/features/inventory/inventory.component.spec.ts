import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DESK_ACCESS } from '../../core/auth/desk-access';
import { InventoryApiService } from '../../core/inventory/inventory-api.service';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { AppRole, ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { TenantSummary } from '../../core/models/tenant.models';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { InventoryComponent } from './inventory.component';
import { InventoryItem, InventorySupplier, OutletStockItem } from './models/inventory.models';

describe('InventoryComponent & InventoryStore & RBAC', () => {
  const supplierA: InventorySupplier = {
    id: 'sup-1',
    tenantId: 'tenant-1',
    name: 'Fresh Farm Dairy',
    contactName: 'Ramesh',
    phone: '9999900000',
    email: 'ramesh@fresh.local',
    gstNumber: null,
    isActive: true,
    createdAt: '2026-12-07T00:00:00Z',
    updatedAt: '2026-12-07T00:00:00Z'
  };

  const itemButter: InventoryItem = {
    id: 'inv-1',
    tenantId: 'tenant-1',
    name: 'Cultured Butter',
    sku: 'DRY-BUT-01',
    storeCategory: 'Dairy & Fresh',
    baseUnit: 'kg',
    defaultSupplierId: 'sup-1',
    defaultSupplierName: 'Fresh Farm Dairy',
    isActive: true,
    createdAt: '2026-12-07T00:00:00Z',
    updatedAt: '2026-12-07T00:00:00Z'
  };

  const healthyStock: OutletStockItem = {
    inventoryItemId: 'inv-1',
    tenantId: 'tenant-1',
    outletId: 'outlet-1',
    name: 'Cultured Butter',
    sku: 'DRY-BUT-01',
    storeCategory: 'Dairy & Fresh',
    baseUnit: 'kg',
    supplierName: 'Fresh Farm Dairy',
    quantityOnHand: 12,
    parLevel: 15,
    reorderPoint: 4,
    avgUnitCost: 520,
    valuation: 6240,
    stockLevel: 'healthy',
    lastRestockedAt: '2026-12-07T08:00:00Z',
    updatedAt: '2026-12-07T08:00:00Z',
    version: 3
  };

  const criticalStock: OutletStockItem = {
    inventoryItemId: 'inv-2',
    tenantId: 'tenant-1',
    outletId: 'outlet-1',
    name: 'Olive Oil Pomace',
    sku: 'DRY-OIL-02',
    storeCategory: 'Dry Store',
    baseUnit: 'l',
    supplierName: 'Metro Pantry',
    quantityOnHand: 0,
    parLevel: 20,
    reorderPoint: 5,
    avgUnitCost: 480,
    valuation: 0,
    stockLevel: 'critical',
    lastRestockedAt: null,
    updatedAt: '2026-12-07T08:00:00Z',
    version: 1
  };

  function setup(role: AppRole): {
    fixture: ComponentFixture<InventoryComponent>;
    component: InventoryComponent;
    inventoryApi: jasmine.SpyObj<InventoryApiService>;
    selectedOutlet: ReturnType<typeof signal<{ id: string; tenantId: string; name: string; isActive: boolean }>>;
  } {
    const inventoryApi = jasmine.createSpyObj<InventoryApiService>('InventoryApiService', [
      'getSuppliers',
      'createSupplier',
      'updateSupplier',
      'getItems',
      'createItem',
      'updateItem',
      'getStock',
      'updatePar',
      'restock',
      'adjustStock',
      'getMovements',
      'getRecipes',
      'saveRecipe'
    ]);
    inventoryApi.getSuppliers.and.resolveTo([supplierA]);
    inventoryApi.getItems.and.resolveTo([itemButter]);
    inventoryApi.getStock.and.resolveTo([healthyStock, criticalStock]);
    inventoryApi.getMovements.and.resolveTo([]);
    inventoryApi.getRecipes.and.resolveTo([]);

    const menuApi = jasmine.createSpyObj<MenuApiService>('MenuApiService', ['getMenuItems']);
    menuApi.getMenuItems.and.resolveTo([]);

    const activeTenant = signal<TenantSummary | null>({
      tenantId: 'tenant-1',
      name: 'Bistro 99',
      slug: 'bistro-99',
      role,
      permissions: [...ROLE_PERMISSIONS[role]]
    });

    const selectedOutlet = signal({
      id: 'outlet-1',
      tenantId: 'tenant-1',
      name: 'Indiranagar',
      isActive: true
    });

    TestBed.configureTestingModule({
      imports: [InventoryComponent],
      providers: [
        provideRouter([]),
        { provide: InventoryApiService, useValue: inventoryApi },
        { provide: MenuApiService, useValue: menuApi },
        {
          provide: OutletSelectionService,
          useValue: { selected: selectedOutlet.asReadonly() }
        },
        {
          provide: TenantService,
          useValue: { activeTenant: activeTenant.asReadonly() }
        }
      ]
    });

    const fixture = TestBed.createComponent(InventoryComponent);
    return { fixture, component: fixture.componentInstance, inventoryApi, selectedOutlet };
  }

  it('grants inventory:read to all roles and inventory:manage only to owner and admin', () => {
    expect(DESK_ACCESS.inventory).toBe('inventory:read');
    expect(DESK_ACCESS.inventoryManage).toBe('inventory:manage');
    expect(ROLE_PERMISSIONS.owner).toContain('inventory:manage');
    expect(ROLE_PERMISSIONS.admin).toContain('inventory:manage');
    expect(ROLE_PERMISSIONS.staff).toContain('inventory:read');
    expect(ROLE_PERMISSIONS.staff).not.toContain('inventory:manage');
    expect(ROLE_PERMISSIONS.viewer).toContain('inventory:read');
    expect(ROLE_PERMISSIONS.viewer).not.toContain('inventory:manage');
  });

  it('shows Read-Only View and hides write controls for staff and viewer', async () => {
    for (const role of ['staff', 'viewer'] as const) {
      TestBed.resetTestingModule();
      const { fixture } = setup(role);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const root = fixture.nativeElement as HTMLElement;
      const text = root.textContent ?? '';
      const buttonLabels = Array.from(root.querySelectorAll('button')).map((b) =>
        b.textContent?.trim()
      );
      expect(text).toContain('Read-Only View');
      expect(buttonLabels).not.toContain('+ Add Ingredient');
      expect(buttonLabels).not.toContain('Restock');
      expect(buttonLabels).not.toContain('Wastage / Audit');
      expect(buttonLabels).not.toContain('Par');
    }
  });

  it('computes shortCount, totalValuation, and filters stock by level, category, and search', async () => {
    const { fixture, component } = setup('owner');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.store.shortCount()).toBe(1);
    expect(component.store.totalValuation()).toBe(6240);

    component.store.levelFilter.set('critical');
    expect(component.store.filteredStock().map((s) => s.inventoryItemId)).toEqual(['inv-2']);

    component.store.levelFilter.set('all');
    component.store.storeCategoryFilter.set('Dairy & Fresh');
    expect(component.store.filteredStock().map((s) => s.inventoryItemId)).toEqual(['inv-1']);

    component.store.storeCategoryFilter.set('all');
    component.store.searchQuery.set('pomace');
    expect(component.store.filteredStock().map((s) => s.inventoryItemId)).toEqual(['inv-2']);
  });

  it('validates drawer forms and closes drawers on Escape', async () => {
    const { fixture, component, inventoryApi } = setup('admin');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    component.openRestockDrawer(criticalStock);
    component.restockForm.quantity = 3;
    component.restockForm.unitCost = null;
    await component.submitRestock();
    expect(component.drawerError()).toContain('Enter a unit cost');
    expect(inventoryApi.restock).not.toHaveBeenCalled();

    component.restockForm.quantity = 0;
    await component.submitRestock();
    expect(component.drawerError()).toBe('Quantity must be greater than zero.');
    expect(inventoryApi.restock).not.toHaveBeenCalled();

    component.openAdjustDrawer(healthyStock);
    component.adjustForm.reason = '   ';
    await component.submitAdjust();
    expect(component.drawerError()).toBe('Reason is required for wastage or stock adjustment.');
    expect(inventoryApi.adjustStock).not.toHaveBeenCalled();

    component.onEscape();
    expect(component.restockTarget()).toBeNull();
    expect(component.adjustTarget()).toBeNull();
  });

  it('clears stale drawers and drops out-of-order responses on outlet switch', async () => {
    const { fixture, component, inventoryApi, selectedOutlet } = setup('owner');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    component.openRestockDrawer(criticalStock);
    expect(component.restockForm.idempotencyKey).toBeTruthy();

    let resolveOutlet1!: (rows: OutletStockItem[]) => void;
    const delayedOutlet1 = new Promise<OutletStockItem[]>((res) => {
      resolveOutlet1 = res;
    });
    const outlet2Row: OutletStockItem = { ...healthyStock, outletId: 'outlet-2', quantityOnHand: 99 };

    inventoryApi.getStock.and.callFake((outletId: string) =>
      outletId === 'outlet-1' ? delayedOutlet1 : Promise.resolve([outlet2Row])
    );
    inventoryApi.getMovements.and.resolveTo([]);

    const load1 = component.store.loadOutletScope('outlet-1');
    selectedOutlet.set({ id: 'outlet-2', tenantId: 'tenant-1', name: 'Koramangala', isActive: true });
    fixture.detectChanges();
    await component.store.loadOutletScope('outlet-2');

    // Open drawer was automatically closed on outlet change
    expect(component.restockTarget()).toBeNull();

    // Resolving the delayed outlet-1 response must not overwrite outlet-2 stock
    resolveOutlet1([criticalStock]);
    await load1;
    expect(component.store.stock()).toEqual([outlet2Row]);
  });
});
