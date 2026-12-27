import { DietaryType, UpsertMenuItemRequest } from './models/menu.models';

/** One dish read from the list. Several rows can describe one dish, each adding a variant or an add-on. */
export interface BulkDish {
  /** The line where the dish starts, counting the header as line 1, as spreadsheets do. */
  row: number;
  categoryName: string;
  stationName: string;
  dish: UpsertMenuItemRequest;
  problems: string[];
}

export interface BulkMenuList {
  dishes: BulkDish[];
  /** Filled-in columns that are not read, so nobody assumes they were. */
  ignoredColumns: string[];
  error: string | null;
}

const COLUMNS = {
  category: ['category', 'categoryname'],
  parentCategory: ['parentcategory'],
  name: ['name', 'dishname', 'itemname', 'dish', 'item'],
  price: ['price', 'baseprice'],
  type: ['type', 'dietarytype', 'diet', 'vegnonveg'],
  shortCode: ['shortcode', 'code'],
  station: ['station', 'kitchenstation'],
  taxCategory: ['taxcategory'],
  description: ['description'],
  costPrice: ['costprice', 'cost'],
  prepTime: ['preptime', 'preptimemin', 'preptimeminutes'],
  variant: ['variant', 'variantname', 'variation'],
  variantPrice: ['variantprice', 'variationprice'],
  addonGroup: ['addongroup', 'addongroupname'],
  addon: ['addon', 'addonname'],
  addonPrice: ['addonprice'],
  addonMin: ['addonmin', 'addongroupmin'],
  addonMax: ['addonmax', 'addongroupmax']
} as const;
type Column = keyof typeof COLUMNS;

const REQUIRED: { column: Column; label: string }[] = [
  { column: 'name', label: 'Name' },
  { column: 'category', label: 'Category' },
  { column: 'type', label: 'Type' },
  { column: 'price', label: 'Price' }
];

export const BULK_TEMPLATE = [
  'Category,Name,Type,Price,Short code,Station,Tax category,Description,Variant,Variant price,Add-on group,Add-on,Add-on price,Add-on min,Add-on max',
  'Starters,Paneer Tikka,veg,320,PTK,,food,Smoked cottage cheese,,,,,,,',
  'Main Course,Butter Chicken,non-veg,,BCH,,food,,Half,280,Extras,Extra gravy,40,0,2',
  'Main Course,Butter Chicken,non-veg,,,,,,Full,450,Extras,Butter,20,,',
  'Beverages,Masala Chai,veg,40,,,food,,,,,,,,'
].join('\r\n');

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

export function readBulkMenu(text: string): BulkMenuList {
  const [header, ...rows] = readCells(text);
  const failed = (error: string): BulkMenuList => ({ dishes: [], ignoredColumns: [], error });
  if (!header?.some(Boolean)) return failed('Add a file or paste rows first.');

  const headerKeys = header.map((title) => title.toLowerCase().replace(/[^a-z]/g, ''));
  const positions = {} as Record<Column, number>;
  for (const column of Object.keys(COLUMNS) as Column[]) {
    positions[column] = headerKeys.findIndex((key) => (COLUMNS[column] as readonly string[]).includes(key));
  }
  if (positions.category < 0) positions.category = positions.parentCategory;
  positions.parentCategory = -1;
  // Petpooja's file names an add-on group but not the add-ons in it, so there is nothing to create.
  if (positions.addon < 0) positions.addonGroup = positions.addonMin = positions.addonMax = -1;
  const missing = REQUIRED.filter(({ column }) => positions[column] < 0).map(({ label }) => label);
  if (missing.length > 0) {
    return failed(`The first row must hold the column names. Missing: ${missing.join(', ')}.`);
  }

  const dishes: BulkDish[] = [];
  const byKey = new Map<string, BulkDish>();
  rows.forEach((cells, index) => {
    if (!cells.some(Boolean)) return;
    const row = index + 2;
    const cell = (column: Column) => cells[positions[column]] ?? '';
    const previous = dishes.at(-1);
    // A follow-on row may leave the category, or both category and name, blank.
    const continues = previous && !cell('category') && (!cell('name') || sameText(cell('name'), previous.dish.name));
    const key = `${cell('category')}\n${cell('name')}`.toLowerCase();
    const known = continues ? previous : byKey.get(key);
    const entry = known ?? startDish(row, cell);
    if (!known) {
      dishes.push(entry);
      byKey.set(key, entry);
    } else if (!cell('variant') && !cell('addon')) {
      entry.problems.push(`Row ${row} repeats this dish without a new variant or add-on.`);
    }
    addVariant(entry, row, cell);
    addAddon(entry, row, cell);
  });
  if (dishes.length === 0) return failed('There are no dishes below the column names.');

  dishes.forEach((entry) => finishPrice(entry));
  const read = new Set(Object.values(positions));
  const ignoredColumns = header.filter((title, i) => title && !read.has(i) && rows.some((cells) => cells[i]));
  return { dishes, ignoredColumns, error: null };
}

type ReadCell = (column: Column) => string;

function startDish(row: number, cell: ReadCell): BulkDish {
  const problems: string[] = [];
  const amount = (column: Column, label: string): number => {
    const text = cell(column);
    const value = text ? readAmount(text) : 0;
    if (value === undefined) problems.push(`${label} '${text}' is not an amount.`);
    return value ?? 0;
  };
  const dietaryType = readDietaryType(cell('type'));
  if (!cell('name')) problems.push('Name is missing.');
  if (!cell('category')) problems.push('Category is missing.');
  if (!dietaryType) {
    problems.push(cell('type') ? `Type '${cell('type')}' must be veg, non-veg, egg or vegan.` : 'Type is missing. Use veg, non-veg, egg or vegan.');
  }
  const prepTime = cell('prepTime') ? readWholeNumber(cell('prepTime')) : 15;
  if (!prepTime) problems.push(`Prep time '${cell('prepTime')}' must be whole minutes above 0.`);
  return {
    row,
    categoryName: cell('category'),
    stationName: cell('station'),
    problems,
    dish: {
      categoryId: '00000000-0000-0000-0000-000000000000',
      stationId: null,
      name: cell('name'),
      shortCode: cell('shortCode') || null,
      description: cell('description') || null,
      imageUrl: null,
      dietaryType: dietaryType ?? 'veg',
      isBestseller: false,
      isAvailable: true,
      basePrice: amount('price', 'Price'),
      costPrice: amount('costPrice', 'Cost price'),
      prepTimeMinutes: prepTime || 15,
      taxCategory: cell('taxCategory').toLowerCase() || 'food',
      variants: [],
      modifierGroups: []
    }
  };
}

function addVariant(entry: BulkDish, row: number, cell: ReadCell): void {
  const name = cell('variant');
  if (!name) return;
  const price = readAmount(cell('variantPrice'));
  if (price === undefined) {
    entry.problems.push(`Row ${row}: variant '${name}' needs a price.`);
    return;
  }
  const variants = entry.dish.variants;
  const existing = variants.find((variant) => sameText(variant.name, name));
  if (!existing) {
    variants.push({ name, price, costPrice: 0, sku: null, sortOrder: variants.length, isAvailable: true });
  } else if (existing.price !== price) {
    entry.problems.push(`Row ${row}: variant '${name}' already has a different price.`);
  }
}

function addAddon(entry: BulkDish, row: number, cell: ReadCell): void {
  const groupName = cell('addonGroup');
  const name = cell('addon');
  if (!name) {
    if (groupName) entry.problems.push(`Row ${row}: name an add-on for the group '${groupName}'.`);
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
  let group = groups.find((candidate) => sameText(candidate.name, groupName));
  if (!group) {
    group = { name: groupName, minSelections: min ?? 0, maxSelections: max ?? Math.max(1, min ?? 0), sortOrder: groups.length, options: [] };
    groups.push(group);
  }
  if (!group.options.some((option) => sameText(option.name, name))) {
    group.options.push({ name, price, dietaryType: entry.dish.dietaryType, isAvailable: true, sortOrder: group.options.length });
  }
}

/** A dish sold only in variants may leave its own price out; it then shows its lowest variant price. */
function finishPrice(entry: BulkDish): void {
  const { dish, problems } = entry;
  if (dish.basePrice > 0) return;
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
