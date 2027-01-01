import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, finalize, throwError, TimeoutError } from 'rxjs';
import { isStaffApiUrl } from './public-api';
import { LoadingService } from './loading.service';
import { SecondStepService } from '../auth/second-step.service';

export interface ApiErrorInfo {
  status: number;
  message: string;
  code: string | null;
  fieldErrors: Record<string, string[]>;
  traceId: string | null;
}

/**
 * Set to true in HttpContext for requests where a 403 error should be shown inline
 * rather than redirecting away from the current workspace.
 */
export const SKIP_UNAUTHORIZED_REDIRECT = new HttpContextToken<boolean>(() => false);

function extractFieldErrors(errorsObj: unknown): { flat: string[]; map: Record<string, string[]> } {
  if (!errorsObj || typeof errorsObj !== 'object') {
    return { flat: [], map: {} };
  }

  const map: Record<string, string[]> = {};
  const flat: string[] = [];

  for (const [field, rawMessages] of Object.entries(errorsObj as Record<string, unknown>)) {
    const values = Array.isArray(rawMessages) ? rawMessages : [rawMessages];
    const msgs = values.filter((m): m is string => typeof m === 'string' && m.trim().length > 0);
    if (msgs.length > 0) {
      map[field] = msgs;
      const label = field.replace(/^\$\.?/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.]/g, ' ').trim();
      for (const message of msgs) {
        const text = message.trim();
        flat.push(label && !text.toLowerCase().includes(label.toLowerCase())
          ? label.charAt(0).toUpperCase() + label.slice(1) + ' — ' + text : text);
      }
    }
  }

  return { flat, map };
}

const ERROR_CODE_MESSAGES: Record<string, string> = {
  schema_unavailable: 'This feature needs a database update before it can be used. Contact your administrator.',
  menu_order_prices_unavailable: 'Takeaway and delivery pricing needs a database update before it can be used. Contact your administrator.',
  pin_secret_mismatch: 'Staff PIN sign-in is temporarily unavailable on the server. Ask your administrator to check PIN settings.',
  concurrent_conflict: 'Another change happened at the same time. Refresh and try again.',
  duplicate_record: 'A record with these details already exists.',
  immutable_record: 'This completed record cannot be modified or deleted.',
  outlet_access_denied: 'You do not have access to this outlet.',
  outlet_scope_denied: 'Choose an assigned restaurant and outlet to continue.',
  tenant_access_denied: 'You do not have active access to this restaurant.',
  platform_admin_required: 'Platform administrator access is required for this action.',
  rate_limited: 'Too many requests. Please wait a moment and try again.',
  validation_failed: 'One or more fields are invalid. Check your input and try again.',
  database_unavailable: 'Unable to reach the database right now. Please try again shortly.'
};

function defaultStatusMessage(status: number): string {
  switch (status) {
    case 0:
      return 'Unable to reach the server. Check your internet connection or verify that the API is running.';
    case 400:
      return 'Invalid request. Please check your entries and try again.';
    case 401:
      return 'Your session has expired. Please sign in again.';
    case 403:
      return 'You do not have permission to perform this action.';
    case 404:
      return 'The requested record was not found or may have been removed.';
    case 409:
      return 'This record was updated elsewhere. Refresh and try again.';
    case 422:
      return 'Submitted data could not be processed. Review highlighted fields and retry.';
    case 429:
      return 'Too many requests. Wait a minute before trying again.';
    case 413:
      return 'This upload is too large. Choose a smaller file.';
    case 408:
    case 504:
      return 'The request timed out. Refresh to check whether your change was saved before retrying.';
    case 503:
      return 'This service is temporarily unavailable. Please try again shortly.';
    default:
      return status >= 500
        ? 'The server could not complete this request. Refresh before retrying. If it continues, contact support.'
        : `Request could not be completed (HTTP ${status}). Please try again.`;
  }
}

/** Turns the API's "X are not enabled." feature-switch replies into a sentence that says what to do. */
export function switchedOffMessage(detail: string): string {
  const match = /^(Orders|Kitchen operations) (?:are|is) not enabled\.?$/i.exec(detail);
  if (!match) return detail;
  const what = match[1].toLowerCase() === 'orders' ? 'Ordering' : 'The kitchen screen';
  return what + ' is switched off on the server. An admin needs to turn it on in the API settings and restart the API.';
}

export function extractApiErrorInfo(error: unknown): ApiErrorInfo {
  if (error instanceof HttpErrorResponse) {
    const body = error.error;
    const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const code = obj && typeof obj['errorCode'] === 'string' ? obj['errorCode'] : null;
    const traceId = obj && typeof obj['traceId'] === 'string' ? obj['traceId'] : null;

    if (error.status >= 500 && error.status !== 503) {
      return {
        status: error.status,
        message: defaultStatusMessage(error.status) + (traceId ? ' Support reference ' + traceId : ''),
        code,
        fieldErrors: {},
        traceId
      };
    }

    const { flat: validationList, map: fieldErrors } = extractFieldErrors(obj?.['errors']);
    if (validationList.length > 0) {
      return {
        status: error.status,
        message: validationList.join(' '),
        code,
        fieldErrors,
        traceId
      };
    }

    if (obj) {
      const detail = typeof obj['detail'] === 'string' ? obj['detail'].trim() : '';
      if (detail.length > 0) {
        return { status: error.status, message: error.status === 503 ? switchedOffMessage(detail) : detail, code, fieldErrors, traceId };
      }

      const message = obj['message'] ?? obj['error'];
      if (error.status < 500 && typeof message === 'string' && message.trim() && !message.includes('<')) {
        return {status: error.status, message: message.trim(), code, fieldErrors, traceId};
      }
      const title = typeof obj['title'] === 'string' ? obj['title'].trim() : '';
      if (title.length > 0 && title !== 'One or more validation errors occurred.') {
        return { status: error.status, message: title, code, fieldErrors, traceId };
      }
    }

    if (error.status < 500 && typeof body === 'string') {
      const trimmed = body.trim();
      if (trimmed.length > 0 && !trimmed.startsWith('<')) {
        return { status: error.status, message: trimmed, code, fieldErrors, traceId };
      }
    }

    if (code && ERROR_CODE_MESSAGES[code]) {
      return {
        status: error.status,
        message: ERROR_CODE_MESSAGES[code],
        code,
        fieldErrors,
        traceId
      };
    }

    return {
      status: error.status,
      message: defaultStatusMessage(error.status),
      code,
      fieldErrors,
      traceId
    };
  }

  if (error instanceof TimeoutError || (error instanceof Error && error.name === 'TimeoutError')) {
    return { status: 504, message: defaultStatusMessage(504), code: 'request_timeout', fieldErrors: {}, traceId: null };
  }
  if (error instanceof Error && /failed to fetch|networkerror|load failed/i.test(error.message)) {
    return {status: 0, message: defaultStatusMessage(0), code: null, fieldErrors: {}, traceId: null};
  }
  if (error instanceof Error) {
    return {
      status: -1,
      message: 'Something went wrong while processing this request. Refresh the page and try again.',
      code: null,
      fieldErrors: {},
      traceId: null
    };
  }

  return {
    status: -1,
    message: 'An unexpected error occurred. Please try again.',
    code: null,
    fieldErrors: {},
    traceId: null
  };
}

export function extractApiErrorMessage(error: unknown): string {
  return extractApiErrorInfo(error).message;
}

/**
 * The server's own reason for an HTTP failure, with a trailing space, or '' for
 * non-HTTP errors (validation, storage). Use it to prefix a screen's fallback text.
 */
export function apiFailureReason(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) return '';
  const message = extractApiErrorInfo(error).message.trim();
  return message ? (/[.!?]$/.test(message) ? message : message + '.') + ' ' : '';
}

/**
 * Tracks global loading state for API requests and handles 403 unauthorized responses.
 */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isStaffApiUrl(req.url)) {
    return next(req);
  }

  const loadingService = inject(LoadingService);
  const router = inject(Router);
  const secondStep = inject(SecondStepService);

  loadingService.start();

  return next(req).pipe(
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse && error.status === 403) {
        if (error.error?.errorCode === 'second_step_required') {
          secondStep.asking.set(true);
          return throwError(() => error);
        }
        if (!req.context.get(SKIP_UNAUTHORIZED_REDIRECT) && req.method === 'GET') {
          void router.navigateByUrl('/unauthorized');
        }
      }
      return throwError(() => error);
    }),
    finalize(() => loadingService.stop())
  );
};
