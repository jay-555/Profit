import { TestBed } from '@angular/core/testing';
import { SwUpdate } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { UpdateBannerComponent } from '../../shared/ui/update-banner.component';
import { AppUpdateService } from './app-update.service';

describe('a new release', () => {
  let versions: Subject<{ type: string }>, broken: Subject<unknown>, check: jasmine.Spy;

  function setUp(isEnabled = true) {
    versions = new Subject(); broken = new Subject();
    check = jasmine.createSpy('checkForUpdate').and.resolveTo(false);
    TestBed.configureTestingModule({ providers: [
      { provide: SwUpdate, useValue: { isEnabled, versionUpdates: versions, unrecoverable: broken, checkForUpdate: check } },
    ] });
  }

  it('says so once the new version is downloaded, and waits for the person', () => {
    setUp();
    const fixture = TestBed.createComponent(UpdateBannerComponent);
    const reload = spyOn(TestBed.inject(AppUpdateService), 'reload');
    versions.next({ type: 'VERSION_DETECTED' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"]')).toBeNull();

    versions.next({ type: 'VERSION_READY' });
    fixture.detectChanges();
    expect(reload).not.toHaveBeenCalled();
    (fixture.nativeElement.querySelector('[data-action="reload"]') as HTMLButtonElement).click();
    expect(reload).toHaveBeenCalled();
    (fixture.nativeElement.querySelector('[data-action="later"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"]')).toBeNull();
  });

  it('also says so when the kept copy is broken', () => {
    setUp();
    const service = TestBed.inject(AppUpdateService);
    broken.next({});
    expect(service.ready()).toBeTrue();
  });

  it('checks again when the app comes back to the front', () => {
    setUp();
    TestBed.inject(AppUpdateService);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(check).toHaveBeenCalledTimes(document.visibilityState === 'visible' ? 1 : 0);
  });

  it('does nothing without a service worker', () => {
    setUp(false);
    TestBed.inject(AppUpdateService);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(check).not.toHaveBeenCalled();
  });
});
