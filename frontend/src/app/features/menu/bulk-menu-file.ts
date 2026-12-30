import { orderPriceOf, requestFrom, withOrderPrice } from './dish-request';
import { BulkOutletSetting, DietaryType, MenuCategory, MenuItem, OrderType, Outlet, SharedAddonGroup, TimedMenu, UpsertMenuItemRequest } from './models/menu.models';

/** One dish read from the list. Several rows can describe one dish, each adding a size or an add-on. */
export interface BulkDish {
  /** The line where the dish starts, counting the header as line 1, as spreadsheets do. */
  row: number;
  categoryName: string;
  stationName: string;
  dish: UpsertMenuItemRequest;
  problems: string[];
  /** Worth a look, but nothing that stops the dish. */
  warnings: string[];
  /** The dish's own id on the menu, or a new one, so that a combo in the same list can hold it. */
  id: string;
  /** The dish on the menu that this row changes. Null when the row adds one. */
  existing: MenuItem | null;
  /** What would change on the existing dish, such as "Price ₹320 to ₹340". */
  changes: string[];
  outlets: BulkOutletSetting[];
  /** Every line that describes this dish, and its lines on the outlet sheet. */
  rows: number[];
  outletRows: number[];
}

/** What is on the menu already, to match rows against. */
export interface MenuOnFile {
  items: MenuItem[];
  sharedGroups: SharedAddonGroup[];
  timedMenus: TimedMenu[];
  outlets: Outlet[];
  categories: MenuCategory[];
}

const EMPTY_MENU: MenuOnFile = { items: [], sharedGroups: [], timedMenus: [], outlets: [], categories: [] };

export interface BulkMenuList {
  dishes: BulkDish[];
  /** Filled-in columns that are not read, so nobody assumes they were. */
  ignoredColumns: string[];
  /** Add-on groups named without their add-ons that match no shared group, as in a Petpooja file. */
  unknownGroups: string[];
  error: string | null;
}

const COLUMNS = {
  category: ['category', 'categoryname'],
  parentCategory: ['parentcategory'],
  name: ['name', 'dishname', 'itemname', 'dish', 'item'],
  price: ['price', 'baseprice'],
  type: ['type', 'dietarytype', 'diet', 'vegnonveg'],
  takeawayPrice: ['takeawayprice'],
  deliveryPrice: ['deliveryprice'],
  comboDishes: ['combodishes', 'combo', 'comboitems'],
  timedMenu: ['timedmenu', 'timedmenus'],
  bestseller: ['bestseller'],
  photoLink: ['photolink', 'imagelink', 'imageurl', 'photo'],
  dishId: ['dishid'],
  shortCode: ['shortcode', 'code'],
  station: ['station', 'kitchenstation'],
  taxCategory: ['taxcategory'],
  description: ['description'],
  costPrice: ['costprice', 'cost'],
  hsnCode: ['hsn', 'hsncode', 'saccode', 'hsnsac', 'hsnsaccode'],
  packingCharge: ['packingcharge', 'packingcharges', 'packagingcharge', 'packagingcharges'],
  prepTime: ['preptime', 'preptimemin', 'preptimeminutes'],
  variant: ['variant', 'variantname', 'variation', 'size', 'sizename'],
  variantPrice: ['variantprice', 'variationprice', 'sizeprice'],
  addonGroup: ['addongroup', 'addongroupname'],
  addon: ['addon', 'addonname'],
  addonPrice: ['addonprice'],
  addonMin: ['addonmin', 'addongroupmin'],
  addonMax: ['addonmax', 'addongroupmax']
} as const;
export type Column = keyof typeof COLUMNS;

const REQUIRED: { column: Column; label: string }[] = [
  { column: 'name', label: 'Name' },
  { column: 'category', label: 'Category' },
  { column: 'type', label: 'Type' },
  { column: 'price', label: 'Price' }
];

/** Typed in a cell to take a value off a dish that is on the menu. A blank cell keeps it. */
const CLEAR = 'CLEAR';

/** The columns of the template and of a downloaded menu. The first 17 are those of the first template, so older files still fit. */
export const MENU_COLUMNS = [
  'Category', 'Name', 'Type', 'Price', 'Short code', 'Station', 'Tax category', 'Description', 'Size', 'Size price',
  'Add-on group', 'Add-on', 'Add-on price', 'Add-on min', 'Add-on max', 'HSN code', 'Packing charge',
  'Takeaway price', 'Delivery price', 'Combo dishes', 'Timed menu', 'Cost price', 'Prep time', 'Bestseller', 'Photo link', 'Dish ID'
];
export const OUTLET_COLUMNS = ['Name', 'Size', 'Outlet', 'Sold here', 'Dine-in price', 'Takeaway price', 'Delivery price', 'Dish ID'];
export const OUTLET_SHEET = 'Outlet prices';

export const BULK_TEMPLATE = [
  MENU_COLUMNS.join(','),
  'Starters,Paneer Tikka,veg,320,PTK,,food,Smoked cottage cheese,,,,,,,,996331,10,,350,,,110,15,yes,,',
  'Main Course,Butter Chicken,non-veg,,BCH,,food,,Half,280,Extras,Extra gravy,40,0,2,996331,15,,310,,,,,,,',
  'Main Course,Butter Chicken,non-veg,,,,,,Full,450,Extras,Butter,20,,,,,,495,,,,,,,',
  'Main Course,Dal Fry,veg,180,DLF,,food,,,,,,,,,,10,,,,,,,,,',
  'Thali,Dal Thali,veg,299,DTH,,food,,,,,,,,,,15,,,Dal Fry x1; Masala Chai x1,,,,,,',
  'Beverages,Masala Chai,veg,40,,,food,,,,,,,,,,,,,,,,,,,'
].join('\r\n');

/** The other way round from readCells: comma separated text that spreadsheets and readCells open the same. */
export function writeCells(rows: readonly (readonly (string | number | null)[])[]): string {
  return rows.map((row) => row.map((value) => {
    const text = value === null ? '' : String(value);
    return /[",\r\n;\t]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(',')).join('\r\n');
}

/** Splits comma, semicolon or tab separated text into cells. Quoted cells may hold separators and line breaks. */
export function readCells(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0];
  const separator = firstLine.includes('\t') ? '\t' : firstLine.includes(',') ? ',' : ';';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') cell += source[++i];
      else quoted = false;
    } else if (char === '"' && cell === '') {
      quoted = true;
    } else if (char === separator) {
      endCell();
    } else if (char === '\n') {
      endCell();
      rows.push(row);
      row = [];
    } else if (char !== '\r') {
      cell += char;
    }
  }
  if (cell || row.length) {
    endCell();
    rows.push(row);
  }
  return rows;
}

/** Reads an amount such as "1,250.50" or "₹320". Returns undefined when it is not one. */
function readAmount(text: string): number | undefined {
  const digits = text.replace(/^(₹|rs\.?|inr)\s*/i, '').replace(/[,\s]/g, '');
  return /^\d+(\.\d{1,2})?$/.test(digits) ? Number(digits) : undefined;
}

function readWholeNumber(text: string): number | undefined {
  return /^\d+$/.test(text) ? Number(text) : undefined;
}

function readDietaryType(text: string): DietaryType | undefined {
  switch (text.toLowerCase().replace(/[^a-z]/g, '')) {
    case 'veg': case 'vegetarian': return 'veg';
    case 'nonveg': case 'nonvegetarian': return 'non_veg';
    case 'egg': return 'egg';
    case 'vegan': return 'vegan';
    default: return undefined;
  }
}

function sameText(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function headerKeys(header: string[]): string[] {
  return header.map((title) => title.toLowerCase().replace(/[^a-z]/g, ''));
}

/** Where a column stands in a header row, or -1. */
export function columnAt(header: string[], column: Column): number {
  return headerKeys(header).findIndex((key) => (COLUMNS[column] as readonly string[]).includes(key));
}

/**
 * Reads a list of dishes. An add-on group named without an add-on means the shared group with that name. A row that names a dish on
 * the menu, by its Dish ID or by its name and category, changes that dish: blank cells keep what it has.
 */
export function readBulkMenu(
  source: string | string[][], sharedGroups: SharedAddonGroup[] = [], menu: MenuOnFile = { ...EMPTY_MENU, sharedGroups }, outletRows: string[][] = []
): BulkMenuList {
  const [header, ...rows] = typeof source === 'string' ? readCells(source) : source;
  const failed = (error: string): BulkMenuList => ({ dishes: [], ignoredColumns: [], unknownGroups: [], error });
  if (!header?.some(Boolean)) return failed('Add a file or paste rows first.');

  const positions = {} as Record<Column, number>;
  for (const column of Object.keys(COLUMNS) as Column[]) positions[column] = columnAt(header, column);
  if (positions.category < 0) positions.category = positions.parentCategory;
  positions.parentCategory = -1;
  // Petpooja's file names an add-on group but not the add-ons in it, so only a shared group can fill it in.
  const namesAddons = positions.addon >= 0;
  if (!namesAddons) positions.addonMin = positions.addonMax = -1;
  const unknownGroups = new Set<string>();
  const missing = REQUIRED.filter(({ column }) => positions[column] < 0).map(({ label }) => label);
  if (missing.length > 0) {
    return failed(`The first row must hold the column names. Missing: ${missing.join(', ')}.`);
  }

  const dishes: BulkDish[] = [];
  const byKey = new Map<string, BulkDish>();
  const seen = new Map<BulkDish, { variants: Set<string>; addons: Set<string> }>();
  rows.forEach((cells, index) => {
    if (!cells.some(Boolean)) return;
    const row = index + 2;
    const cell: ReadCell = (column) => cells[positions[column]] ?? '';
    const previous = dishes.at(-1);
    // A follow-on row may leave the category, or both category and name, blank.
    const continues = previous && !cell('category') && !cell('dishId') && (!cell('name') || sameText(cell('name'), previous.dish.name));
    const key = cell('dishId').toLowerCase() || `${cell('category')}\n${cell('name')}`.toLowerCase();
    const known = continues ? previous : byKey.get(key);
    const entry = known ?? startDish(row, cell, menu);
    if (!known) {
      dishes.push(entry);
      byKey.set(key, entry);
      seen.set(entry, { variants: new Set(), addons: new Set() });
    } else {
      if (!cell('variant') && !cell('addon') && !cell('addonGroup')) {
        entry.problems.push(`Row ${row} repeats this dish without a new size or add-on.`);
      }
      const type = readDietaryType(cell('type'));
      if (type && type !== entry.dish.dietaryType) {
        entry.problems.push(`Row ${row} says ${typeName(type)}, but the dish is ${typeName(entry.dish.dietaryType)}.`);
      }
    }
    entry.rows.push(row);
    const written = seen.get(entry)!;
    addVariant(entry, row, cell, written.variants);
    addOrderPrices(entry, row, cell, !known);
    const shared = cell('addon') ? undefined : menu.sharedGroups.find((group) => sameText(group.name, cell('addonGroup')));
    if (shared) addSharedGroup(entry, shared);
    else if (namesAddons) addAddon(entry, row, cell, written.addons);
    else if (cell('addonGroup')) unknownGroups.add(cell('addonGroup'));
  });
  if (dishes.length === 0) return failed('There are no dishes below the column names.');

  dishes.forEach((entry) => finishPrice(entry));
  const outletProblem = readOutletRows(outletRows, dishes, menu);
  if (outletProblem) return failed(outletProblem);
  // Combos come last: they can hold any dish of the list, wherever it stands.
  for (const { entry, text } of combosToRead(rows, dishes, positions)) addCombo(entry, text, dishes, menu);
  for (const entry of dishes) {
    entry.warnings.push(...categoryWarnings(entry, menu.categories));
    if (entry.existing) entry.changes = describeChanges(entry, menu);
  }
  const read = new Set(Object.values(positions));
  const ignoredColumns = header.filter((title, i) => title && !read.has(i) && rows.some((cells) => cells[i]));
  return { dishes, ignoredColumns, unknownGroups: [...unknownGroups], error: null };
}

type ReadCell = (column: Column) => string;

function typeName(type: DietaryType): string {
  return type.replace('_', '-');
}

function newId(): string {
  return crypto.randomUUID();
}

/** The dish on the menu that a row means, or why that is unclear. */
function findExisting(cell: ReadCell, menu: MenuOnFile): { item: MenuItem | null; problem?: string } {
  const live = menu.items.filter((item) => !item.archivedAt);
  if (cell('dishId')) {
    const item = live.find((each) => sameText(each.id, cell('dishId')));
    return item ? { item } : { item: null, problem: 'No dish on the menu has this Dish ID. Clear the cell to add it as a new dish.' };
  }
  const named = live.find((item) => sameText(item.name, cell('name')) && sameCategory(item.categoryName, cell('category')));
  const coded = cell('shortCode') && cell('shortCode') !== CLEAR ? live.find((item) => item.shortCode && sameText(item.shortCode, cell('shortCode'))) : undefined;
  if (coded && coded !== named) {
    if (sameText(coded.name, cell('name'))) {
      return { item: null, problem: `Short code '${cell('shortCode')}' belongs to the same dish in ${coded.categoryName}. Use that category to change it, or another code.` };
    }
    return {
      item: named ?? null,
      problem: `Short code '${cell('shortCode')}' belongs to ${coded.name}. Use another code or, to rename ${coded.name}, download the menu and edit it there.`
    };
  }
  return { item: named ?? null };
}

/** Two spellings such as "Main Course" and "main-course" are one category. */
function sameCategory(a: string, b: string): boolean {
  const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return sameText(a, b) || (plain(a) !== '' && plain(a) === plain(b));
}

function startDish(row: number, cell: ReadCell, menu: MenuOnFile): BulkDish {
  const { item: existing, problem } = findExisting(cell, menu);
  const problems: string[] = problem ? [problem] : [];
  const before = existing ? requestFrom(existing) : null;
  /** A cell's text; blank keeps what the dish has, and CLEAR takes it off. */
  const text = (column: Column, kept: string | null | undefined): string | null =>
    cell(column) === CLEAR ? null : cell(column) || kept || null;
  const amount = (column: Column, label: string, kept = 0): number => {
    const written = cell(column);
    if (!written) return kept;
    if (written === CLEAR && column !== 'price') return 0;
    const value = readAmount(written);
    if (value === undefined) problems.push(`${label} '${written}' is not an amount.`);
    return value ?? 0;
  };
  const dietaryType = readDietaryType(cell('type')) ?? (cell('type') ? undefined : before?.dietaryType);
  const categoryName = cell('category') || existing?.categoryName || '';
  if (!cell('name') && !existing) problems.push('Name is missing.');
  if (!categoryName) problems.push('Category is missing.');
  if (!dietaryType) {
    problems.push(cell('type') ? `Type '${cell('type')}' must be veg, non-veg, egg or vegan.` : 'Type is missing. Use veg, non-veg, egg or vegan.');
  }
  const hsnCode = (text('hsnCode', before?.hsnCode) ?? '').replace(/\s/g, '');
  if (hsnCode && !/^(\d{4}|\d{6}|\d{8})$/.test(hsnCode)) problems.push(`HSN code '${hsnCode}' must have 4, 6 or 8 digits.`);
  const prepTime = cell('prepTime') ? readWholeNumber(cell('prepTime')) : (before?.prepTimeMinutes ?? categoryNamed(categoryName, menu)?.defaultPrepMinutes ?? 15);
  if (!prepTime) problems.push(`Prep time '${cell('prepTime')}' must be whole minutes above 0.`);
  const bestseller = cell('bestseller') ? readYesNo(cell('bestseller')) : (before?.isBestseller ?? false);
  if (bestseller === undefined) problems.push(`Bestseller '${cell('bestseller')}' must be yes or no.`);
  const photo = text('photoLink', before?.imageUrl);
  if (cell('photoLink') && photo && !/^(https?:\/\/|\/api\/menu-photos\/)/i.test(photo)) problems.push('The photo link must start with https://.');
  return {
    row,
    id: existing?.id ?? newId(),
    existing,
    changes: [],
    warnings: [],
    rows: [],
    outletRows: [],
    outlets: [],
    categoryName,
    stationName: cell('station'),
    problems,
    dish: {
      ...(before ?? { variants: [], modifierGroups: [], stationId: null, isAvailable: true }),
      categoryId: existing?.categoryId ?? '00000000-0000-0000-0000-000000000000',
      // Only the Dish ID says that another spelling is a new name for the dish.
      name: (cell('dishId') ? cell('name') : '') || existing?.name || cell('name'),
      shortCode: text('shortCode', before?.shortCode),
      description: text('description', before?.description),
      imageUrl: photo,
      dietaryType: dietaryType ?? 'veg',
      isBestseller: bestseller ?? false,
      basePrice: amount('price', 'Price', before?.basePrice),
      costPrice: amount('costPrice', 'Cost price', before?.costPrice),
      prepTimeMinutes: prepTime || 15,
      taxCategory: cell('taxCategory').toLowerCase() || before?.taxCategory || categoryNamed(categoryName, menu)?.defaultTaxCategory || 'food',
      hsnCode,
      packingCharge: amount('packingCharge', 'Packing charge', before?.packingCharge),
      ...readTimedMenus(cell('timedMenu'), menu.timedMenus, problems)
    }
  };
}

function categoryNamed(name: string, menu: MenuOnFile): MenuCategory | undefined {
  return menu.categories.find((category) => sameCategory(category.name, name));
}

function readYesNo(text: string): boolean | undefined {
  switch (text.trim().toLowerCase()) {
    case 'yes': case 'y': case 'true': case '1': return true;
    case 'no': case 'n': case 'false': case '0': case 'clear': return false;
    default: return undefined;
  }
}

function readTimedMenus(text: string, menus: TimedMenu[], problems: string[]): { timedMenuIds?: string[] } {
  if (!text) return {};
  if (text === CLEAR) return { timedMenuIds: [] };
  const ids: string[] = [];
  for (const name of text.split(';').map((part) => part.trim()).filter(Boolean)) {
    const menu = menus.find((each) => sameText(each.name, name));
    if (menu) ids.push(menu.id);
    else problems.push(`There is no timed menu named '${name}'. Make it in Menu Settings first.`);
  }
  return { timedMenuIds: ids };
}

/** Takeaway and delivery prices belong to the size on the row, or to the dish when it has none. */
function addOrderPrices(entry: BulkDish, row: number, cell: ReadCell, first: boolean): void {
  const size = entry.dish.variants.find((variant) => cell('variant') && sameText(variant.name, cell('variant')));
  for (const [column, orderType, label] of [['takeawayPrice', 'takeaway', 'Takeaway price'], ['deliveryPrice', 'delivery', 'Delivery price']] as const) {
    const text = cell(column);
    if (!text) continue;
    if (!size && !first) {
      entry.problems.push(`Row ${row}: ${label.toLowerCase()} needs a size on the same row.`);
      continue;
    }
    setOrderPrice(entry, size, orderType, null, text, `Row ${row}: ${label.toLowerCase()}`);
  }
}

function setOrderPrice(
  entry: BulkDish, size: UpsertMenuItemRequest['variants'][number] | undefined, orderType: OrderType, outletId: string | null, text: string, label: string
): void {
  const price = text === CLEAR ? null : readAmount(text);
  if (price === undefined) {
    entry.problems.push(`${label} '${text}' is not an amount.`);
    return;
  }
  const target = size ?? entry.dish;
  target.orderPrices = withOrderPrice(target.orderPrices, orderType, outletId, price);
}

function addVariant(entry: BulkDish, row: number, cell: ReadCell, written: Set<string>): void {
  const name = cell('variant');
  if (!name) return;
  const price = readAmount(cell('variantPrice'));
  if (price === undefined) {
    entry.problems.push(`Row ${row}: size '${name}' needs a price.`);
    return;
  }
  const variants = entry.dish.variants;
  const existing = variants.find((variant) => sameText(variant.name, name));
  if (!existing) {
    variants.push({ name, price, costPrice: 0, sku: null, sortOrder: variants.length, isAvailable: true });
  } else if (existing.price !== price) {
    if (written.has(name.toLowerCase())) entry.problems.push(`Row ${row}: size '${name}' already has a different price.`);
    else existing.price = price;
  }
  written.add(name.toLowerCase());
}

function addSharedGroup(entry: BulkDish, shared: SharedAddonGroup): void {
  const groups = entry.dish.modifierGroups;
  if (groups.some((group) => group.sharedGroupId === shared.id)) return;
  groups.push({
    sharedGroupId: shared.id,
    name: shared.name,
    minSelections: shared.minSelections,
    maxSelections: shared.maxSelections,
    sortOrder: groups.length,
    options: shared.options.map(({ id: _, ...option }) => option)
  });
}

function addAddon(entry: BulkDish, row: number, cell: ReadCell, written: Set<string>): void {
  const groupName = cell('addonGroup');
  const name = cell('addon');
  if (!name) {
    if (groupName) entry.problems.push(`Row ${row}: name an add-on for the group '${groupName}', or make a shared group with that name first.`);
    return;
  }
  if (!groupName) {
    entry.problems.push(`Row ${row}: add-on '${name}' needs an add-on group.`);
    return;
  }
  const price = cell('addonPrice') ? readAmount(cell('addonPrice')) : 0;
  const min = cell('addonMin') ? readWholeNumber(cell('addonMin')) : undefined;
  const max = cell('addonMax') ? readWholeNumber(cell('addonMax')) : undefined;
  if (price === undefined || (cell('addonMin') && min === undefined) || (cell('addonMax') && max === undefined)) {
    entry.problems.push(`Row ${row}: check the price, min and max of add-on '${name}'.`);
    return;
  }
  const groups = entry.dish.modifierGroups;
  let group = groups.find((candidate) => !candidate.sharedGroupId && sameText(candidate.name, groupName));
  if (!group) {
    group = { name: groupName, minSelections: min ?? 0, maxSelections: max ?? Math.max(1, min ?? 0), sortOrder: groups.length, options: [] };
    groups.push(group);
  } else if (entry.existing) {
    group.minSelections = min ?? group.minSelections;
    group.maxSelections = max ?? group.maxSelections;
  }
  const option = group.options.find((each) => sameText(each.name, name));
  const key = `${groupName}\n${name}`.toLowerCase();
  if (!option) {
    group.options.push({ name, price, dietaryType: entry.dish.dietaryType, isAvailable: true, sortOrder: group.options.length });
  } else if (!written.has(key) && cell('addonPrice')) {
    option.price = price;
  }
  written.add(key);
}

/** Settings that differ at one outlet, from the second sheet. Returns why the sheet cannot be read, or null. */
function readOutletRows(rows: string[][], dishes: BulkDish[], menu: MenuOnFile): string | null {
  const [header, ...lines] = rows;
  if (!header?.some(Boolean) || !lines.some((cells) => cells.some(Boolean))) return null;
  const keys = headerKeys(header);
  const at = (...names: string[]) => keys.findIndex((key) => names.includes(key));
  const columns = {
    name: at('name', 'dishname'), variant: at('variant', 'size'), outlet: at('outlet', 'outletname'), sold: at('soldhere'), dineIn: at('dineinprice', 'price'),
    takeaway: at('takeawayprice'), delivery: at('deliveryprice'), dishId: at('dishid')
  };
  if (columns.outlet < 0 || (columns.name < 0 && columns.dishId < 0)) return `The ${OUTLET_SHEET} sheet needs the columns Name and Outlet.`;

  for (const [index, cells] of lines.entries()) {
    if (!cells.some(Boolean)) continue;
    const place = `${OUTLET_SHEET} row ${index + 2}`;
    const cell = (column: number) => cells[column] ?? '';
    const matches = dishes.filter((entry) => (cell(columns.dishId) ? sameText(entry.id, cell(columns.dishId)) : sameText(entry.dish.name, cell(columns.name))));
    if (matches.length !== 1) {
      return matches.length === 0
        ? `${place}: '${cell(columns.name) || cell(columns.dishId)}' is not on the first sheet. Add it there, or remove this row.`
        : `${place}: several dishes are named '${cell(columns.name)}'. Fill in the Dish ID.`;
    }
    const entry = matches[0];
    entry.outletRows.push(index + 2);
    const outlet = menu.outlets.find((each) => sameText(each.name, cell(columns.outlet)));
    if (!outlet) {
      entry.problems.push(`${place}: there is no outlet named '${cell(columns.outlet)}'.`);
      continue;
    }
    const size = cell(columns.variant) ? entry.dish.variants.find((variant) => sameText(variant.name, cell(columns.variant))) : undefined;
    if (cell(columns.variant) && !size) {
      entry.problems.push(`${place}: the dish has no size named '${cell(columns.variant)}'.`);
      continue;
    }
    for (const [column, orderType] of [[columns.takeaway, 'takeaway'], [columns.delivery, 'delivery']] as const) {
      if (cell(column)) setOrderPrice(entry, size, orderType, outlet.id, cell(column), `${place}: ${orderType} price`);
    }
    readOutletSetting(entry, outlet, place, cell(columns.sold), cell(columns.dineIn), !!size);
  }
  return null;
}

function readOutletSetting(entry: BulkDish, outlet: Outlet, place: string, sold: string, dineIn: string, forSize: boolean): void {
  if (!sold && !dineIn) return;
  const isEnabled = sold ? readYesNo(sold) : undefined;
  if (sold && isEnabled === undefined) entry.problems.push(`${place}: Sold here must be yes or no.`);
  if (dineIn && (forSize || entry.dish.variants.length > 0)) {
    entry.problems.push(`${place}: set a size's dine-in price at one outlet in Menu Settings, under Prices.`);
    return;
  }
  const price = dineIn && dineIn !== CLEAR ? readAmount(dineIn) : null;
  if (price === undefined) {
    entry.problems.push(`${place}: dine-in price '${dineIn}' is not an amount.`);
    return;
  }
  const saved = entry.outlets.find((each) => each.outletId === outlet.id) ?? savedSetting(entry.existing, outlet.id);
  entry.outlets = [
    ...entry.outlets.filter((each) => each.outletId !== outlet.id),
    { outletId: outlet.id, isEnabled: isEnabled ?? saved.isEnabled, priceOverride: dineIn ? price : saved.priceOverride }
  ];
}

export function savedSetting(item: MenuItem | null, outletId: string): BulkOutletSetting {
  const saved = item?.outletOverrides.find((each) => each.outletId === outletId);
  return { outletId, isEnabled: saved?.isEnabled ?? true, priceOverride: saved?.priceOverride ?? null };
}

function combosToRead(rows: string[][], dishes: BulkDish[], positions: Record<Column, number>): { entry: BulkDish; text: string }[] {
  return dishes.map((entry) => ({ entry, text: rows[entry.row - 2][positions.comboDishes] ?? '' })).filter(({ text }) => text);
}

/** Reads "Dal Fry x1; Curry (Half) x2". The dishes can be on the menu or in the same list. */
function addCombo(entry: BulkDish, text: string, dishes: BulkDish[], menu: MenuOnFile): void {
  if (text === CLEAR) {
    entry.dish.comboItems = [];
    return;
  }
  const inList = new Set(dishes.map((each) => each.id));
  const choices = [
    ...dishes.map((each) => ({ id: each.id, name: each.dish.name, sizes: each.dish.variants })),
    ...menu.items.filter((item) => !item.archivedAt && !inList.has(item.id)).map((item) => ({ id: item.id, name: item.name, sizes: item.variants }))
  ];
  const parts: NonNullable<UpsertMenuItemRequest['comboItems']> = [];
  for (const part of text.split(';').map((each) => each.trim()).filter(Boolean)) {
    const [, rest, count] = /^(.*?)(?:\s+[x×]\s*(\d+))?$/i.exec(part)!;
    // A name may hold brackets of its own, so the whole text is tried before its last brackets count as a size.
    const sized = /^(.*\S)\s*\(([^()]+)\)$/.exec(rest);
    const whole = choices.filter((dish) => sameText(dish.name, rest));
    const matches = whole.length > 0 || !sized ? whole : choices.filter((dish) => sameText(dish.name, sized[1]));
    const sizeName = whole.length === 0 && sized ? sized[2] : '';
    if (matches.length !== 1) {
      entry.problems.push(matches.length === 0 ? `Combo: there is no dish named '${rest}'.` : `Combo: several dishes are named '${rest}'. Rename one first.`);
      continue;
    }
    const size = matches[0].sizes.find((each) => sameText(each.name, sizeName));
    if (matches[0].sizes.length > 0 && !size) {
      entry.problems.push(`Combo: name a size of ${matches[0].name}, such as ${matches[0].name} (${matches[0].sizes[0].name}).`);
    } else if (sizeName && !size) {
      entry.problems.push(`Combo: ${matches[0].name} has no size named '${sizeName}'.`);
    } else if (size && !size.id) {
      entry.problems.push(`Combo: add ${matches[0].name} first, then add this combo in a second list.`);
    } else {
      parts.push({ menuItemId: matches[0].id, variantId: size?.id ?? null, quantity: Number(count ?? 1) });
    }
  }
  entry.dish.comboItems = parts;
}

/** Catches "Starters" beside "Starter", and small spelling slips, before they become a second category. */
function categoryWarnings(entry: BulkDish, categories: MenuCategory[]): string[] {
  const name = entry.categoryName;
  if (!name || categories.some((category) => sameCategory(category.name, name))) return [];
  const near = categories.find((category) => !category.archivedAt && looksAlike(category.name, name));
  return near ? [`'${name}' is a new category. Did you mean ${near.name}?`] : [];
}

/** The existing category a new name is probably meant to be, or null. */
export function likelyCategory(name: string, categories: MenuCategory[]): string | null {
  if (categories.some((category) => sameCategory(category.name, name))) return null;
  return categories.find((category) => !category.archivedAt && looksAlike(category.name, name))?.name ?? null;
}

function looksAlike(a: string, b: string): boolean {
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/(es|s)$/, '');
  const [x, y] = [plain(a), plain(b)];
  if (x === y) return true;
  // One slip is likely a mistake only in a longer word: Rice and Ice are different sections.
  if (Math.min(x.length, y.length) < 5 || Math.abs(x.length - y.length) > 1) return false;
  let at = 0;
  while (at < x.length && x[at] === y[at]) at++;
  return x.slice(at + 1) === y.slice(at + 1) || x.slice(at + 1) === y.slice(at) || x.slice(at) === y.slice(at + 1) ||
    (x[at] === y[at + 1] && x[at + 1] === y[at] && x.slice(at + 2) === y.slice(at + 2));
}

/** What the row changes on a dish that is on the menu, in words. Warns about a price that moves by more than half. */
function describeChanges(entry: BulkDish, menu: MenuOnFile): string[] {
  const before = requestFrom(entry.existing!);
  const after = entry.dish;
  const changes: string[] = [];
  const money = (value: number | null | undefined) => (value ? `₹${value}` : 'none');
  const say = (label: string, from: unknown, to: unknown) => {
    if ((from ?? '') !== (to ?? '')) changes.push(`${label} ${from || 'none'} to ${to || 'none'}`);
  };
  const price = (label: string, from: number | null, to: number | null) => {
    if (from === to) return;
    changes.push(`${label} ${money(from)} to ${money(to)}`);
    if (from && to && Math.abs(to - from) > from / 2) entry.warnings.push(`${label} changes from ${money(from)} to ${money(to)}. Check for a typing mistake.`);
  };
  const orderPrices = (label: string, from: typeof before.orderPrices, to: typeof before.orderPrices) => {
    for (const orderType of ['takeaway', 'delivery'] as const) {
      for (const outlet of [null, ...menu.outlets]) {
        const where = `${label ? `${label} ` : ''}${orderType} price${outlet ? ` at ${outlet.name}` : ''}`;
        price(where[0].toUpperCase() + where.slice(1), orderPriceOf(from, orderType, outlet?.id ?? null), orderPriceOf(to, orderType, outlet?.id ?? null));
      }
    }
  };

  say('Name', before.name, after.name);
  if (!sameCategory(entry.existing!.categoryName, entry.categoryName)) say('Category', entry.existing!.categoryName, entry.categoryName);
  say('Type', typeName(before.dietaryType), typeName(after.dietaryType));
  price('Price', before.basePrice, after.basePrice);
  say('Short code', before.shortCode, after.shortCode);
  if (entry.stationName && !sameText(entry.stationName, entry.existing!.stationName ?? '')) say('Station', entry.existing!.stationName, entry.stationName);
  say('Tax category', before.taxCategory, after.taxCategory);
  if ((before.description ?? '') !== (after.description ?? '')) changes.push('Description');
  say('HSN code', before.hsnCode, after.hsnCode);
  price('Packing charge', before.packingCharge ?? 0, after.packingCharge ?? 0);
  if (before.costPrice !== after.costPrice) changes.push(`Cost price ${money(before.costPrice)} to ${money(after.costPrice)}`);
  say('Prep time', before.prepTimeMinutes, after.prepTimeMinutes);
  say('Bestseller', before.isBestseller ? 'yes' : 'no', after.isBestseller ? 'yes' : 'no');
  if ((before.imageUrl ?? '') !== (after.imageUrl ?? '')) changes.push('Photo');
  for (const variant of after.variants) {
    const saved = before.variants.find((each) => each.id === variant.id);
    if (!saved) changes.push(`New size ${variant.name} ${money(variant.price)}`);
    else price(variant.name, saved.price, variant.price);
    orderPrices(variant.name, saved?.orderPrices, variant.orderPrices);
  }
  if (JSON.stringify(before.modifierGroups) !== JSON.stringify(after.modifierGroups)) changes.push('Add-ons');
  if (JSON.stringify(before.comboItems) !== JSON.stringify(after.comboItems)) changes.push('Combo dishes');
  if ([...(before.timedMenuIds ?? [])].sort().join() !== [...(after.timedMenuIds ?? before.timedMenuIds ?? [])].sort().join()) changes.push('Timed menu');
  orderPrices('', before.orderPrices, after.orderPrices);
  for (const setting of entry.outlets) {
    const saved = savedSetting(entry.existing, setting.outletId);
    const outlet = menu.outlets.find((each) => each.id === setting.outletId)?.name;
    if (saved.isEnabled !== setting.isEnabled) changes.push(setting.isEnabled ? `Sold at ${outlet}` : `Not sold at ${outlet}`);
    price(`Price at ${outlet}`, saved.priceOverride, setting.priceOverride);
  }
  return changes;
}

type AddonCells = { group: string; name: string | null; price: number | null; min: number | null; max: number | null };

/** The whole menu as the two sheets that readBulkMenu reads. Read back unchanged, they change nothing. */
export function menuToSheets(menu: MenuOnFile): { dishes: (string | number | null)[][]; outlets: (string | number | null)[][] } {
  const dishes: (string | number | null)[][] = [MENU_COLUMNS];
  const outlets: (string | number | null)[][] = [OUTLET_COLUMNS];
  const amount = (value: number | null | undefined) => value || null;
  for (const item of menu.items.filter((each) => !each.archivedAt)) {
    const addons = item.modifierGroups.flatMap((group): AddonCells[] => group.sharedGroupId
      ? [{ group: group.name, name: null, price: null, min: null, max: null }]
      : group.options.map((option, i) => ({
        group: group.name, name: option.name, price: option.price, min: i === 0 ? group.minSelections : null, max: i === 0 ? group.maxSelections : null
      })));
    const lines = Math.max(1, item.variants.length, addons.length);
    for (let i = 0; i < lines; i++) {
      const first = i === 0;
      const variant: MenuItem['variants'][number] | undefined = item.variants[i];
      const addon: AddonCells | undefined = addons[i];
      const prices = variant ? variant.orderPrices : first ? item.orderPrices : null;
      const once = <T>(value: T) => (first ? value : null);
      dishes.push([
        item.categoryName, item.name, typeName(item.dietaryType), once(amount(item.basePrice)), once(item.shortCode), once(item.stationName),
        once(item.taxCategory), once(item.description), variant?.name ?? null, variant?.price ?? null,
        addon?.group ?? null, addon?.name ?? null, addon?.price ?? null, addon?.min ?? null, addon?.max ?? null,
        once(item.hsnCode ?? null), once(amount(item.packingCharge)),
        orderPriceOf(prices, 'takeaway', null), orderPriceOf(prices, 'delivery', null),
        once((item.comboItems ?? []).map((part) => `${part.itemName}${part.variantName ? ` (${part.variantName})` : ''} x${part.quantity}`).join('; ') || null),
        once((item.timedMenuIds ?? []).map((id) => menu.timedMenus.find((each) => each.id === id)?.name).filter(Boolean).join('; ') || null),
        once(amount(item.costPrice)), once(item.prepTimeMinutes), once(item.isBestseller ? 'yes' : 'no'), once(item.imageUrl), item.id
      ]);
    }
    for (const outlet of menu.outlets) {
      const setting = savedSetting(item, outlet.id);
      if (!setting.isEnabled || setting.priceOverride !== null || item.orderPrices?.some((price) => price.outletId === outlet.id)) {
        outlets.push([item.name, null, outlet.name, setting.isEnabled ? 'yes' : 'no', item.variants.length > 0 ? null : setting.priceOverride,
          orderPriceOf(item.orderPrices, 'takeaway', outlet.id), orderPriceOf(item.orderPrices, 'delivery', outlet.id), item.id]);
      }
      for (const variant of item.variants.filter((each) => each.orderPrices?.some((price) => price.outletId === outlet.id))) {
        outlets.push([item.name, variant.name, outlet.name, null, null,
          orderPriceOf(variant.orderPrices, 'takeaway', outlet.id), orderPriceOf(variant.orderPrices, 'delivery', outlet.id), item.id]);
      }
    }
  }
  return { dishes, outlets };
}

/** A dish sold only in variants may leave its own price out; it then shows its lowest variant price. */
function finishPrice(entry: BulkDish): void {
  const { dish, problems } = entry;
  if (dish.basePrice > 0 || (entry.existing && dish.isOpenPrice)) return;
  if (dish.variants.length > 0) dish.basePrice = Math.min(...dish.variants.map((variant) => variant.price));
  else if (!problems.some((problem) => problem.startsWith('Price '))) problems.push('Price is missing or 0.');
}

/** Decodes a CSV file. Excel on Windows often saves one in an older encoding than UTF-8. */
export function decodeMenuFile(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
