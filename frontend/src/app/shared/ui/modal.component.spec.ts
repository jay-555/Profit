import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ModalComponent } from './modal.component';

@Component({
  standalone: true,
  imports: [ModalComponent],
  template: `<app-modal [open]="open()" heading="Edit table" [variant]="variant()" (closed)="closes = closes + 1; open.set(false)">
    <p class="body">Body</p><button modal-actions type="button" class="save">Save</button></app-modal>`
})
class HostComponent {
  readonly open = signal(false);
  readonly variant = signal<'dialog' | 'drawer'>('dialog');
  closes = 0;
}

describe('ModalComponent', () => {
  it('opens, projects content and actions, and closes from the close button', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const dialog = el.querySelector('dialog')!;
    expect(dialog.open).toBeFalse();
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    expect(dialog.open).toBeTrue();
    expect(dialog.getAttribute('aria-labelledby')).toBe(el.querySelector('h2')!.id);
    expect(el.querySelector('.ui-dialog-body .body')).not.toBeNull();
    expect(el.querySelector('.ui-dialog-actions .save')).not.toBeNull();
    (el.querySelector('.ui-icon-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.componentInstance.closes).toBe(1);
    expect(dialog.open).toBeFalse();
  });

  it('applies the drawer variant and closes on Escape', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.variant.set('drawer');
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    const dialog: HTMLDialogElement = fixture.nativeElement.querySelector('dialog');
    expect(dialog.classList).toContain('ui-drawer');
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.closes).toBe(1);
  });
});
