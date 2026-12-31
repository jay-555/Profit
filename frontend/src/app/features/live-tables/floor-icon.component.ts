import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

const PATHS = {
  table: 'M3 9h18M5 9l-1 11M19 9l1 11M8 9V5h8v4',
  available: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8 12.5l2.5 2.5L16 9.5',
  occupied: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-4 3-6 7-6s7 2 7 6M16 3.5a4 4 0 0 1 0 7.5M19 15c2 1 3 3 3 6',
  running: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2',
  not_sent: 'M21 3L10 14M21 3l-7 18-4-7-7-4z',
  food_ready: 'M5 17v-6a7 7 0 0 1 14 0v6M3 17h18M10 21h4',
  served: 'M4 15a8 8 0 0 1 16 0M2 18h20M12 7V5',
  bill_printed: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6'
} as const;
export type FloorIcon = keyof typeof PATHS;

/** Decorative line icon; the words beside it carry the meaning. */
@Component({
  selector: 'app-floor-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path [attr.d]="path()" /></svg>`,
  styles: [`
    :host { display: inline-flex; width: 1em; height: 1em; flex: none; }
    svg { width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  `]
})
export class FloorIconComponent {
  readonly name = input.required<FloorIcon>();
  readonly path = computed(() => PATHS[this.name()]);
}
