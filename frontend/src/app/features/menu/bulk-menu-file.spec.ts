import { BULK_TEMPLATE, MenuOnFile, decodeMenuFile, menuToSheets, readBulkMenu, readCells, writeCells } from './bulk-menu-file';
import { MenuItem, SharedAddonGroup } from './models/menu.models';

const HEADER = 'Category,Name,Type,Price,Variant,Variant price,Add-on group,Add-on,Add-on price,Add-on min,Add-on max';
const read = (...rows: string[]) => readBulkMenu([HEADER, ...rows].join('\n'));

describe('readBulkMenu', () => {
  it('reads our own template, joining the rows of one dish into sizes and add-ons', () => {
    const list = readBulkMenu(BULK_TEMPLATE);
    expect(list.error).toBeNull();
    expect(list.dishes.map((d) => [d.row, d.dish.name, d.problems.length])).toEqual([
      [2, 'Paneer Tikka', 0], [3, 'Butter Chicken', 0], [5, 'Dal Fry', 0], [6, 'Dal Thali', 0], [7, 'Masala Chai', 0]
    ]);
    const chicken = list.dishes[1].dish;
    expect(chicken.dietaryType).toBe('non_veg');
    expect(chicken.basePrice).toBe(280);
    expect(chicken.variants.map((v) => [v.name, v.price])).toEqual([['Half', 280], ['Full', 450]]);
    expect(chicken.modifierGroups.length).toBe(1);
    expect(chicken.modifierGroups[0]).toEqual(jasmine.objectContaining({ name: 'Extras', minSelections: 0, maxSelections: 2 }));
    expect(chicken.modifierGroups[0].options.map((o) => [o.name, o.price])).toEqual([['Extra gravy', 40], ['Butter', 20]]);
    expect(list.dishes[0].dish.orderPrices).toEqual([{ orderType: 'delivery', outletId: null, price: 350 }]);
    expect(chicken.variants[1].orderPrices).toEqual([{ orderType: 'delivery', outletId: null, price: 495 }]);
    // The combo holds dishes that the same list adds, one of them further down.
    expect(list.dishes[3].dish.comboItems).toEqual([
      { menuItemId: list.dishes[2].id, variantId: null, quantity: 1 }, { menuItemId: list.dishes[4].id, variantId: null, quantity: 1 }
    ]);
  });

  it('reads Petpooja columns and says which filled-in ones are not added', () => {
    const list = readBulkMenu([
      'Name,Online_Name,Short_Code,HSN_Code,Parent_Category,Category,Price,GST%,Type,Rank,Addon_Group_Name,Addon_Group_Min,Variation,Variation_Price',
      'Khoya Kaju,,MP,,Punjabi,Main Course,0,5,Veg,,,,Full,80',
      'Hakka Noodles,,ND,,Chinese,Noodles,80,18,Egg,,Choice of Sauces,0,,'
    ].join('\n'));
    expect(list.error).toBeNull();
    expect(list.dishes.every((d) => d.problems.length === 0)).toBeTrue();
    expect(list.dishes[0].categoryName).toBe('Main Course');
    expect(list.dishes[0].dish.basePrice).toBe(80);
    expect(list.dishes[1].dish.dietaryType).toBe('egg');
    expect(list.ignoredColumns).toEqual(['Parent_Category', 'GST%', 'Addon_Group_Min']);
    expect(list.unknownGroups).toEqual(['Choice of Sauces']);
  });

  it('fills an add-on group named without add-ons from the shared group with that name', () => {
    const sauces: SharedAddonGroup = {
      id: 'shared-1', name: 'Choice of Sauces', minSelections: 1, maxSelections: 2, dishIds: [],
      options: [{ id: 'o1', name: 'Schezwan', price: 15, dietaryType: 'veg', isAvailable: true, sortOrder: 0 }]
    };
    const petpooja = 'Name,Category,Price,Type,Addon_Group_Name\nNoodles,Chinese,80,veg,choice of sauces\nRice,Chinese,90,veg,';
    const [noodles, rice] = readBulkMenu(petpooja, [sauces]).dishes;
    expect(noodles.dish.modifierGroups.map((g) => [g.sharedGroupId, g.options[0].name, g.options[0].id])).toEqual([['shared-1', 'Schezwan', undefined]]);
    expect(rice.dish.modifierGroups).toEqual([]);

    const ours = readBulkMenu([HEADER, 'Chinese,Noodles,veg,80,,,Choice of Sauces,,', 'Chinese,Momo,veg,80,,,Dips,,'].join('\n'), [sauces]);
    expect(ours.dishes[0].problems).toEqual([]);
    expect(ours.dishes[1].problems[0]).toContain('make a shared group with that name');
  });

  it('reads HSN codes and packing charges', () => {
    const { dishes } = readBulkMenu('Name,Category,Type,Price,HSN_Code,Packing_Charges\nDal,Mains,veg,100,9963 31,10\nRaita,Mains,veg,50,99,ten');
    expect([dishes[0].dish.hsnCode, dishes[0].dish.packingCharge]).toEqual(['996331', 10]);
    expect(dishes[1].problems).toEqual(["HSN code '99' must have 4, 6 or 8 digits.", "Packing charge 'ten' is not an amount."]);
  });

  it('reads rows pasted from a spreadsheet, quoted cells and rupee amounts', () => {
    const list = readBulkMenu('Name\tCategory\tType\tPrice\nRoti, plain\tBreads\tveg\t₹1,250.50\n');
    expect(list.dishes[0].dish.name).toBe('Roti, plain');
    expect(list.dishes[0].dish.basePrice).toBe(1250.5);
    expect(readCells('a,"b ""x"", c\nd"\r\n1,2')).toEqual([['a', 'b "x", c\nd'], ['1', '2']]);
  });

  it('lets follow-on rows leave the category and name blank', () => {
    const list = read('Mains,Biryani,non-veg,,Half,200', ',,,,Full,350');
    expect(list.dishes.length).toBe(1);
    expect(list.dishes[0].dish.variants.length).toBe(2);
  });

  it('reports each mistake on its dish and keeps reading', () => {
    const list = read(
      'Mains,No price,veg,', 'Mains,Bad price,veg,12 rupees', 'Mains,No type,,100', 'Mains,Odd type,fish,100', ',No category,veg,100',
      'Mains,Dal,veg,100', 'Mains,dal,veg,100', 'Mains,Thali,veg,100,Half,', 'Mains,Wrap,veg,100,,,Dips,,', 'Mains,Roll,veg,100,,,,Mint,5');
    const problems = Object.fromEntries(list.dishes.map((d) => [d.dish.name, d.problems.join(' ')]));
    expect(problems['No price']).toBe('Price is missing or 0.');
    expect(problems['Bad price']).toBe("Price '12 rupees' is not an amount.");
    expect(problems['No type']).toContain('Type is missing');
    expect(problems['Odd type']).toContain("Type 'fish'");
    expect(problems['No category']).toBe('Category is missing.');
    expect(problems['Dal']).toContain('Row 8 repeats this dish');
    expect(problems['Thali']).toContain("size 'Half' needs a price");
    expect(problems['Wrap']).toContain("name an add-on for the group 'Dips'");
    expect(problems['Roll']).toContain('needs an add-on group');
  });

  it('explains missing column names and an empty list', () => {
    expect(readBulkMenu('').error).toContain('Add a file');
    expect(readBulkMenu('Dish,Cost\nTea,10').error).toBe('The first row must hold the column names. Missing: Category, Type, Price.');
    expect(read().error).toContain('no dishes');
  });

  it('reads files saved by Excel in the older Windows encoding', () => {
    expect(decodeMenuFile(new Uint8Array([0x43, 0x61, 0x66, 0xe9]).buffer)).toBe('Café');
    expect(decodeMenuFile(new TextEncoder().encode('मिठाई').buffer as ArrayBuffer)).toBe('मिठाई');
  });
});

describe('a menu file for dishes that exist', () => {
  const base = {
    tenantId: 't', categoryId: 'c1', categoryName: 'Starters', shortCode: null, description: null, imageUrl: null, dietaryType: 'veg', isBestseller: false,
    isAvailable: true, costPrice: 0, prepTimeMinutes: 15, taxCategory: 'food', stationId: 's1', stationName: 'Tandoor', sortOrder: 0, archivedAt: null,
    updatedAt: 'v1', variants: [], modifierGroups: [], outletOverrides: [], comboItems: [], timedMenuIds: [], orderPrices: []
  };
  const make = (changes: Partial<MenuItem>) => ({ ...base, ...changes }) as unknown as MenuItem;
  const size = (id: string, name: string, price: number, more = {}) => ({ id, tenantId: 't', menuItemId: 'i2', name, price, costPrice: 0, sku: null, sortOrder: 0, isAvailable: true, ...more });
  const items = [
    make({ id: 'i1', name: 'Paneer Tikka', basePrice: 320, shortCode: 'PTK', costPrice: 110, isBestseller: true, description: 'Smoky, "hot"', hsnCode: '996331', packingCharge: 10,
      timedMenuIds: ['m1'], orderPrices: [{ orderType: 'delivery', outletId: null, price: 350 }, { orderType: 'takeaway', outletId: 'o2', price: 330 }],
      outletOverrides: [{ outletId: 'o2', isEnabled: true, isAvailable: true, priceOverride: 340 }] as MenuItem['outletOverrides'] }),
    make({ id: 'i2', name: 'Butter Chicken', dietaryType: 'non_veg', basePrice: 280,
      variants: [size('v1', 'Half', 280), size('v2', 'Full', 450, { orderPrices: [{ orderType: 'delivery', outletId: 'o1', price: 495 }] })],
      modifierGroups: [{ id: 'g', tenantId: 't', menuItemId: 'i2', name: 'Extras', minSelections: 0, maxSelections: 2, sortOrder: 0, options: [
        { id: 'a', tenantId: 't', modifierGroupId: 'g', name: 'Butter', price: 20, dietaryType: 'veg', isAvailable: true, sortOrder: 0 },
        { id: 'b', tenantId: 't', modifierGroupId: 'g', name: 'Cheese', price: 0, dietaryType: 'veg', isAvailable: true, sortOrder: 1 }] }] }),
    make({ id: 'i3', name: 'Feast', basePrice: 600, dietaryType: 'non_veg', comboItems: [
      { menuItemId: 'i1', itemName: 'Paneer Tikka', variantId: null, variantName: null, quantity: 1 }, { menuItemId: 'i2', itemName: 'Butter Chicken', variantId: 'v2', variantName: 'Full', quantity: 2 }] })
  ];
  const menu = {
    items, sharedGroups: [], timedMenus: [{ id: 'm1', name: 'Dinner' }], outlets: [{ id: 'o1', name: 'Vaishali' }, { id: 'o2', name: 'Jothwara' }],
    categories: [{ id: 'c1', name: 'Starters', archivedAt: null }]
  } as unknown as MenuOnFile;
  const text = (rows: (string | number | null)[][]) => readCells(writeCells(rows));
  const upload = (rows: string) => readBulkMenu(rows, [], menu);

  it('changes nothing when a downloaded menu is chosen again as it is', () => {
    const { dishes, outlets } = menuToSheets(menu);
    const list = readBulkMenu(text(dishes), [], menu, text(outlets));
    expect(list.error).toBeNull();
    expect(list.dishes.map((d) => [d.id, d.problems, d.changes])).toEqual([['i1', [], []], ['i2', [], []], ['i3', [], []]]);
  });

  it('changes only the cells that are filled in, and CLEAR takes a value off', () => {
    const [dish] = upload('Category,Name,Type,Price,Short code,Delivery price,Description\nStarters,paneer tikka,,340,CLEAR,CLEAR,').dishes;
    expect(dish.problems).toEqual([]);
    expect(dish.id).toBe('i1');
    expect(dish.changes).toEqual(['Price ₹320 to ₹340', 'Short code PTK to none', 'Delivery price ₹350 to none']);
    expect(dish.dish).toEqual(jasmine.objectContaining({ description: 'Smoky, "hot"', costPrice: 110, stationId: 's1', expectedUpdatedAt: 'v1' }));
    expect(dish.dish.orderPrices).toEqual([{ orderType: 'takeaway', outletId: 'o2', price: 330 }]);
  });

  it('renames by Dish ID, keeps sizes that are not named and warns about a big change of price', () => {
    const [dish] = upload('Category,Name,Type,Price,Size,Size price,Dish ID\nStarters,Murgh Makhani,non-veg,,Full,900,i2').dishes;
    expect(dish.changes).toEqual(['Name Butter Chicken to Murgh Makhani', 'Full ₹450 to ₹900']);
    expect(dish.warnings[0]).toContain('Check for a typing mistake');
    expect(dish.dish.variants.map((v) => [v.id, v.price])).toEqual([['v1', 280], ['v2', 900]]);
  });

  it('never renames a dish because of its short code, and suggests the category a new name is close to', () => {
    const [taken, near] = upload('Category,Name,Type,Price,Short code\nStarters,Paneer 65,veg,300,PTK\nStarter,Hara Kebab,veg,200,').dishes;
    expect(taken.problems[0]).toContain("Short code 'PTK' belongs to Paneer Tikka");
    expect(near.warnings).toEqual(["'Starter' is a new category. Did you mean Starters?"]);
  });

  it('reads settings of one outlet and names the row that is wrong', () => {
    const outlets = [['Name', 'Size', 'Outlet', 'Sold here', 'Dine-in price', 'Delivery price'], ['Naan', '', 'Jothwara', 'no', '', ''], ['Naan', '', 'Vaishali', '', '55', '60'], ['Naan', '', 'Delhi', 'yes', '', '']];
    const list = readBulkMenu('Category,Name,Type,Price\nBreads,Naan,veg,50', [], menu, outlets);
    expect(list.dishes[0].outlets).toEqual([{ outletId: 'o2', isEnabled: false, priceOverride: null }, { outletId: 'o1', isEnabled: true, priceOverride: 55 }]);
    expect(list.dishes[0].dish.orderPrices).toEqual([{ orderType: 'delivery', outletId: 'o1', price: 60 }]);
    expect(list.dishes[0].problems).toEqual(["Outlet prices row 4: there is no outlet named 'Delhi'."]);
  });
});
