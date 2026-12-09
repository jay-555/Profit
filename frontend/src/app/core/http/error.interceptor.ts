import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, finalize, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { LoadingService } from './loading.service';

export interface ApiErrorInfo {
  status: number;
  message: string;
}

export function extractApiErrorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status >= 500) {
      return 'Something went wrong on our end. Please try again.';
    }
    const body = error.error;
    if (body && typeof body === 'object') {
      if (typeof body.detail === 'string' && body.detail.length > 0) {
        return body.detail;
      }
      const errors = body.errors;
      if (errors && typeof errors === 'object') {
        const messages = Object.values(errors as Record<string, unknown>)
          .flatMap(value => Array.isArray(value) ? value : [value])
          .filter((value): value is string => typeof value === 'string' && value.length > 0);
        if (messages.length > 0) {
          return messages.join(' ');
        }
      }
      if (typeof body.title === 'string' && body.title.length > 0) {
        return body.title;
      }
    }
    if (typeof body === 'string' && body.length > 0) {
      return body;
    }
    if (error.status === 0) {
      return 'We couldn’t complete sign-in just now. Please try again.';
    }
    return error.message || `Request failed (${error.status})`;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'An unexpected error occurred.';
}

/**
 * Tracks global loading state for API requests and handles 403 unauthorized responses.
 */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith(environment.apiBaseUrl)) {
    return next(req);
  }

  const loadingService = inject(LoadingService);
  const router = inject(Router);

  loadingService.start();

  return next(req).pipe(
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse && error.status === 403) {
        void router.navigateByUrl('/unauthorized');
      }
      return throwError(() => error);
    }),
    finalize(() => loadingService.stop())
  );
};
