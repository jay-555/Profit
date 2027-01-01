import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { ModalComponent } from '../../shared/ui/modal.component';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { DishPickerComponent } from './dish-picker.component';
import { DietaryType, MenuItem, SharedAddonGroup } from './models/menu.models';

interface OptionDraft {
  id?: string;
  name: string;
  price: number | null;
  dietaryType: DietaryType;
  isAvailable: boolean;
}

interface GroupDraft {
  id: string | null;
  name: string;
  minSelections: number | null;
  maxSelections: number | null;
  options: OptionDraft[];
  dishIds: ReadonlySet<string>;
}

/** Add-on groups kept in one place. A change here reaches every dish that offers the group. */
@Component({
  selector: 'app-shared-addons',
  standalone: true,
  imports: [DecimalPipe, DishPickerComponent, FormsModule, ModalComponent, PageStateComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './shared-addons.component.html',
  styleUrl: './menu-extras.css'
})
export class SharedAddonsComponent {
  private readonly api = inject(MenuApiService);
  private readonly confirmDialog = inject(ConfirmService);

  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly groups = signal<SharedAddonGroup[]>([]);
  readonly dishes = signal<MenuItem[]>([]);
  readonly draft = signal<GroupDraft | null>(null);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly message = signal<string | null>(null);
  private opened = '';

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const [groups, dishes] = await Promise.all([this.api.getSharedAddonGroups(), this.api.getMenuItems()]);
      this.groups.set(groups);
      this.dishes.set(dishes.filter((dish) => !dish.archivedAt));
    } catch (error) {
      this.loadError.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  dishNames(group: SharedAddonGroup): string {
    const names = this.dishes().filter((dish) => group.dishIds.includes(dish.id)).map((dish) => dish.name);
    if (names.length === 0) return 'Not on any dish yet.';
    const more = names.length - 4;
    return `On ${names.slice(0, 4).join(', ')}${more > 0 ? ` and ${more} more` : ''}.`;
  }

  choiceRule(group: SharedAddonGroup): string {
    return group.minSelections > 0
      ? `Guests must choose ${group.minSelections}${group.maxSelections > group.minSelections ? ` to ${group.maxSelections}` : ''}`
      : `Guests can choose up to ${group.maxSelections}`;
  }

  open(group: SharedAddonGroup | null): void {
    this.message.set(null);
    this.error.set(null);
    this.draft.set(group
      ? { ...group, options: group.options.map((option) => ({ ...option })), dishIds: new Set(group.dishIds) }
      : { id: null, name: '', minSelections: 0, maxSelections: 1, options: [this.emptyOption()], dishIds: new Set() });
    this.opened = this.snapshot();
  }

  addOption(): void {
    this.draft()?.options.push(this.emptyOption());
  }

  removeOption(index: number): void {
    this.draft()?.options.splice(index, 1);
  }

  async close(): Promise<void> {
    if (this.saving()) return;
    if (this.snapshot() !== this.opened && !(await this.confirmDialog.ask({
      title: 'Discard your changes?', message: 'What you entered has not been saved.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', tone: 'danger'
    }))) return;
    this.draft.set(null);
  }

  problem(draft: GroupDraft): string | null {
    if (!draft.name.trim()) return 'Enter a group name, such as Extra toppings.';
    if (draft.options.length === 0) return 'Add at least one add-on.';
    if (draft.options.some((option) => !option.name.trim())) return 'Enter a name for every add-on, such as Extra cheese.';
    if (draft.options.some((option) => (option.price ?? 0) < 0)) return 'Prices cannot be below 0.';
    const [min, max] = [draft.minSelections ?? 0, draft.maxSelections ?? 0];
    if (min < 0 || max < 1 || max < min) return 'The highest number of choices must be at least 1 and not below the lowest.';
    return min > draft.options.length ? `Guests must choose at least ${min}, but the group has only ${draft.options.length}.` : null;
  }

  async save(): Promise<void> {
    const draft = this.draft();
    if (!draft || this.saving()) return;
    const problem = this.problem(draft);
    this.error.set(problem);
    if (problem) return;
    this.saving.set(true);
    try {
      const saved = await this.api.saveSharedAddonGroup(draft.id, {
        name: draft.name.trim(),
        minSelections: draft.minSelections ?? 0,
        maxSelections: draft.maxSelections ?? 1,
        options: draft.options.map((option, index) => ({ ...option, price: option.price ?? 0, sortOrder: index })),
        dishIds: [...draft.dishIds]
      });
      this.draft.set(null);
      await this.load();
      const count = saved.dishIds.length;
      this.message.set(`${saved.name} saved${count > 0 ? ` and updated on ${count === 1 ? '1 dish' : `${count} dishes`}` : ''}.`);
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async remove(group: SharedAddonGroup): Promise<void> {
    this.message.set(null);
    this.error.set(null);
    const confirmed = await this.confirmDialog.ask({
      title: `Delete ${group.name}?`,
      message: group.dishIds.length > 0
        ? 'The dishes that use it keep these add-ons as their own. You will then edit them dish by dish.'
        : 'No dish uses it.',
      confirmLabel: 'Delete',
      tone: 'danger'
    });
    if (!confirmed) return;
    this.saving.set(true);
    try {
      await this.api.deleteSharedAddonGroup(group.id);
      await this.load();
      this.message.set(`${group.name} deleted.`);
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  private emptyOption(): OptionDraft {
    return { name: '', price: null, dietaryType: 'veg', isAvailable: true };
  }

  private snapshot(): string {
    const draft = this.draft();
    return draft ? JSON.stringify({ ...draft, dishIds: [...draft.dishIds].sort() }) : '';
  }
}
