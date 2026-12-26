import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { ConfirmService } from './confirm.service';

@Component({
  selector: 'app-confirm-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="ui-dialog" aria-labelledby="ui-confirm-title" (cancel)="$event.preventDefault(); confirm.settle(false)">
      @if (confirm.request(); as req) {
        <h2 id="ui-confirm-title">{{ req.title }}</h2>
        @if (req.message) { <p>{{ req.message }}</p> }
        <div class="ui-dialog-actions">
          <button type="button" class="ui-button" (click)="confirm.settle(false)">{{ req.cancelLabel }}</button>
          <button type="button" class="book-primary" [class.ui-danger]="req.tone === 'danger'" (click)="confirm.settle(true)">{{ req.confirmLabel }}</button>
        </div>
      }
    </dialog>
  `
})
export class ConfirmDialogComponent {
  readonly confirm = inject(ConfirmService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const el = this.dialog().nativeElement;
      const open = this.confirm.request() !== null;
      if (open && !el.open) {
        if (typeof el.showModal === 'function') el.showModal();
        else el.setAttribute('open', '');
      } else if (!open && el.open) {
        if (typeof el.close === 'function') el.close();
        else el.removeAttribute('open');
      }
    });
  }
}
