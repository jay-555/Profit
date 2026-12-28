import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MenuItem } from './models/menu.models';

/** A searchable list of dishes by category, with a tick for each one chosen. */
@Component({
  selector: 'app-dish-picker',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset class="picker">
      <legend>{{ heading() }}</legend>
      <small class="field-hint">{{ hint() }}</small>
      <div class="picker-bar">
        <input class="desk-input" type="search" aria-label="Find a dish" placeholder="Find a dish or category" [disabled]="disabled()"
          [ngModel]="query()" (ngModelChange)="query.set($event)" [ngModelOptions]="{ standalone: true }" />
        <button type="button" class="ui-button" [disabled]="disabled() || shown().length === 0" (click)="chooseShown(!allShownChosen())">
          {{ allShownChosen() ? 'Untick' : 'Tick' }} {{ query().trim() ? 'these ' + shown().length : 'all' }}
        </button>
      </div>
      <div class="picker-list" tabindex="0" role="group" [attr.aria-label]="heading()">
        @for (group of groups(); track group.category) {
          <strong>{{ group.category }}</strong>
          @for (dish of group.dishes; track dish.id) {
            <label class="desk-checkbox">
              <input type="checkbox" [checked]="chosen().has(dish.id)" [disabled]="disabled()" (change)="toggle(dish.id)" /> {{ dish.name }}
            </label>
          }
        } @empty {
          <p class="book-muted">{{ dishes().length === 0 ? 'No dishes on the menu yet.' : 'No dish matches. Try another word.' }}</p>
        }
      </div>
      <small role="status">{{ chosenCount() === 1 ? '1 dish chosen' : chosenCount() + ' dishes chosen' }}</small>
    </fieldset>
  `,
  styles: [`
    .picker { display: grid; gap: 8px; margin: 0; padding: 0; border: 0; min-width: 0; }
    .picker legend { padding: 0; font-weight: 600; }
    .picker-bar { display: flex; gap: 8px; }
    .picker-bar input { flex: 1; min-width: 0; }
    .picker-bar button { white-space: nowrap; min-height: 44px; }
    .picker-list { display: grid; max-height: 280px; overflow: auto; padding: 4px 12px; border: 1px solid var(--border-hairline); border-radius: var(--radius-md); }
    .picker-list strong { margin-top: 10px; font-size: 13px; }
    .picker-list label { min-height: 44px; align-content: center; overflow-wrap: anywhere; }
  `]
})
export class DishPickerComponent {
  readonly heading = input.required<string>();
  readonly hint = input.required<string>();
  readonly dishes = input.required<MenuItem[]>();
  readonly chosen = input.required<ReadonlySet<string>>();
  readonly disabled = input(false);
  readonly chosenChange = output<ReadonlySet<string>>();

  readonly query = signal('');
  readonly shown = computed(() => {
    const query = this.query().trim().toLowerCase();
    return this.dishes().filter((dish) => `${dish.name} ${dish.categoryName}`.toLowerCase().includes(query));
  });
  readonly groups = computed(() => {
    const byCategory = new Map<string, MenuItem[]>();
    for (const dish of this.shown()) {
      byCategory.set(dish.categoryName, [...(byCategory.get(dish.categoryName) ?? []), dish]);
    }
    return [...byCategory].map(([category, dishes]) => ({ category, dishes }));
  });
  readonly allShownChosen = computed(() => this.shown().length > 0 && this.shown().every((dish) => this.chosen().has(dish.id)));
  /** An archived dish stays chosen without being listed, so only listed ones are counted. */
  readonly chosenCount = computed(() => this.dishes().filter((dish) => this.chosen().has(dish.id)).length);

  toggle(id: string): void {
    const chosen = new Set(this.chosen());
    if (!chosen.delete(id)) chosen.add(id);
    this.chosenChange.emit(chosen);
  }

  chooseShown(choose: boolean): void {
    const chosen = new Set(this.chosen());
    for (const dish of this.shown()) {
      if (choose) chosen.add(dish.id);
      else chosen.delete(dish.id);
    }
    this.chosenChange.emit(chosen);
  }
}
