import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { isStaffApiUrl } from '../http/public-api';
import { AuthService } from './auth.service';

function withToken(req: HttpRequest<unknown>, token: string | null): HttpRequest<unknown> {
  return token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
}

/**
 * Attaches the bearer token to requests targeting the .NET API. A 401 renews the token and
 * retries once, and only a refusal after that signs the user out.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isStaffApiUrl(req.url)) {
    return next(req);
  }

  const authService = inject(AuthService);
  const isUnauthorized = (error: unknown) =>
    error instanceof HttpErrorResponse && error.status === 401 && !req.url.endsWith('/staff-pin/logout');
  const signOut = (error: unknown) => {
    if (isUnauthorized(error)) void authService.logout('/login?reason=expired');
    return throwError(() => error);
  };

  return from(authService.getAccessToken()).pipe(
    switchMap((token) => next(withToken(req, token)).pipe(
      catchError((error: unknown) => {
        // With nobody signed in there is nothing to sign out, for example a queued send retrying on a locked till.
        if (!isUnauthorized(error) || !token) return throwError(() => error);
        return from(authService.renewAccessToken(token)).pipe(
          // Renewal could not reach the server, which says nothing about whether the session is still valid.
          catchError(() => throwError(() => error)),
          switchMap((renewed) => renewed
            ? next(withToken(req, renewed)).pipe(catchError(signOut))
            : signOut(error))
        );
      })
    ))
  );
};
