import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ToastService } from '../../services/toast.service';
import { IconComponent } from './icon.component';

@Component({
  selector: 'app-toast',
  standalone: true,
  imports: [CommonModule, IconComponent],
  template: `
    <div class="desk-toast-stack" aria-live="polite">
      @for (t of toastService.toasts(); track t.id) {
        <div
          class="desk-toast"
          [class.is-warning]="t.type === 'warning'"
          [class.is-error]="t.type === 'error'"
          [class.is-info]="t.type === 'info'"
        >
          <app-icon
            [name]="t.type === 'success' ? 'check' : t.type === 'warning' ? 'alert-circle' : t.type === 'error' ? 'x' : 'help'"
            [size]="16"
          ></app-icon>
          <div class="min-w-0 flex-1">
            <h4>{{ t.title }}</h4>
            <p>{{ t.message }}</p>
          </div>
          <button type="button" (click)="toastService.remove(t.id)" [attr.aria-label]="'Dismiss ' + t.title">
            <app-icon name="x" [size]="14"></app-icon>
          </button>
        </div>
      }
    </div>
  `,
})
export class ToastComponent {
  constructor(public toastService: ToastService) {}
}
