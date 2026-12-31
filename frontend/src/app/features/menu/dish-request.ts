import { MenuItem, OrderPrice, OrderType, UpsertMenuItemRequest } from './models/menu.models';

/** What to send to save this dish with no changes. Every edit starts from it. */
export function requestFrom(item: MenuItem): UpsertMenuItemRequest {
  return {
    expectedUpdatedAt: item.updatedAt,
    deleteChildIds: [],
    categoryId: item.categoryId,
    stationId: item.stationId,
    name: item.name,
    shortCode: item.shortCode ?? '',
    description: item.description ?? '',
    imageUrl: item.imageUrl,
    dietaryType: item.dietaryType,
    isBestseller: item.isBestseller,
    isAvailable: item.isAvailable,
    basePrice: item.basePrice,
    isOpenPrice: item.isOpenPrice === true,
    costPrice: item.costPrice,
    prepTimeMinutes: item.prepTimeMinutes,
    taxCategory: item.taxCategory,
    hsnCode: item.hsnCode ?? '',
    packingCharge: item.packingCharge ?? 0,
    comboItems: (item.comboItems ?? []).map(({ menuItemId, variantId, quantity }) => ({ menuItemId, variantId, quantity })),
    orderPrices: copyPrices(item.orderPrices),
    timedMenuIds: [...(item.timedMenuIds ?? [])],
    variants: item.variants.map((v) => ({
      id: v.id,
      name: v.name,
      price: v.price,
      costPrice: v.costPrice,
      sku: v.sku ?? '',
      sortOrder: v.sortOrder,
      isAvailable: v.isAvailable,
      orderPrices: copyPrices(v.orderPrices)
    })),
    modifierGroups: item.modifierGroups.map((g) => ({
      id: g.id,
      name: g.name,
      minSelections: g.minSelections,
      maxSelections: g.maxSelections,
      sortOrder: g.sortOrder,
      sharedGroupId: g.sharedGroupId ?? null,
      options: g.options.map((o) => ({
        id: o.id,
        name: o.name,
        price: o.price,
        dietaryType: o.dietaryType,
        isAvailable: o.isAvailable,
        sortOrder: o.sortOrder
      }))
    }))
  };
}

function copyPrices(prices: OrderPrice[] | null | undefined): OrderPrice[] {
  return (prices ?? []).map(({ outletId, orderType, price }) => ({ outletId, orderType, price }));
}

export function orderPriceOf(prices: OrderPrice[] | null | undefined, orderType: OrderType, outletId: string | null): number | null {
  return prices?.find((each) => each.orderType === orderType && each.outletId === outletId)?.price ?? null;
}

/** The list with one price set, or taken out when the price is null. */
export function withOrderPrice(
  prices: OrderPrice[] | null | undefined, orderType: OrderType, outletId: string | null, price: number | null
): OrderPrice[] {
  const others = (prices ?? []).filter((each) => each.orderType !== orderType || each.outletId !== outletId);
  return price === null ? others : [...others, { outletId, orderType, price }];
}
