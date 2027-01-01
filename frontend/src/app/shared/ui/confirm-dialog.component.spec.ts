import { TestBed } from '@angular/core/testing';
import { ConfirmDialogComponent } from './confirm-dialog.component';
import { ConfirmService } from './confirm.service';

describe('ConfirmDialogComponent', () => {
  function setup() {
    const fixture = TestBed.createComponent(ConfirmDialogComponent);
    const service = TestBed.inject(ConfirmService);
    fixture.detectChanges();
    return { fixture, service, el: fixture.nativeElement as HTMLElement };
  }

  it('resolves true when confirmed and closes the dialog', async () => {
    const { fixture, service, el } = setup();
    const answer = service.ask({ title: 'Delete dish?', message: 'Cannot be undone.', confirmLabel: 'Delete', tone: 'danger' });
    fixture.detectChanges();
    const dialog = el.querySelector('dialog')!;
    expect(dialog.open).toBeTrue();
    expect(el.textContent).toContain('Delete dish?');
    const confirmButton = el.querySelector('.book-primary') as HTMLButtonElement;
    expect(confirmButton.classList).toContain('ui-danger');
    confirmButton.click();
    expect(await answer).toBeTrue();
    fixture.detectChanges();
    expect(dialog.open).toBeFalse();
  });

  it('resolves false on cancel and on Escape', async () => {
    const { fixture, service, el } = setup();
    const first = service.ask({ title: 'Remove?' });
    fixture.detectChanges();
    (el.querySelector('.ui-button') as HTMLButtonElement).click();
    expect(await first).toBeFalse();

    const second = service.ask({ title: 'Remove again?' });
    fixture.detectChanges();
    el.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(await second).toBeFalse();
  });

  it('cancels an earlier question when a new one is asked', async () => {
    const { service } = setup();
    const first = service.ask({ title: 'First' });
    void service.ask({ title: 'Second' });
    expect(await first).toBeFalse();
    expect(service.request()?.title).toBe('Second');
    service.settle(false);
  });
});
