import { HttpErrorResponse } from '@angular/common/http';

/** Why the kitchen send was refused, in words for staff. */
export const REFUSALS: Record<string, string> = {
  price_changed: 'A price changed while you were ordering. Check the new total, then send again.',
  price_required: 'A dish needs a price. Tap its price in the list to enter it, then send again.',
  item_unavailable: 'A dish is no longer available. Remove it and send again.',
  not_on_sale: 'A dish is not on sale right now. Remove it and send again.',
  no_station: 'A dish has no kitchen station set up, so it cannot be sent.',
  session_closed: 'This table is closed. Items cannot be added.',
  bill_issued: 'The bill is already printed, so dishes cannot be added. After it is paid, start a new order on this table.',
  invalid_round: 'These items could not be sent. Check the list and try again.',
  table_unavailable: 'This table is not free. If it is being cleaned, mark it ready from the floor first.',
  table_not_found: 'This table was not found. Go back to the floor and pick it again.',
  round_conflict: 'This send clashed with an earlier one. The ticket was refreshed; check it and send again.',
};

export function refusalCode(e: unknown): string {
  const code = e instanceof HttpErrorResponse ? (e.error as { code?: unknown } | null)?.code : null;
  return typeof code === 'string' && code in REFUSALS ? code : '';
}
export function describe(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    if (e.status === 403) return 'You do not have permission to do that.';
    if (e.status === 401) return 'Please sign in again.';
    const detail = (e.error as { detail?: unknown } | null)?.detail;
    if (typeof detail === 'string' && detail) return detail;
    if (e.status === 0) return 'Cannot reach the server.';
  }
  return 'Something went wrong. Try again.';
}

/**
 * True when the request never got a real answer: no connection, a timeout, or the server or a gateway being down.
 * The send may or may not have landed, so it is safe to keep and repeat under the same round id.
 */
export function isConnectionFailure(e: unknown): boolean {
  return e instanceof HttpErrorResponse && (e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504);
}
