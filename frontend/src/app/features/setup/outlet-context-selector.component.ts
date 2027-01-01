import { Component, computed, inject, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';

@Component({
  selector: 'app-outlet-context-selector',
  standalone: true,
  imports: [FormsModule],
  styles: [`
    :host { display: block; min-width: 0; position: relative; }
    .outlet-switcher { display: flex; align-items: center; flex-wrap: nowrap; gap: 6px; }
    .outlet-switcher select { width: clamp(8rem, 22vw, 13.5rem); min-width: 0; min-height: 44px; }
    .outlet-switcher button { min-width: 44px; min-height: 44px; flex-shrink: 0; border-radius: var(--radius-md); padding: 0 10px; }
    .outlet-name { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
    .outlet-name-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .outlet-status-anchor {
      position: absolute;
      left: 0;
      top: calc(100% + 6px);
      z-index: 45;
      display: flex;
      flex-direction: column;
      gap: 4px;
      width: max-content;
      max-width: min(360px, 85vw);
      pointer-events: none;
    }
    .outlet-status {
      margin: 0;
      padding: 5px 10px;
      border-radius: var(--radius-md);
      border: 1px solid var(--border-hairline);
      background: var(--bg-elevated);
      color: var(--ink-secondary);
      font-size: 12px;
      line-height: 1.35;
      box-shadow: 0 8px 20px -10px rgba(25, 23, 20, 0.25);
      pointer-events: auto;
    }
    .outlet-status.is-error {
      background: var(--status-danger-bg);
      border-color: var(--status-danger-border);
      color: var(--status-danger-ink);
    }
    .outlet-status.is-warn {
      background: var(--status-warning-bg);
      border-color: var(--status-warning-border);
      color: var(--status-warning-ink);
    }
    @media (max-width: 768px) {
      .outlet-switcher select { flex: 1; width: 100%; }
      .outlet-status-anchor { right: 0; width: auto; max-width: 100%; }
    }
  `],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @if (onlyOutlet(); as outlet) {
      <p class="outlet-name"><span class="outlet-name-label">Active outlet</span> {{ outlet.name }}</p>
    } @else if (context.choices().length || context.error() || context.loaded()) {
      <div class="outlet-switcher book-actions">
        <select class="desk-input" aria-label="Active outlet"
          [ngModel]="context.selected()?.id ?? ''"
          [disabled]="context.loading() || context.blocked() || !context.choices().length"
          (ngModelChange)="context.choose($event)">
          <option value="" disabled>Choose an outlet</option>
          @for (outlet of context.choices(); track outlet.id) {
            <option [value]="outlet.id">{{ outlet.name }}</option>
          }
        </select>
        <button type="button" (click)="context.reload()" [disabled]="context.blocked() || context.loading()"
          aria-label="Refresh outlet access" title="Refresh outlet access">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20 10a8 8 0 1 0-2 7M20 4v6h-6" />
          </svg>
        </button>
      </div>
    }
    @if (switching() || context.error() || (context.loaded() && !context.loading() && !context.choices().length) || context.blocked()) {
      <div class="outlet-status-anchor">
        @if (switching()) { <p role="status" class="outlet-status">Loading outlets…</p> }
        @if (context.error()) { <p role="alert" class="outlet-status is-error">{{ context.error() }}</p> }
        @if (context.loaded() && !context.loading() && !context.choices().length) {
          <p role="status" class="outlet-status is-warn">No accessible outlets. Contact your restaurant owner for access.</p>
        }
        @if (context.blocked()) { <p class="outlet-status is-warn">{{context.pendingSwitch?.() ? 'Another tab changed outlets. Finish your edits to switch.' : 'Finish current edits first.'}}</p> }
      </div>
    }
  `
})
export class OutletContextSelectorComponent {
  readonly context = inject(OutletSelectionService);
  /** Set when there is nothing to choose between. */
  readonly onlyOutlet = computed(() => this.context.choices().length === 1 ? this.context.selected() : null);
  /** The first load is announced by the page itself, so only later switches are reported here. */
  readonly switching = computed(() => this.context.loading() && !!this.context.selected());
}
