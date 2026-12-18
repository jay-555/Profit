import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { LoadingService } from './core/http/loading.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @if (loadingService.isLoading() && showPageProgress()) {
      <div style="position: fixed; top: 0; left: 0; right: 0; height: 3px; background: #B84A1A; z-index: 1000;"></div>
    }
    <router-outlet />
  `
})
export class AppComponent {
  readonly loadingService = inject(LoadingService);
  private readonly router = inject(Router);

  showPageProgress(): boolean {
    // These workspaces have their own loading states. Background sync is not navigation.
    return !/^\/(pos|orders|waiter)\/session\//.test(this.router.url);
  }
}
