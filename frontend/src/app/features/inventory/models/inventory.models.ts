export type InventoryUnit = 'kg' | 'g' | 'l' | 'ml' | 'pcs';
export type InventoryStockLevel = 'healthy' | 'low' | 'critical';
export type InventoryAdjustmentType = 'wastage' | 'spoilage' | 'adjustment' | 'stock_take';

export interface InventorySupplier {
  id: string;
  tenantId: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  gstNumber: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertInventorySupplierRequest {
  name: string;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  gstNumber?: string | null;
  isActive: boolean;
}

export interface InventoryItem {
  id: string;
  tenantId: string;
  name: string;
  sku: string | null;
  storeCategory: string;
  baseUnit: InventoryUnit;
  defaultSupplierId: string | null;
  defaultSupplierName: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertInventoryItemRequest {
  name: string;
  sku?: string | null;
  storeCategory: string;
  baseUnit: InventoryUnit;
  defaultSupplierId?: string | null;
  isActive: boolean;
  initialParLevel?: number | null;
  initialReorderPoint?: number | null;
}

export interface OutletStockItem {
  inventoryItemId: string;
  tenantId: string;
  outletId: string;
  name: string;
  sku: string | null;
  storeCategory: string;
  baseUnit: InventoryUnit;
  supplierName: string | null;
  quantityOnHand: number;
  parLevel: number;
  reorderPoint: number;
  avgUnitCost: number;
  valuation: number;
  stockLevel: InventoryStockLevel;
  lastRestockedAt: string | null;
  updatedAt: string | null;
  version?: number;
}

export interface UpdateOutletParRequest {
  parLevel: number;
  reorderPoint: number;
}

export interface RestockInventoryRequest {
  quantity: number;
  unitCost: number;
  movementType: 'restock' | 'grn_receipt' | 'transfer_in';
  reason?: string | null;
  idempotencyKey?: string | null;
}

export interface AdjustInventoryRequest {
  movementType: InventoryAdjustmentType;
  quantity: number;
  reason: string;
  expectedVersion?: number | null;
}

export interface InventoryMovement {
  id: string;
  tenantId: string;
  outletId: string;
  inventoryItemId: string;
  itemName: string;
  baseUnit: InventoryUnit;
  movementType: string;
  quantityDelta: number;
  balanceAfter: number;
  unitCost: number;
  referenceType: string | null;
  referenceId: string | null;
  reason: string | null;
  actorId: string | null;
  createdAt: string;
}

export interface MenuItemRecipeLine {
  id: string;
  menuItemId: string;
  variantId: string | null;
  inventoryItemId: string;
  ingredientName: string;
  quantityRequired: number;
  unit: InventoryUnit;
  estimatedUnitCost: number;
}

export interface RecipeIngredientInput {
  inventoryItemId: string;
  quantityRequired: number;
  unit?: InventoryUnit | null;
  variantId?: string | null;
}
