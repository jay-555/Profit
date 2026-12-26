import { TestBed } from '@angular/core/testing';
import { InstallCardComponent } from '../../shared/ui/install-card.component';
import { INSTALL_DISMISSED_KEY, InstallPromptEvent, InstallService, isAppleTouch } from './install.service';

function offer(): InstallPromptEvent {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as InstallPromptEvent;
  event.prompt = jasmine.createSpy('prompt').and.resolveTo(undefined);
  return event;
}

describe('installing the app', () => {
  beforeEach(() => localStorage.removeItem(INSTALL_DISMISSED_KEY));
  afterEach(() => localStorage.removeItem(INSTALL_DISMISSED_KEY));

  it('knows an iPhone or iPad, including one that says it is a Mac', () => {
    expect(isAppleTouch('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', 5)).toBeTrue();
    expect(isAppleTouch('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 5)).toBeTrue();
    expect(isAppleTouch('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 0)).toBeFalse();
    expect(isAppleTouch('Mozilla/5.0 (Linux; Android 15)', 5)).toBeFalse();
  });

  it('shows the card when the browser offers, and asks once', async () => {
    const fixture = TestBed.createComponent(InstallCardComponent);
    const service = TestBed.inject(InstallService);
    const event = offer();
    window.dispatchEvent(event);
    fixture.detectChanges();
    expect(event.defaultPrevented).toBeTrue();

    (fixture.nativeElement.querySelector('[data-action="install"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await service.install();
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
  });

  it('stays away after "Not now" but can still be installed from the menu', () => {
    const fixture = TestBed.createComponent(InstallCardComponent);
    window.dispatchEvent(offer());
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('[data-action="dismiss"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
    expect(localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe('1');
    expect(TestBed.inject(InstallService).available()).toBeTrue();
  });

  it('offers nothing once installed', () => {
    const service = TestBed.inject(InstallService);
    window.dispatchEvent(offer());
    window.dispatchEvent(new Event('appinstalled'));
    expect(service.available()).toBeFalse();
  });
});
