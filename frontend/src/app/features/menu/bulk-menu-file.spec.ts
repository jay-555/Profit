import { BULK_TEMPLATE, decodeMenuFile, readBulkMenu, readCells } from './bulk-menu-file';
import { SharedAddonGroup } from './models/menu.models';

const HEADER = 'Category,Name,Type,Price,Variant,Variant price,Add-on group,Add-on,Add-on price,Add-on min,Add-on max';
const read = (...rows: string[]) => readBulkMenu([HEADER, ...rows].join('\n'));

describe('readBulkMenu', () => {
  it('reads our own template, joining the rows of one dish into variants and add-ons', () => {
    const list = readBulkMenu(BULK_TEMPLATE);
    expect(list.error).toBeNull();
    expect(list.dishes.map((d) => [d.row, d.dish.name, d.problems.length])).toEqual([
      [2, 'Paneer Tikka', 0], [3, 'Butter Chicken', 0], [5, 'Masala Chai', 0]
    ]);
    const chicken = list.dishes[1].dish;
    expect(chicken.dietaryType).toBe('non_veg');
    expect(chicken.basePrice).toBe(280);
    expect(chicken.variants.map((v) => [v.name, v.price])).toEqual([['Half', 280], ['Full', 450]]);
    expect(chicken.modifierGroups.length).toBe(1);
    expect(chicken.modifierGroups[0]).toEqual(jasmine.objectContaining({ name: 'Extras', minSelections: 0, maxSelections: 2 }));
    expect(chicken.modifierGroups[0].options.map((o) => [o.name, o.price])).toEqual([['Extra gravy', 40], ['Butter', 20]]);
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
    expect(problems['Thali']).toContain("variant 'Half' needs a price");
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
