import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { ModalComponent } from '../../shared/ui/modal.component';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { DishPickerComponent } from './dish-picker.component';
import { MenuItem, TimedMenu } from './models/menu.models';

interface TimedMenuDraft {
  id: string | null;
  name: string;
  days: ReadonlySet<number>;
  startsAt: string;
  endsAt: string;
  dishIds: ReadonlySet<string>;
}

/** The week as people read it. 0 is Sunday. */
const WEEK = [
  { day: 1, name: 'Mon' }, { day: 2, name: 'Tue' }, { day: 3, name: 'Wed' }, { day: 4, name: 'Thu' },
  { day: 5, name: 'Fri' }, { day: 6, name: 'Sat' }, { day: 0, name: 'Sun' }
];

/** "07:30" as "7:30 AM". */
export function clockTime(time: string): string {
  const [hours, minutes] = time.split(':');
  return `${Number(hours) % 12 || 12}:${minutes} ${Number(hours) < 12 ? 'AM' : 'PM'}`;
}

/** Menus served at set times, such as Breakfast. Their dishes are sold only while the menu is on. */
@Component({
  selector: 'app-timed-menus',
  standalone: true,
  imports: [DishPickerComponent, FormsModule, ModalComponent, PageStateComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './timed-menus.component.html',
  styleUrl: './menu-extras.css'
})
export class TimedMenusComponent {
  private readonly api = inject(MenuApiService);
  private readonly confirmDialog = inject(ConfirmService);

  readonly week = WEEK;
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly menus = signal<TimedMenu[]>([]);
  readonly dishes = signal<MenuItem[]>([]);
  readonly draft = signal<TimedMenuDraft | null>(null);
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
      const [menus, dishes] = await Promise.all([this.api.getTimedMenus(), this.api.getMenuItems()]);
      this.menus.set(menus);
      this.dishes.set(dishes.filter((dish) => !dish.archivedAt));
    } catch (error) {
      this.loadError.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  times(menu: { startsAt: string; endsAt: string }): string {
    return `${clockTime(menu.startsAt)} to ${clockTime(menu.endsAt)}${menu.endsAt < menu.startsAt ? ' the next day' : ''}`;
  }

  dayNames(days: number[]): string {
    if (days.length === 7) return 'Every day';
    return WEEK.filter((entry) => days.includes(entry.day)).map((entry) => entry.name).join(', ');
  }

  dishNames(menu: TimedMenu): string {
    const names = this.dishes().filter((dish) => menu.dishIds.includes(dish.id)).map((dish) => dish.name);
    const more = names.length - 6;
    return names.length === 0 ? 'No dishes on it now.' : `${names.slice(0, 6).join(', ')}${more > 0 ? ` and ${more} more` : ''}.`;
  }

  open(menu: TimedMenu | null): void {
    this.message.set(null);
    this.error.set(null);
    this.draft.set(menu
      ? { ...menu, startsAt: menu.startsAt.slice(0, 5), endsAt: menu.endsAt.slice(0, 5), days: new Set(menu.days), dishIds: new Set(menu.dishIds) }
      : { id: null, name: '', days: new Set(WEEK.map((entry) => entry.day)), startsAt: '', endsAt: '', dishIds: new Set() });
    this.opened = this.snapshot();
  }

  toggleDay(draft: TimedMenuDraft, day: number): void {
    const days = new Set(draft.days);
    if (!days.delete(day)) days.add(day);
    draft.days = days;
  }

  async close(): Promise<void> {
    if (this.saving()) return;
    if (this.snapshot() !== this.opened && !(await this.confirmDialog.ask({
      title: 'Discard your changes?', message: 'What you entered has not been saved.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', tone: 'danger'
    }))) return;
    this.draft.set(null);
  }

  problem(draft: TimedMenuDraft): string | null {
    if (!draft.name.trim()) return 'Enter a name, such as Breakfast.';
    if (!draft.startsAt || !draft.endsAt) return 'Choose when this menu starts and ends.';
    if (draft.startsAt === draft.endsAt) return 'The start and end time are the same. Choose when this menu ends.';
    if (draft.days.size === 0) return 'Tick at least one day.';
    return draft.dishIds.size === 0 ? 'Tick at least one dish.' : null;
  }

  async save(): Promise<void> {
    const draft = this.draft();
    if (!draft || this.saving()) return;
    const problem = this.problem(draft);
    this.error.set(problem);
    if (problem) return;
    this.saving.set(true);
    try {
      const saved = await this.api.saveTimedMenu(draft.id, {
        name: draft.name.trim(),
        days: [...draft.days].sort(),
        startsAt: `${draft.startsAt}:00`,
        endsAt: `${draft.endsAt}:00`,
        dishIds: [...draft.dishIds]
      });
      this.draft.set(null);
      await this.load();
      this.message.set(`${saved.name} saved. It is ${saved.isOnNow ? 'on now' : 'off now, so its dishes cannot be ordered until it starts'}.`);
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async remove(menu: TimedMenu): Promise<void> {
    this.message.set(null);
    this.error.set(null);
    const confirmed = await this.confirmDialog.ask({
      title: `Delete ${menu.name}?`,
      message: 'Its dishes stay on the menu. Those on no other timed menu are then sold all day.',
      confirmLabel: 'Delete',
      tone: 'danger'
    });
    if (!confirmed) return;
    this.saving.set(true);
    try {
      await this.api.deleteTimedMenu(menu.id);
      await this.load();
      this.message.set(`${menu.name} deleted.`);
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  private snapshot(): string {
    const draft = this.draft();
    return draft ? JSON.stringify({ ...draft, days: [...draft.days].sort(), dishIds: [...draft.dishIds].sort() }) : '';
  }
}
