import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';

@Component({
  selector: 'app-outlet-context-selector',
  standalone: true,
  imports: [FormsModule],
  styles: [`
    :host { display: block; min-width: 0; }
    .outlet-switcher { display: flex; align-items: center; flex-wrap: nowrap; gap: 6px; }
    .outlet-switcher select { width: clamp(7rem, 22vw, 12rem); min-width: 0; min-height: 44px; }
    .outlet-switcher button { min-width: 44px; min-height: 44px; flex-shrink: 0; }
    @media (max-width: 768px) { .outlet-switcher select { flex: 1; width: 100%; } }
    .outlet-status { margin: 4px 0 0; font-size: 12px; color: var(--ink-secondary); }
  `],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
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
    @if (context.loading()) { <p role="status" class="outlet-status">Loading outlets…</p> }
    @if (context.error()) { <p role="alert" class="outlet-status">{{ context.error() }}</p> }
    @if (context.loaded() && !context.loading() && !context.choices().length) {
      <p role="status" class="outlet-status">No accessible outlets. Contact your restaurant owner for access.</p>
    }
    @if (context.blocked()) { <p class="outlet-status">Finish current edits first.</p> }
  `
})
export class OutletContextSelectorComponent {
  readonly context = inject(OutletSelectionService);
}
