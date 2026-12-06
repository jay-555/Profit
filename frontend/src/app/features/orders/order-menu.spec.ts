import { browseMenu } from './order-menu';
import { MenuCategory, MenuItem } from '../../core/models/menu.models';

describe('Order menu browsing', () => {
  it('filters tenant and category and respects zero price override and availability', () => {
    const scope = { tenantId: 't', outletId: 'o' };
    const timestamp = '2026-01-01T00:00:00Z';
    const category: MenuCategory = {
      id: 'c',
      tenantId: 't',
      name: 'Mains',
      slug: 'mains',
      description: null,
      isActive: true,
      archivedAt: null,
      sortOrder: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const item: MenuItem = {
      id: 'i',
      tenantId: 't',
      categoryId: category.id,
      categoryName: category.name,
      stationId: null,
      stationName: null,
      name: 'Dal',
      shortCode: null,
      description: null,
      imageUrl: null,
      dietaryType: 'veg',
      isBestseller: false,
      isAvailable: true,
      basePrice: 100,
      costPrice: 40,
      prepTimeMinutes: 15,
      taxCategory: 'standard',
      archivedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      variants: [],
      modifierGroups: [],
      outletOverrides: [{
        id: 'override',
        tenantId: 't',
        outletId: 'o',
        menuItemId: 'i',
        priceOverride: 0,
        isEnabled: true,
        isAvailable: false,
        updatedBy: null,
        updatedAt: timestamp,
      }],
    };

    const result = browseMenu([category], [
      item,
      { ...item, id: 'foreign', tenantId: 'x' },
      { ...item, id: 'hidden', categoryId: 'x' },
    ], scope);

    expect(result.items.length).toBe(1);
    expect(result.items[0].price).toBe(0);
    expect(result.items[0].available).toBeFalse();
  });
});
