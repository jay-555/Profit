import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import {
  BULK_TEMPLATE, BulkDish, Column, MENU_COLUMNS, MenuOnFile, OUTLET_COLUMNS, OUTLET_SHEET, columnAt, decodeMenuFile, likelyCategory, menuToSheets,
  readBulkMenu, readCells, savedSetting, writeCells
} from './bulk-menu-file';
import { requestFrom } from './dish-request';
import { MenuStore } from './menu.store';
import { WORKBOOK_TYPE, downloadFile, readWorkbook, writeWorkbook } from './menu-workbook';
import { BulkAddDish, KitchenStation, MenuItem, TimedMenu } from './models/menu.models';

type Group = 'ready' | 'fix' | 'existing' | 'same';

interface CheckedDish extends BulkDish {
  /** No kitchen is named and its category has none, which one answer for the whole list settles. */
  needsStation: boolean;
}

interface CheckedList {
  dishes: CheckedDish[];
  newCategories: string[];
  ignoredColumns: string[];
  unknownGroups: string[];
  taxWarnings: string[];
}

interface LastImport {
  summary: string;
  added: string[];
  categoryIds: string[];
  /** The changed dishes as they were before. */
  before: MenuItem[];
}

/** Adds and changes many dishes from a file or pasted rows. Good dishes are saved while the others wait to be fixed. */
@Component({
  selector: 'app-bulk-add',
  standalone: true,
  imports: [DecimalPipe, FormsModule, PageStateComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './bulk-add.component.html',
  styleUrl: './bulk-add.component.css'
})
export class BulkAddComponent {
  private readonly api = inject(MenuApiService);
  readonly store = inject(MenuStore);

  readonly example = 'Category, Name, Type, Price\nStarters, Paneer Tikka, veg, 320\nBeverages, Masala Chai, veg, 40';
  readonly text = signal('');
  /** The second sheet of a workbook, which pasted rows do not have. */
  private outletRows: string[][] = [];
  readonly defaultStationId = signal<string | null>(null);
  readonly existingAction = signal<'skip' | 'update'>('skip');
  readonly checked = signal<CheckedList | null>(null);
  readonly group = signal<Group>('ready');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly savedMessage = signal<string | null>(null);
  readonly lastImport = signal<LastImport | null>(null);

  /** The menu at every outlet, whatever outlet is chosen elsewhere, so that no outlet's settings look like a change. */
  private readonly menuItems = signal<MenuItem[]>([]);
  private readonly timedMenus = signal<TimedMenu[]>([]);
  readonly menuReady = signal(false);
  readonly menuError = signal<string | null>(null);

  readonly stations = computed(() => this.store.stations().filter((station) => station.isActive));
  readonly groups = computed(() => {
    const groups: Record<Group, CheckedDish[]> = { ready: [], fix: [], existing: [], same: [] };
    for (const entry of this.checked()?.dishes ?? []) groups[this.groupOf(entry)].push(entry);
    return groups;
  });
  readonly withoutStation = computed(() => this.checked()?.dishes.filter((entry) => entry.needsStation && !this.isLeftOut(entry)).length ?? 0);
  readonly existingCount = computed(() => this.checked()?.dishes.filter((entry) => entry.existing && entry.changes.length > 0).length ?? 0);
  readonly visibleDishes = computed(() => this.groups()[this.group()]);

  constructor() {
    void this.store.loadAll();
    void this.loadMenu();
  }

  async loadMenu(): Promise<void> {
    this.menuError.set(null);
    try {
      const [items, timedMenus] = await Promise.all([
        this.api.getMenuItems(),
        // Without them only the Timed menu column cannot be read.
        this.api.getTimedMenus().catch(() => [])
      ]);
      this.menuItems.set(items);
      this.timedMenus.set(timedMenus);
      this.menuReady.set(true);
    } catch (error) {
      this.menuError.set(extractApiErrorMessage(error));
    }
  }

  private menuOnFile(): MenuOnFile {
    return {
      items: this.menuItems(), sharedGroups: this.store.sharedAddonGroups(), timedMenus: this.timedMenus(),
      outlets: this.store.outlets().filter((outlet) => outlet.isActive), categories: this.store.categories()
    };
  }

  private isLeftOut(entry: CheckedDish): boolean {
    return !!entry.existing && (entry.changes.length === 0 || this.existingAction() === 'skip') && entry.problems.length === 0;
  }

  private groupOf(entry: CheckedDish): Group {
    if (entry.problems.length > 0) return 'fix';
    if (entry.existing && entry.changes.length === 0) return 'same';
    if (entry.existing && this.existingAction() === 'skip') return 'existing';
    return entry.needsStation ? 'fix' : 'ready';
  }

  stationLabel(station: KitchenStation): string {
    const outlet = this.store.outlets().find((o) => o.id === station.outletId);
    return outlet ? `${station.name} (${outlet.name})` : station.name;
  }

  stationNameOf(entry: CheckedDish): string {
    return this.store.stations().find((station) => station.id === entry.dish.stationId)?.name ?? (entry.needsStation ? 'Not chosen' : "The category's kitchen");
  }

  editText(text: string): void {
    this.text.set(text);
    // Typed or pasted rows are a new list, so an earlier file's outlet sheet no longer belongs to them.
    this.outletRows = [];
    this.forgetCheck();
  }

  async chooseStation(stationId: string | null): Promise<void> {
    this.defaultStationId.set(stationId);
    if (this.checked()) await this.check();
  }

  private forgetCheck(): void {
    this.checked.set(null);
    this.error.set(null);
    this.savedMessage.set(null);
    this.lastImport.set(null);
  }

  async chooseFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.forgetCheck();
    if (/\.(xls|ods|numbers)$/i.test(file.name)) {
      this.error.set('This kind of spreadsheet cannot be read. Save it as an Excel workbook (.xlsx) or CSV, then choose it again.');
      return;
    }
    const bytes = await file.arrayBuffer();
    if (/\.xlsx$/i.test(file.name)) {
      try {
        const sheets = readWorkbook(new Uint8Array(bytes));
        const outlets = sheets.find((sheet) => sheet.name.trim().toLowerCase() === OUTLET_SHEET.toLowerCase());
        const dishes = sheets.find((sheet) => sheet.name.trim().toLowerCase() === 'menu')
          ?? sheets.find((sheet) => sheet !== outlets && sheet.rows.some((cells) => cells.some(Boolean)));
        this.text.set(writeCells(dishes?.rows ?? []));
        this.outletRows = outlets?.rows ?? [];
      } catch {
        this.error.set('This Excel file could not be read. Open it in Excel, save it again as .xlsx, or copy its rows and paste them below.');
        return;
      }
    } else {
      this.text.set(decodeMenuFile(bytes));
      this.outletRows = [];
    }
    // A downloaded menu names its dishes by id, so its owner means to change them.
    const [header, ...rows] = readCells(this.text());
    const ids = columnAt(header ?? [], 'dishId');
    this.existingAction.set(ids >= 0 && rows.some((cells) => cells[ids]) ? 'update' : 'skip');
    await this.check();
  }

  downloadTemplate(kind: 'xlsx' | 'csv'): void {
    if (kind === 'csv') {
      // The byte order mark makes Excel read names in Hindi and other scripts correctly.
      downloadFile('\uFEFF' + BULK_TEMPLATE, 'text/csv;charset=utf-8', 'menu-template.csv');
      return;
    }
    const outlet = this.store.outlets()[0]?.name ?? 'Main outlet';
    this.downloadSheets(readCells(BULK_TEMPLATE), [OUTLET_COLUMNS, ['Paneer Tikka', '', outlet, 'yes', '340', '', '370', '']], 'menu-template.xlsx');
  }

  downloadMenu(): void {
    const { dishes, outlets } = menuToSheets(this.menuOnFile());
    this.downloadSheets(dishes, outlets, 'menu.xlsx');
  }

  /** The rows still to fix, each with the reason, in a file that can be fixed and chosen here again. */
  downloadToFix(): void {
    const [header, ...rows] = readCells(this.text());
    const reasonAt = header.indexOf('What to fix') >= 0 ? header.indexOf('What to fix') : header.length;
    const withReason = (cells: string[], reason: string) => Object.assign(Array.from({ length: reasonAt + 1 }, (_, i) => cells[i] ?? ''), { [reasonAt]: reason });
    const lines = this.groups().fix.flatMap((entry) => entry.rows.map((row, i) =>
      withReason(rows[row - 2], i === 0 ? [...entry.problems, ...(entry.needsStation ? ['Choose a kitchen station.'] : [])].join(' ') : '')));
    const outletLines = this.groups().fix.flatMap((entry) => entry.outletRows.map((row) => this.outletRows[row - 1]));
    this.downloadSheets([withReason(header, 'What to fix'), ...lines], [this.outletRows[0] ?? OUTLET_COLUMNS, ...outletLines], 'menu-to-fix.xlsx');
  }

  private downloadSheets(dishes: (string | number | null)[][], outlets: (string | number | null)[][], name: string): void {
    const at = (title: string) => dishes[0].indexOf(title);
    const amounts = new Set(['Price', 'Size price', 'Add-on price', 'Add-on min', 'Add-on max', 'Packing charge', 'Takeaway price', 'Delivery price', 'Cost price', 'Prep time', 'Dine-in price']);
    // Amounts go in as numbers, so a spreadsheet can add them up.
    const numbers = (rows: (string | number | null)[][]) => rows.map((row, r) => row.map((value, c) =>
      r > 0 && typeof value === 'string' && amounts.has(String(rows[0][c])) && /^\d+(\.\d+)?$/.test(value) ? Number(value) : value));
    const wide: Record<string, number> = { Name: 26, Category: 18, Description: 30, 'Combo dishes': 34, 'Photo link': 24, 'What to fix': 60, 'Dish ID': 38 };
    downloadFile(writeWorkbook([
      {
        name: 'Menu', rows: numbers(dishes), widths: dishes[0].map((title) => wide[String(title)] ?? 13),
        choices: [
          { column: at('Type'), values: ['veg', 'non-veg', 'egg', 'vegan'] },
          { column: at('Bestseller'), values: ['yes', 'no'] }
        ].filter(({ column }) => column >= 0)
      },
      { name: OUTLET_SHEET, rows: numbers(outlets), widths: outlets[0].map((title) => wide[String(title)] ?? 15), choices: [{ column: 3, values: ['yes', 'no'] }] }
    ]), WORKBOOK_TYPE, name);
  }

  async check(): Promise<void> {
    if (this.busy()) return;
    this.forgetCheck();
    const list = readBulkMenu(this.text(), this.store.sharedAddonGroups(), this.menuOnFile(), this.outletRows);
    if (list.error) {
      this.error.set(list.error);
      return;
    }
    // With a single station there is nothing to ask.
    if (this.stations().length === 1) this.defaultStationId.set(this.stations()[0].id);
    const dishes = list.dishes.map((entry) => this.withStation(entry));
    // The server checks what it can of every dish, so its problems show together with those found here.
    const sendable = dishes.filter((entry) => entry.dish.name && entry.categoryName && (!entry.existing || entry.changes.length > 0));
    await this.run(async () => {
      const result = sendable.length > 0
        ? await this.api.bulkAddDishes(sendable.map(toRequest), true)
        : { newCategories: [], problems: [] };
      for (const { row, message } of result.problems) {
        const entry = dishes.find((each) => each.row === row);
        // A short code that is taken was found here already, with the dish it belongs to.
        if (!entry || (/^short code/i.test(message) && entry.problems.some((problem) => /^short code/i.test(problem)))) continue;
        // The missing kitchen is asked about once for the whole list.
        if (/kitchen station/i.test(message) && (entry.needsStation || entry.problems.some((problem) => /station/i.test(problem)))) continue;
        entry.problems.push(message);
      }
      this.checked.set({
        dishes,
        newCategories: result.newCategories,
        ignoredColumns: list.ignoredColumns.filter((title) => title !== 'What to fix'),
        unknownGroups: list.unknownGroups,
        taxWarnings: this.taxWarnings(dishes)
      });
      this.showFirstGroup();
    });
  }

  private showFirstGroup(): void {
    const groups = this.groups();
    this.group.set((['fix', 'ready', 'existing', 'same'] as const).find((group) => groups[group].length > 0) ?? 'ready');
  }

  chooseExisting(action: 'skip' | 'update'): void {
    this.existingAction.set(action);
    if (this.groups()[this.group()].length === 0) this.showFirstGroup();
  }

  private withStation(entry: BulkDish): CheckedDish {
    const problems = [...entry.problems];
    const saved = entry.existing?.stationId ?? null;
    let stationId = saved;
    let whichOne = false;
    if (entry.stationName && !(entry.existing && sameName(entry.existing.stationName, entry.stationName))) {
      const chosen = this.defaultStationId();
      const matches = this.stations().filter((s) => sameName(s.name, entry.stationName) || sameName(this.stationLabel(s), entry.stationName));
      // The same name can exist at several outlets. The chosen default settles which one is meant.
      const station = matches.length > 1 ? matches.find((s) => s.id === chosen || s.outletId === null) : matches[0];
      stationId = station?.id ?? null;
      // Two outlets often both have a Main kitchen. The kitchen question settles which one is meant.
      whichOne = !station && matches.length > 1 && !chosen;
      if (!station && !whichOne) {
        problems.push(matches.length > 1
          ? `Several stations are named '${entry.stationName}'. Write the outlet too, such as ${this.stationLabel(matches[0])}.`
          : `There is no active kitchen station named '${entry.stationName}'.`);
      }
    }
    const kitchens = this.store.categories().find((category) => sameName(category.name, entry.categoryName))?.kitchens ?? [];
    const outlets = this.store.outlets().filter((outlet) => outlet.isActive);
    const categoryCooks = kitchens.length > 0 && outlets.every((outlet) => kitchens.some((kitchen) => kitchen.outletId === outlet.id));
    const needsStation = whichOne || !stationId && !entry.stationName && !categoryCooks && this.stations().length > 0 && !this.defaultStationId();
    if (!stationId && !entry.stationName && !categoryCooks) stationId = this.defaultStationId();
    return { ...entry, problems, needsStation, dish: { ...entry.dish, stationId } };
  }

  private taxWarnings(dishes: CheckedDish[]): string[] {
    const outletIds = this.store.outlets().filter((outlet) => outlet.isActive).map((outlet) => outlet.id);
    return [...new Set(dishes.map((entry) => entry.dish.taxCategory))].flatMap((taxCategory) => {
      const names = this.store.outletsWithoutTaxRule(taxCategory, outletIds).map((id) => this.store.outlets().find((outlet) => outlet.id === id)?.name);
      return names.length > 0 ? [`No tax rule for '${taxCategory}' at ${names.join(', ')}. Bills with these dishes fail there until you add one.`] : [];
    });
  }

  /** The columns that can be put right on this page. Anything else is fixed in the file. */
  cellsToFix(entry: CheckedDish): { column: Column; title: string; value: string }[] {
    const cells = readCells(this.text());
    const wrong = entry.problems.join(' ').toLowerCase();
    return ([['name', 'Name', /name(?!d)/], ['category', 'Category', /category/], ['type', 'Type', /type/], ['price', 'Price', /(^| )price/], ['shortCode', 'Short code', /short code/], ['station', 'Station', /station/]] as const)
      .filter(([, , about]) => about.test(wrong))
      .map(([column, title]) => ({ column, title, value: cells[entry.row - 1]?.[columnAt(cells[0], column)] ?? '' }));
  }

  /** Changes a cell in the list itself, on every line of the dish when that is what joins the lines, and checks again. */
  async fixCell(entry: CheckedDish, column: Column, title: string, value: string): Promise<void> {
    const joins = column === 'name' || column === 'category' || column === 'type';
    await this.setCells(joins ? entry.rows : [entry.row], column, title, value.trim());
  }

  categorySuggestion(entry: CheckedDish): string | null {
    return likelyCategory(entry.categoryName, this.store.categories());
  }

  async useCategory(from: string, to: string): Promise<void> {
    const rows = this.checked()?.dishes.filter((entry) => sameName(entry.categoryName, from)).flatMap((entry) => entry.rows) ?? [];
    await this.setCells(rows, 'category', 'Category', to);
  }

  private async setCells(rows: number[], column: Column, title: string, value: string): Promise<void> {
    if (this.busy()) return;
    const cells = readCells(this.text());
    let at = columnAt(cells[0], column);
    if (at < 0) at = cells[0].push(title) - 1;
    for (const row of rows) {
      while (cells[row - 1].length <= at) cells[row - 1].push('');
      cells[row - 1][at] = value;
    }
    this.text.set(writeCells(cells));
    const group = this.group();
    await this.check();
    if (this.groups()[group].length > 0) this.group.set(group);
  }

  async save(): Promise<void> {
    const ready = this.groups().ready;
    if (ready.length === 0 || this.busy()) return;
    const waiting = this.groups().fix;
    await this.run(async () => {
      const result = await this.api.bulkAddDishes(ready.map(toRequest), false);
      if (result.problems.length > 0) {
        this.checked.set(null);
        this.error.set('The menu changed since the check, so nothing was saved. Check the list again.');
        return;
      }
      const changed = ready.filter((entry) => entry.existing);
      const summary = [
        ready.length > changed.length ? `${dishCount(ready.length - changed.length)} added` : '',
        changed.length > 0 ? `${dishCount(changed.length)} updated` : ''
      ].filter(Boolean).join(' and ');
      this.keepOnly(waiting);
      this.checked.set(null);
      this.savedMessage.set(`${summary}.${waiting.length > 0 ? ` ${dishCount(waiting.length)} still to fix.` : ''}`);
      this.lastImport.set({
        summary, added: ready.filter((entry) => !entry.existing).map((entry) => entry.id), categoryIds: result.newCategoryIds ?? [],
        before: changed.map((entry) => entry.existing!)
      });
      await Promise.all([this.store.loadAll(), this.loadMenu()]);
    });
    if (waiting.length > 0 && this.savedMessage()) {
      const [message, last] = [this.savedMessage(), this.lastImport()];
      await this.check();
      this.savedMessage.set(message);
      this.lastImport.set(last);
    }
  }

  /** Leaves only the given dishes in the list. */
  private keepOnly(entries: CheckedDish[]): void {
    const [header, ...rows] = readCells(this.text());
    this.text.set(entries.length > 0 ? writeCells([header, ...entries.flatMap((entry) => entry.rows.map((row) => rows[row - 2]))]) : '');
    this.outletRows = this.outletRows.length > 0 ? [this.outletRows[0], ...entries.flatMap((entry) => entry.outletRows.map((row) => this.outletRows[row - 1]))] : [];
  }

  /** Takes the last import back. The server refuses once one of its dishes was ordered or changed. */
  async undo(): Promise<void> {
    const last = this.lastImport();
    if (!last || this.busy()) return;
    await this.run(async () => {
      const now = new Map(this.menuItems().map((item) => [item.id, item]));
      const added = last.added.flatMap((id) => (now.has(id) ? [{ id, expectedUpdatedAt: now.get(id)!.updatedAt }] : []));
      const changed = last.before.flatMap((item): BulkAddDish[] => {
        const saved = now.get(item.id);
        return saved ? [{ row: 1, categoryName: item.categoryName, id: item.id, dish: backTo(item, saved), outlets: outletsBack(item, saved) }] : [];
      });
      await this.api.undoBulk({ added, categoryIds: last.categoryIds, changed });
      this.lastImport.set(null);
      this.checked.set(null);
      this.savedMessage.set(`Taken back: ${last.summary}.`);
      await Promise.all([this.store.loadAll(), this.loadMenu()]);
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}

function sameName(a: string | null | undefined, b: string): boolean {
  return (a ?? '').trim().toLowerCase() === b.trim().toLowerCase();
}

export function dishCount(count: number): string {
  return count === 1 ? '1 dish' : `${count} dishes`;
}

function toRequest(entry: CheckedDish): BulkAddDish {
  return { row: entry.row, categoryName: entry.categoryName, dish: entry.dish, id: entry.id, ...(entry.outlets.length > 0 ? { outlets: entry.outlets } : {}) };
}

/** The dish as it was, sent as a change to what it is now. What the import added to it goes. */
function backTo(before: MenuItem, now: MenuItem): BulkAddDish['dish'] {
  const kept = new Set([...before.variants, ...before.modifierGroups, ...before.modifierGroups.flatMap((group) => group.options)].map((each) => each.id));
  const present = [...now.variants, ...now.modifierGroups, ...now.modifierGroups.flatMap((group) => group.options)].map((each) => each.id);
  return { ...requestFrom(before), expectedUpdatedAt: now.updatedAt, deleteChildIds: present.filter((id) => !kept.has(id)) };
}

function outletsBack(before: MenuItem, now: MenuItem): BulkAddDish['outlets'] {
  return now.outletOverrides.map((each) => savedSetting(before, each.outletId))
    .filter((setting) => JSON.stringify(setting) !== JSON.stringify(savedSetting(now, setting.outletId)));
}
