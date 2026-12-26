import { Injectable, computed, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class LoadingService {
  private readonly _activeRequests = signal(0);

  readonly isLoading = computed(() => this._activeRequests() > 0);

  start(): void {
    this._activeRequests.update((count) => count + 1);
  }

  stop(): void {
    this._activeRequests.update((count) => Math.max(0, count - 1));
  }
}
