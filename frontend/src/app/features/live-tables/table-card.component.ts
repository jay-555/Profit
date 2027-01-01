import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { FloorIconComponent } from './floor-icon.component';
import type { CardState } from './floor-view';

/**
 * The face of one table card. It only shows what it is given, so permissions and money rules stay with the floor.
 * The floor wraps it in the link or button that opens the table.
 */
@Component({
  selector: 'app-table-card',
  standalone: true,
  imports: [FloorIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="top"><app-floor-icon name="table" /><strong class="name">{{ label() }}</strong><span class="seats">{{ seats() }} seats</span></span>
    <span class="tile-state" [attr.data-state]="state()"><app-floor-icon [name]="state()" /><span>{{ stateLabel() }}</span></span>
    @if (amount() || note() || meta() || linked() > 1) {
      <span class="info">
        @if (amount(); as value) { <strong class="tile-amount">{{ value }}</strong> }
        @if (caption()) { <span class="tile-meta">{{ caption() }}</span> }
        @if (note()) { <span class="tile-meta">{{ note() }}</span> }
        @if (meta()) { <span class="tile-meta">{{ meta() }}</span> }
        @if (linked() > 1) { <span class="tile-meta">Linked · {{ linked() }} tables</span> }
      </span>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; align-items: flex-start; gap: .2rem; width: 100%; height: 100%; min-width: 0; }
    .top { display: flex; align-items: baseline; gap: .35rem; max-width: 100%; padding-right: 24px; }
    .top app-floor-icon { align-self: center; color: var(--tone-ink); font-size: 1.1rem; }
    .name { font-size: 1.4rem; font-weight: 700; line-height: 1.15; overflow-wrap: anywhere; color: var(--ink-primary); }
    .tile-state { display: inline-flex; align-items: center; gap: .3rem; }
    .tile-state { font-size: .8125rem; font-weight: 600; color: var(--tone-ink); }
    .seats { font-size: .75rem; color: var(--ink-secondary); white-space: nowrap; }
    .info { display: grid; gap: .05rem; margin-top: auto; padding-top: .15rem; min-width: 0; }
    .tile-amount { font-size: 1.05rem; color: var(--ink-primary); }
    .tile-meta { font-size: .75rem; color: var(--ink-secondary); }
  `]
})
export class TableCardComponent {
  readonly label = input.required<string>();
  readonly seats = input.required<number>();
  readonly state = input.required<CardState>();
  readonly stateLabel = input.required<string>();
  /** Already formatted, and only passed to staff who may see it. */
  readonly amount = input('');
  readonly caption = input('');
  readonly note = input('');
  readonly meta = input('');
  readonly linked = input(0);
}
