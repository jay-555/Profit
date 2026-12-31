import { browseMenu, browseWaiterMenu, menuAt } from './order-menu';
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
    expect(result.items[0].shortCode).toBeNull();

    const open = { ...item, outletOverrides: [], packingCharge: 10, variants: [{ id: 'half', tenantId: 't', menuItemId: 'i', name: 'Half', price: 60, costPrice: 0, sku: null, sortOrder: 0, isAvailable: true }] };
    const notOnSale = [{ menuItemId: 'i', servedAt: 'Breakfast 07:00 to 11:00' }];
    expect(browseMenu([category], [open], scope, { variants: [], options: [], notOnSale }).items[0]).toEqual(jasmine.objectContaining({ available: false, servedAt: 'Breakfast 07:00 to 11:00' }));

    // The hall has its own price for the dish and its size; packing is charged only when the order is packed.
    const dishes = browseMenu([category], [open], scope).items;
    const areaPrices = [{ areaId: 'hall', menuItemId: 'i', variantId: null, price: 130 }, { areaId: 'hall', menuItemId: 'i', variantId: 'half', price: 0 }];
    const paid = (place: { areaId: string | null; packed: boolean }) => {
      const [dish] = menuAt(dishes, place, areaPrices);
      return [dish.price, dish.variants[0].price, dish.packingCharge];
    };
    expect(paid({ areaId: 'hall', packed: false })).toEqual([130, 0, 0]);
    expect(paid({ areaId: 'roof', packed: false })).toEqual([100, 60, 0]);
    expect(paid({ areaId: null, packed: true })).toEqual([100, 60, 10]);
    // Takeaway and delivery have prices of their own. A dish without one keeps its usual price.
    const orderPrices = [{ orderType: 'delivery' as const, menuItemId: 'i', variantId: null, price: 120 }, { orderType: 'delivery' as const, menuItemId: 'i', variantId: 'half', price: 75 }];
    const packed = (orderType: 'takeaway' | 'delivery') => {
      const [dish] = menuAt(dishes, { areaId: null, packed: true, orderType }, areaPrices, orderPrices);
      return [dish.price, dish.variants[0].price, dish.packingCharge];
    };
    expect(packed('delivery')).toEqual([120, 75, 10]);
    expect(packed('takeaway')).toEqual([100, 60, 10]);
    expect(menuAt(dishes, { areaId: 'roof', packed: false }, areaPrices, orderPrices)[0].price).toBe(100);
    expect(browseMenu([category], [{ ...item, shortCode: 'DAL', outletOverrides: [] }], scope).items[0].shortCode).toBe('DAL');
    const available={...item,outletOverrides:[]};
    const variant={id:'v',tenantId:'t',menuItemId:'i',name:'Large',price:150,costPrice:0,sku:null,sortOrder:0,isAvailable:true};
    const withVariant={...available,variants:[variant]};
    expect(browseWaiterMenu([category],[withVariant],scope,{variants:[],options:[]}).items[0].available).toBeFalse();
    expect(browseWaiterMenu([category],[withVariant],scope,{variants:[{id:'v',price:0,isAvailable:true}],options:[]}).items[0].variants[0].price).toBe(0);
    expect(()=>browseWaiterMenu([category],[withVariant],scope,{variants:[{id:'v',price:NaN,isAvailable:true}],options:[]})).toThrow();
    expect(()=>browseWaiterMenu([category],[available,available],scope,{variants:[],options:[]})).toThrow();
    expect(browseWaiterMenu([category],[{...available,basePrice:-1}],scope,{variants:[],options:[]}).items).toEqual([]);
    const required={...available,modifierGroups:[{id:'g',tenantId:'t',menuItemId:'i',name:'Extras',minSelections:1,maxSelections:1,sortOrder:0,options:[]}]};
    expect(browseWaiterMenu([category],[required],scope,{variants:[],options:[]}).items[0].available).toBeFalse();
  });
});
