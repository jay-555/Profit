import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

@Component({
  selector: 'app-operations-header',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="ops-header" [class.is-compact]="compact()">
      <div>
        @if (compact()) {
          <div class="cmp-row">
            <h1 class="ops-title">{{ heading() }}</h1>
            <span class="cmp-outlet">{{ outlet() }}</span>
            @if (status()) { <span class="cmp-status" role="status" [attr.data-live]="status().startsWith('Live')">{{ status() }}</span> }
          </div>
          <p class="cmp-detail">{{ detail() }}</p>
        } @else {
          <p class="ops-kicker">{{ outlet() }}</p>
          <h1 class="ops-title">{{ heading() }}</h1>
          <p class="ops-sub">{{ detail() }}</p>
          @if (status()) { <p class="ops-panel-sub" role="status">{{ status() }}</p> }
        }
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
    /* Compact: title, outlet and live state share one line; the longer description stays for screen readers only. */
    .is-compact { padding-bottom: 0 !important; gap: .5rem; align-items: center; }
    .cmp-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: .15rem .75rem; }
    .is-compact .ops-title { font-size: 1.4rem !important; }
    .cmp-outlet { color: var(--ink-secondary); font-size: .9rem; font-weight: 600; }
    .cmp-status { display: inline-flex; align-items: center; gap: .35rem; color: var(--ink-muted); font-size: .8rem; }
    .cmp-status::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--ink-muted); }
    .cmp-status[data-live=true]::before { background: var(--status-success-dot, #12805C); }
    .cmp-detail { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .is-compact button { min-height: 38px; padding: 0 1rem; }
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
  /** One-line header for busy working screens. */
  readonly compact = input(false);
  readonly refresh = output<void>();
}
