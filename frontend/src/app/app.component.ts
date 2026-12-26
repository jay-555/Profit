import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { LoadingService } from './core/http/loading.service';
import { PasskeyService } from './core/auth/passkey.service';
import { PasskeyOfferComponent } from './features/auth/passkey-offer.component';
import { SecondStepService } from './core/auth/second-step.service';
import { SecondStepComponent } from './features/auth/second-step.component';
import { TillLockService } from './core/auth/till-lock.service';
import { InstallService } from './core/pwa/install.service';
import { UpdateBannerComponent } from './shared/ui/update-banner.component';
import { ConfirmDialogComponent } from './shared/ui/confirm-dialog.component';
import { ToastHostComponent } from './shared/ui/toast-host.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, ToastHostComponent, ConfirmDialogComponent, SecondStepComponent, PasskeyOfferComponent, UpdateBannerComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @if (loadingService.isLoading() && showPageProgress()) {
      <div style="position: fixed; top: 0; left: 0; right: 0; height: 3px; background: var(--accent-primary); z-index: 1000;"></div>
    }
    <router-outlet />
    <app-toast-host />
    <app-confirm-dialog />
    @if (passkeys.offering()) { <app-passkey-offer /> }
    <app-update-banner />
    @if (secondStep.asking()) { <app-second-step (closed)="secondStep.asking.set(false)" /> }
  `
})
export class AppComponent {
  readonly loadingService = inject(LoadingService);
  readonly secondStep = inject(SecondStepService);
  readonly passkeys = inject(PasskeyService);
  private readonly router = inject(Router);
  /** Started with the app, so a till locks on whichever screen it is left. */
  private readonly tillLock = inject(TillLockService);

  /** Started with the app, so the browser's offer to install is not missed. */
  private readonly install = inject(InstallService);

  showPageProgress(): boolean {
    // These workspaces have their own loading states. Background sync is not navigation.
    return !/^\/(pos|orders|waiter)\/session\//.test(this.router.url);
  }
}
