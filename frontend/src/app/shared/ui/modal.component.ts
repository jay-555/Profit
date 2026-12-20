import { ChangeDetectionStrategy, Component, ElementRef, effect, input, output, viewChild } from '@angular/core';

let nextModalId = 1;

/**
 * Accessible modal built on the native dialog element (focus trap and Escape for free).
 * variant="drawer" slides in from the right; on small screens both become a bottom sheet.
 * Put action buttons in an element with the "modal-actions" attribute.
 */
@Component({
  selector: 'app-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="ui-dialog" [class.ui-drawer]="variant() === 'drawer'" [class.ui-dialog-wide]="size() === 'wide'"
      [attr.aria-labelledby]="titleId" (cancel)="$event.preventDefault(); closed.emit()" (click)="onBackdrop($event)">
      <header class="ui-dialog-header">
        <h2 [id]="titleId">{{ heading() }}</h2>
        <button type="button" class="ui-icon-button" aria-label="Close" (click)="closed.emit()">×</button>
      </header>
      <div class="ui-dialog-body"><ng-content /></div>
      <div class="ui-dialog-actions"><ng-content select="[modal-actions]" /></div>
    </dialog>
  `
})
export class ModalComponent {
  readonly open = input(false);
  readonly heading = input.required<string>();
  readonly variant = input<'dialog' | 'drawer'>('dialog');
  readonly size = input<'normal' | 'wide'>('normal');
  readonly closed = output<void>();
  readonly titleId = `ui-modal-title-${nextModalId++}`;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const el = this.dialog().nativeElement;
      if (this.open() && !el.open) {
        if (typeof el.showModal === 'function') el.showModal();
        else el.setAttribute('open', '');
      } else if (!this.open() && el.open) {
        if (typeof el.close === 'function') el.close();
        else el.removeAttribute('open');
      }
    });
  }

  onBackdrop(event: MouseEvent): void {
    // A click on the dialog element itself (not its content) is a click on the backdrop.
    if (event.target === this.dialog().nativeElement) this.closed.emit();
  }
}
