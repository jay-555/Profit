export type DietaryType = 'veg' | 'non_veg' | 'egg' | 'vegan';
export type OrderType = 'takeaway' | 'delivery';

/** A takeaway or delivery price at one outlet or, without an outlet, at all of them. */
export interface OrderPrice {
  outletId: string | null;
  orderType: OrderType;
  price: number;
}

/** The station that cooks a category at one outlet, for dishes whose own station is not there. */
export interface CategoryKitchen {
  outletId: string;
  stationId: string;
}

/** What a new dish in a category starts with. */
export interface CategoryDefaults {
  taxCategory: string | null;
  prepMinutes: number | null;
  kitchens: CategoryKitchen[];
}

export interface Outlet {
  id: string;
  tenantId: string;
  name: string;
  code: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertOutletRequest {
  name: string;
  code?: string | null;
  isActive: boolean;
}

export interface KitchenStation {
  id: string;
  tenantId: string;
  outletId: string | null;
  name: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertKitchenStationRequest {
  name: string;
  outletId?: string | null;
  sortOrder: number;
  isActive: boolean;
}

/** Whether a dish is sold at an outlet and what it costs there. A null price is the usual one. */
export interface BulkOutletSetting {
  outletId: string;
  isEnabled: boolean;
  priceOverride: number | null;
}

/** With dish.expectedUpdatedAt set, changes the dish with this id. Otherwise adds one, with this id when given. */
export interface BulkAddDish {
  row: number;
  categoryName: string;
  dish: UpsertMenuItemRequest;
  id?: string;
  outlets?: BulkOutletSetting[];
}

/** Takes a list back: the added dishes and empty categories go, and the changed dishes return to what they were. */
export interface UndoBulkRequest {
  added: { id: string; expectedUpdatedAt: string }[];
  categoryIds: string[];
  changed: BulkAddDish[];
}

export interface BulkAddDishesResult {
  savedCount: number;
  newCategories: string[];
  /** One dish can have several. */
  problems: { row: number; message: string }[];
  /** Set when saved: one id for each dish sent, in the same order. */
  dishIds?: string[] | null;
  newCategoryIds?: string[] | null;
}

export interface BulkEditDishesRequest {
  /** expectedUpdatedAt is the version on screen, so an edit never lands on a dish that changed since. */
  dishes: { id: string; expectedUpdatedAt: string }[];
  categoryId?: string;
  stationId?: string;
  /** With an order type, changes that price for every outlet; without one, the usual price. */
  priceChange?: { kind: 'percent' | 'amount'; value: number; roundTo: number; orderType?: OrderType };
  isAvailable?: boolean;
  /** Limits isAvailable to one outlet. */
  outletId?: string | null;
  reason?: string | null;
  /** An empty code clears it. */
  hsnCode?: string;
  packingCharge?: number;
  taxCategory?: string;
  dietaryType?: DietaryType;
  checkOnly?: boolean;
}

/** A base price, or a variant's price when variantId is set. */
export interface BulkNewPrice {
  dishId: string;
  variantId: string | null;
  name: string;
  oldPrice: number;
  newPrice: number;
}

export interface BulkEditDishesResult {
  savedCount: number;
  prices: BulkNewPrice[];
  problems: { dishId: string; message: string }[];
}

/** A tax category a dish can use, with the outlets that have no approved tax rule for it. */
export interface MenuTaxCategory {
  name: string;
  outletsWithoutRule: string[];
}

export interface MenuCategory {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  defaultTaxCategory?: string | null;
  defaultPrepMinutes?: number | null;
  kitchens?: CategoryKitchen[] | null;
}

export interface UpsertMenuCategoryRequest {
  name: string;
  slug?: string | null;
  description?: string | null;
  sortOrder: number;
  isActive: boolean;
  /** Left out, the saved defaults stay. */
  defaults?: CategoryDefaults;
}

export interface CategorySortOrderItem {
  categoryId: string;
  sortOrder: number;
}

export interface ReorderMenuCategoriesRequest {
  items: CategorySortOrderItem[];
}

export interface MenuItemVariant {
  id: string;
  tenantId: string;
  menuItemId: string;
  name: string;
  price: number;
  costPrice: number;
  sku: string | null;
  sortOrder: number;
  isAvailable: boolean;
  orderPrices?: OrderPrice[] | null;
}

export interface UpsertMenuItemVariantRequest {
  id?: string | null;
  name: string;
  price: number;
  costPrice: number;
  sku?: string | null;
  sortOrder: number;
  isAvailable: boolean;
  /** Left out, the saved prices stay. */
  orderPrices?: OrderPrice[];
}

export interface ModifierOption {
  id: string;
  tenantId: string;
  modifierGroupId: string;
  name: string;
  price: number;
  dietaryType: DietaryType;
  isAvailable: boolean;
  sortOrder: number;
}

export interface UpsertModifierOptionRequest {
  id?: string | null;
  name: string;
  price: number;
  dietaryType: DietaryType;
  isAvailable: boolean;
  sortOrder: number;
}

export interface ModifierGroup {
  id: string;
  tenantId: string;
  menuItemId: string;
  name: string;
  minSelections: number;
  maxSelections: number;
  sortOrder: number;
  options: ModifierOption[];
  /** The shared group this one follows. Without it, the group belongs to this dish alone. */
  sharedGroupId?: string | null;
}

export interface UpsertModifierGroupRequest {
  id?: string | null;
  name: string;
  minSelections: number;
  maxSelections: number;
  sortOrder: number;
  options: UpsertModifierOptionRequest[];
  sharedGroupId?: string | null;
}

export interface OutletMenuItemOverride {
  id: string;
  tenantId: string;
  outletId: string;
  menuItemId: string;
  isEnabled: boolean;
  isAvailable: boolean;
  priceOverride: number | null;
  updatedBy: string | null;
  updatedAt: string;
}

export interface UpsertOutletMenuItemRequest {
  isEnabled: boolean;
  isAvailable: boolean;
  priceOverride?: number | null;
  reason?: string | null;
}

export interface MenuItem {
  id: string;
  tenantId: string;
  categoryId: string;
  categoryName: string;
  stationId: string | null;
  stationName: string | null;
  name: string;
  shortCode: string | null;
  description: string | null;
  imageUrl: string | null;
  dietaryType: DietaryType;
  isBestseller: boolean;
  isAvailable: boolean;
  basePrice: number;
  /** The price is not fixed: staff enter it each time the dish is ordered. */
  isOpenPrice?: boolean;
  costPrice: number;
  prepTimeMinutes: number;
  taxCategory: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  variants: MenuItemVariant[];
  modifierGroups: ModifierGroup[];
  outletOverrides: OutletMenuItemOverride[];
  effectivePrice?: number;
  effectiveAvailable?: boolean;
  hsnCode?: string | null;
  /** Added for each one sold as takeaway or delivery. */
  packingCharge?: number;
  /** What a combo holds. Empty for an ordinary dish. */
  comboItems?: ComboItem[] | null;
  /** Empty for a dish sold in sizes, which have their own. */
  orderPrices?: OrderPrice[] | null;
  timedMenuIds?: string[] | null;
  /** When a sold out dish comes back by itself. */
  backInStockAt?: string | null;
}

export interface ComboItem {
  menuItemId: string;
  itemName: string;
  variantId: string | null;
  variantName: string | null;
  quantity: number;
}

export interface SharedAddonGroup {
  id: string;
  name: string;
  minSelections: number;
  maxSelections: number;
  options: { id: string; name: string; price: number; dietaryType: DietaryType; isAvailable: boolean; sortOrder: number }[];
  dishIds: string[];
}

export interface SaveSharedAddonGroupRequest {
  name: string;
  minSelections: number;
  maxSelections: number;
  options: UpsertModifierOptionRequest[];
  dishIds: string[];
}

/** Days run from 0, Sunday, to 6. A menu that ends before it starts runs past midnight. */
export interface TimedMenu {
  id: string;
  name: string;
  days: number[];
  /** Such as 07:00:00. */
  startsAt: string;
  endsAt: string;
  isOnNow: boolean;
  dishIds: string[];
}

export type SaveTimedMenuRequest = Omit<TimedMenu, 'id' | 'isOnNow'>;

/** What a dish costs at the tables of an area, or one of its variants when variantId is set. */
export interface AreaPrice {
  menuItemId: string;
  variantId: string | null;
  price: number;
}

export interface AreaPrices {
  areaId: string;
  areaName: string;
  outletId: string;
  outletName: string;
  prices: AreaPrice[];
}

export interface UpsertMenuItemRequest {
  expectedUpdatedAt?: string;
  deleteChildIds?: string[];
  categoryId: string;
  stationId?: string | null;
  name: string;
  shortCode?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  dietaryType: DietaryType;
  isBestseller: boolean;
  isAvailable: boolean;
  basePrice: number;
  isOpenPrice?: boolean;
  costPrice: number;
  prepTimeMinutes: number;
  taxCategory: string;
  variants: UpsertMenuItemVariantRequest[];
  modifierGroups: UpsertModifierGroupRequest[];
  /** Left out, these five stay as saved. */
  hsnCode?: string;
  packingCharge?: number;
  comboItems?: { menuItemId: string; variantId: string | null; quantity: number }[];
  orderPrices?: OrderPrice[];
  timedMenuIds?: string[];
}

export interface MenuItemFilter {
  categoryId?: string | null;
  outletId?: string | null;
  dietaryType?: 'all' | DietaryType;
  only86?: boolean;
  search?: string;
  includeArchived?: boolean;
}

/** When a dish marked sold out comes back by itself. Null waits for someone to restore it. */
export type SoldOutUntil = 'hour' | 'tomorrow' | null;

export interface ToggleMenuAvailabilityRequest {
  isAvailable: boolean;
  outletId?: string | null;
  variantId?: string | null;
  reason?: string | null;
  until?: SoldOutUntil;
}

export interface ToggleOutletAvailabilityRequest {
  isAvailable: boolean;
  reason?: string | null;
  until?: SoldOutUntil;
}

export interface MenuAvailabilityLog {
  id: string;
  tenantId: string;
  outletId: string | null;
  menuItemId: string;
  variantId: string | null;
  previousAvailable: boolean;
  newAvailable: boolean;
  reason: string | null;
  changedBy: string | null;
  changedAt: string;
}
