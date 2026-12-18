import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

@Component({
  selector: 'app-operations-header',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="ops-header">
      <div>
        <p class="ops-kicker">{{ outlet() }}</p>
        <h1 class="ops-title">{{ heading() }}</h1>
        <p class="ops-sub">{{ detail() }}</p>
        @if (status()) { <p class="ops-panel-sub" role="status">{{ status() }}</p> }
      </div>
      @if (action()) {
        <button type="button" [disabled]="disabled()" (click)="refresh.emit()">{{ action() }}</button>
      }
    </header>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .ops-header > div { min-width: 0; overflow-wrap: anywhere; }
    button {
      background: var(--accent-primary);
      color: var(--ink-inverse);
      border: 0;
      border-radius: var(--radius-md);
      min-height: 44px;
      padding: 0 1.25rem;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: var(--accent-hover); }
    button:disabled { cursor: progress; opacity: .75; }
    button:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: 3px; }
    @media (max-width: 600px) {
      .ops-header { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:.5rem; }
      .ops-header>div { display:contents; }
      .ops-kicker { grid-column:1 / -1; margin:0; }
      .ops-title { grid-column:1; }
      .ops-sub,.ops-panel-sub { grid-column:1 / -1; margin:0; }
      button { grid-column:2; grid-row:2; padding-inline:.75rem; font-size:.85rem; max-width:9rem; }
    }
  `]
})
export class OperationsHeaderComponent {
  readonly outlet = input.required<string>();
  readonly heading = input.required<string>();
  readonly detail = input.required<string>();
  readonly status = input('');
  readonly action = input('');
  readonly disabled = input(false);
  readonly refresh = output<void>();
}
