import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { BULK_TEMPLATE, BulkDish, decodeMenuFile, readBulkMenu } from './bulk-menu-file';
import { MenuStore } from './menu.store';
import { BulkAddDish, KitchenStation } from './models/menu.models';

interface CheckedDish extends BulkDish {
  warning: string | null;
}

interface CheckedList {
  dishes: CheckedDish[];
  newCategories: string[];
  ignoredColumns: string[];
  unknownGroups: string[];
}

/** Adds many dishes from a file or pasted rows: check first, then save all of them or none. */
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
  readonly defaultStationId = signal<string | null>(null);
  readonly checked = signal<CheckedList | null>(null);
  readonly onlyProblems = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly savedMessage = signal<string | null>(null);

  readonly stations = computed(() => this.store.stations().filter((station) => station.isActive));
  readonly problemCount = computed(() => this.checked()?.dishes.filter((entry) => entry.problems.length > 0).length ?? 0);
  readonly visibleDishes = computed(() => {
    const dishes = this.checked()?.dishes ?? [];
    return this.onlyProblems() ? dishes.filter((entry) => entry.problems.length > 0 || entry.warning) : dishes;
  });

  constructor() {
    void this.store.loadAll();
  }

  stationLabel(station: KitchenStation): string {
    const outlet = this.store.outlets().find((o) => o.id === station.outletId);
    return outlet ? `${station.name} (${outlet.name})` : station.name;
  }

  stationNameById(stationId: string | null | undefined): string {
    return this.stations().find((station) => station.id === stationId)?.name ?? 'None';
  }

  editText(text: string): void {
    this.text.set(text);
    this.forgetCheck();
  }

  chooseStation(stationId: string | null): void {
    this.defaultStationId.set(stationId);
    this.forgetCheck();
  }

  private forgetCheck(): void {
    this.checked.set(null);
    this.error.set(null);
    this.savedMessage.set(null);
  }

  async chooseFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.forgetCheck();
    if (/\.(xlsx?|ods|numbers)$/i.test(file.name)) {
      this.error.set('This is a spreadsheet file. Save it as CSV, or copy its rows, column names included, and paste them below.');
      return;
    }
    this.text.set(decodeMenuFile(await file.arrayBuffer()));
    await this.check();
  }

  downloadTemplate(): void {
    // The byte order mark makes Excel read names in Hindi and other scripts correctly.
    const url = URL.createObjectURL(new Blob(['\uFEFF' + BULK_TEMPLATE], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'menu-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  async check(): Promise<void> {
    if (this.busy()) return;
    this.forgetCheck();
    const list = readBulkMenu(this.text(), this.store.sharedAddonGroups());
    if (list.error) {
      this.error.set(list.error);
      return;
    }
    const dishes = list.dishes.map((entry) => this.withStation(entry));
    const readable = dishes.filter((entry) => entry.problems.length === 0);
    await this.run(async () => {
      const result = readable.length > 0
        ? await this.api.bulkAddDishes(readable.map(toRequest), true)
        : { newCategories: [], problems: [] };
      const messages = new Map(result.problems.map((problem) => [problem.row, problem.message]));
      this.checked.set({
        dishes: dishes.map((entry) => {
          const message = messages.get(entry.row);
          return message ? { ...entry, problems: [message] } : entry;
        }),
        newCategories: result.newCategories,
        ignoredColumns: list.ignoredColumns,
        unknownGroups: list.unknownGroups
      });
      this.onlyProblems.set(this.problemCount() > 0);
    });
  }

  private withStation(entry: BulkDish): CheckedDish {
    const problems = [...entry.problems];
    let stationId = this.defaultStationId();
    if (entry.stationName) {
      const matches = this.stations().filter((s) => s.name.trim().toLowerCase() === entry.stationName.toLowerCase());
      // The same name can exist at several outlets. The chosen default settles which one is meant.
      const station = matches.length > 1 ? matches.find((s) => s.id === stationId || s.outletId === null) : matches[0];
      stationId = station?.id ?? null;
      if (!station) {
        problems.push(matches.length > 1
          ? `Several stations are named '${entry.stationName}'. Rename one in Menu Settings.`
          : `There is no active kitchen station named '${entry.stationName}'.`);
      }
    } else if (!stationId && this.stations().length > 0) {
      problems.push('No kitchen station. Fill in the Station column or choose one above.');
    }
    const outletIds = this.store.outlets().filter((outlet) => outlet.isActive).map((outlet) => outlet.id);
    const cannotBill = this.store.outletsWithoutTaxRule(entry.dish.taxCategory, outletIds)
      .map((id) => this.store.outlets().find((outlet) => outlet.id === id)?.name);
    return {
      ...entry,
      problems,
      dish: { ...entry.dish, stationId },
      warning: cannotBill.length > 0
        ? `No tax rule for '${entry.dish.taxCategory}' at ${cannotBill.join(', ')}. Bills with this dish fail there until you add one.`
        : null
    };
  }

  async save(): Promise<void> {
    const checked = this.checked();
    if (!checked || this.problemCount() > 0 || this.busy()) return;
    await this.run(async () => {
      const result = await this.api.bulkAddDishes(checked.dishes.map(toRequest), false);
      if (result.problems.length > 0) {
        this.checked.set(null);
        this.error.set('The menu changed since the check, so nothing was saved. Check the list again.');
        return;
      }
      this.text.set('');
      this.checked.set(null);
      this.savedMessage.set(`${result.savedCount} ${result.savedCount === 1 ? 'dish' : 'dishes'} added to the menu.`);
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

function toRequest(entry: BulkDish): BulkAddDish {
  return { row: entry.row, categoryName: entry.categoryName, dish: entry.dish };
}
