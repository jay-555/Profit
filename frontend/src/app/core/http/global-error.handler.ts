import { HttpErrorResponse } from '@angular/common/http';
import { ErrorHandler, Injectable, NgZone, inject } from '@angular/core';
import { ToastService } from '../../shared/ui/toast.service';

const CHUNK_LOAD_PATTERN =
  /ChunkLoadError|Loading chunk [\d]+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i;

const TOAST_COOLDOWN_MS = 5000;

@Injectable()
export class GlobalErrorHandler implements ErrorHandler {
  private readonly toast = inject(ToastService);
  private readonly zone = inject(NgZone);
  private lastShownAt = 0;

  handleError(rawError: unknown): void {
    const error = unwrapError(rawError);

    // HTTP errors are surfaced by the calling service/component via extractApiErrorMessage.
    if (error instanceof HttpErrorResponse) {
      return;
    }

    if (error instanceof DOMException && error.name === 'AbortError') {
      return;
    }

    console.error('Unhandled application error:', error);

    const now = Date.now();
    if (now - this.lastShownAt < TOAST_COOLDOWN_MS) {
      return;
    }
    this.lastShownAt = now;

    const message = isChunkLoadError(error)
      ? 'A new version of BhookDesk is available. Please refresh the page to continue.'
      : 'Something went wrong on this screen. Refresh the page and try again.';

    this.zone.run(() => {
      this.toast.error(message);
    });
  }
}

function unwrapError(error: unknown): unknown {
  if (error && typeof error === 'object' && 'rejection' in error) {
    return (error as { rejection?: unknown }).rejection ?? error;
  }
  return error;
}

function isChunkLoadError(error: unknown): boolean {
  if (error instanceof Error) {
    return CHUNK_LOAD_PATTERN.test(error.name) || CHUNK_LOAD_PATTERN.test(error.message);
  }
  return typeof error === 'string' && CHUNK_LOAD_PATTERN.test(error);
}
