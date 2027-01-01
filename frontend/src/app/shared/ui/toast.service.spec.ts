import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ToastHostComponent } from './toast-host.component';
import { ToastService } from './toast.service';

describe('ToastService', () => {
  it('auto-dismisses success toasts but keeps errors until dismissed', fakeAsync(() => {
    const toasts = TestBed.inject(ToastService);
    toasts.success('Saved.');
    const errorId = toasts.error('Could not save.');
    expect(toasts.toasts().length).toBe(2);
    tick(4000);
    expect(toasts.toasts().map((t) => t.message)).toEqual(['Could not save.']);
    toasts.dismiss(errorId);
    expect(toasts.toasts().length).toBe(0);
  }));

  it('ignores blank messages, merges duplicates and keeps at most four', fakeAsync(() => {
    const toasts = TestBed.inject(ToastService);
    expect(toasts.info('   ')).toBe(0);
    const first = toasts.error('Offline');
    expect(toasts.error('Offline')).toBe(first);
    for (let i = 0; i < 6; i++) toasts.error('Error ' + i);
    expect(toasts.toasts().length).toBe(4);
    tick(4000);
  }));

  it('renders errors as alerts and dismisses on click', () => {
    const fixture = TestBed.createComponent(ToastHostComponent);
    const toasts = TestBed.inject(ToastService);
    toasts.error('Payment failed.');
    fixture.detectChanges();
    const alert: HTMLElement = fixture.nativeElement.querySelector('[role=alert]');
    expect(alert.textContent).toContain('Payment failed.');
    (fixture.nativeElement.querySelector('.ui-toast-close') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.ui-toast')).toBeNull();
  });
});
