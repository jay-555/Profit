import { Component, EventEmitter, Input, Output } from '@angular/core';
import { IconComponent } from './icon.component';

@Component({
  selector: 'app-book-state',
  standalone: true,
  imports: [IconComponent],
  styles: [`
    .book-state {
      display: flex; flex-direction: column; align-items: flex-start; gap: 10px;
      max-width: 420px; padding: 20px; border: 1px solid var(--border-hairline);
      border-radius: 10px; background: var(--bg-surface);
    }
    .book-state p { margin: 0; }
    .book-state button {
      min-height: 44px; padding: 0 14px; border: 0; border-radius: 8px;
      background: var(--accent-primary); color: #fff; font: inherit; font-weight: 650; cursor: pointer;
    }
  `],
  template: `
    <div class="book-state" role="status">
      <app-icon [name]="icon" [size]="22"></app-icon>
      <p>{{ line }}</p>
      <button type="button" (click)="action.emit()">{{ actionLabel }}</button>
    </div>
  `,
})
export class BookStateComponent {
  @Input() icon = 'alert-circle';
  @Input() line = '';
  @Input() actionLabel = 'Try again';
  @Output() action = new EventEmitter<void>();
}
