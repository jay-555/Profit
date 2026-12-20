import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import type { LiveTable, LiveTableStatus } from '../../core/tenant/live-tables.service';

export type FloorStatus = LiveTableStatus | 'all';

export function matchesTable(table: LiveTable, query: string): boolean {
  const value = query.trim().toLowerCase();
  return table.label.toLowerCase().includes(value) || table.areaName.toLowerCase().includes(value);
}

@Component({
  selector: 'app-floor-filter',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="toolbar">
      <div role="group" aria-label="Filter tables by status">
        @for (option of options(); track option.key) {
          <button type="button" [disabled]="disabled()" [attr.aria-pressed]="status() === option.key"
            [attr.data-status]="option.key" (click)="status.set(option.key)">
            {{ option.label }} <strong>{{ option.count }}</strong>
          </button>
        }
      </div>
      <label>
        <span>Find a table</span>
        <input class="desk-input" type="search" placeholder="Table or area" [value]="query()"
          [disabled]="disabled()" (input)="query.set($any($event.target).value)" />
      </label>
      <ng-content />
    </div>
  `,
  styles: [`
    .toolbar { display: flex; flex-wrap: wrap; gap: .5rem .75rem; align-items: end; }
    [role=group] { display: flex; gap: .4rem; flex-wrap: wrap; flex: 1 1 auto; }
    button {
      display: flex; align-items: center; justify-content: space-between; gap: .7rem;
      min-height: 40px; padding: .35rem .7rem; color: var(--ink-secondary);
      background: var(--bg-surface); border: 1px solid var(--border-strong);
      border-radius: var(--radius-md); font: inherit; font-size: .875rem; cursor: pointer;
    }
    button[aria-pressed=true] { color: var(--accent-ink); border-color: var(--accent-primary); background: var(--accent-tint); }
    button:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: 2px; }
    button[data-status]:not([data-status=all])::before { content: ""; width: 9px; height: 9px; border-radius: 50%; background: var(--dot); flex: none; }
    button[data-status=available] { --dot: var(--status-success-dot); }
    button[data-status=occupied] { --dot: var(--status-warning-dot); }
    button[data-status=cleaning] { --dot: var(--ink-muted); }
    strong { font-variant-numeric: tabular-nums; margin-left: auto; }
    label { display: grid; gap: .2rem; font-size: .78rem; font-weight: 600; min-width: 0; }
    input { min-height: 40px; min-width: 0; width: 100%; font-size: 1rem; }
    @media (max-width: 760px) {
      [role=group] { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); width: 100%; }
      label { flex: 1 1 10rem; }
    }
  `]
})
export class FloorFilterComponent {
  readonly tables = input.required<readonly LiveTable[]>();
  readonly disabled = input(false);
  readonly status = model<FloorStatus>('all');
  readonly query = model('');
  readonly options = computed(() => {
    const counts = { all: 0, occupied: 0, available: 0, cleaning: 0 };
    for (const table of this.tables()) {
      if (!matchesTable(table, this.query())) continue;
      counts.all++;
      counts[table.status]++;
    }
    return (['all', 'available', 'occupied', 'cleaning'] as const).map(key => ({
      key, label: key === 'all' ? 'All tables' : key[0].toUpperCase() + key.slice(1), count: counts[key]
    }));
  });
}
