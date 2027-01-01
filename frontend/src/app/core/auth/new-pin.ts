import { HttpErrorResponse } from '@angular/common/http';

/** How many digits the PIN needs when the server answers that this person must choose one first, otherwise null. */
export function newPinDigits(error: unknown): number | null {
  const digits: unknown = error instanceof HttpErrorResponse ? error.error?.newPinDigits : null;
  return typeof digits === 'number' ? digits : null;
}

/** Which PIN the server still wants with a setup code: the temporary one, or the one they always use. */
export function pinNeeded(error: unknown): 'temporary' | 'usual' | null {
  const needed: unknown = error instanceof HttpErrorResponse ? error.error?.pinNeeded : null;
  return needed === 'temporary' || needed === 'usual' ? needed : null;
}
