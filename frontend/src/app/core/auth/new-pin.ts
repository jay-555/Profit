import { HttpErrorResponse } from '@angular/common/http';

/** How many digits the PIN needs when the server answers that this person must choose one first, otherwise null. */
export function newPinDigits(error: unknown): number | null {
  const digits: unknown = error instanceof HttpErrorResponse ? error.error?.newPinDigits : null;
  return typeof digits === 'number' ? digits : null;
}
