import { HttpErrorResponse } from '@angular/common/http';
import { CouponOffer } from '../../core/models/order.models';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { TableDiscount } from './bill-discount.component';

/** Turns a looked-up coupon into the bill discount the preview request sends. Percentage values stay in basis points. */
export function couponDiscount(offer: CouponOffer): TableDiscount {
  return { kind: offer.kind === 'fixed' ? 0 : 1, value: offer.value };
}

export function couponCodeOk(code: string): boolean {
  return /^[A-Za-z0-9]{2,32}$/.test(code.trim());
}

/** Words for a coupon the bill cannot take. */
export const COUPON_REFUSALS: Record<string, string> = {
  coupon_invalid: 'Enter a valid coupon code.',
  coupon_not_found: 'Coupon code was not found for this outlet.',
  coupon_inactive: 'This coupon is no longer active.',
  coupon_below_minimum: 'This bill is below the coupon minimum.',
  coupon_mismatch: 'This coupon cannot be applied to the bill.',
  coupons_unavailable: 'Coupons need a database update before they can be used.',
};

export function couponLookupMessage(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) return 'Could not check the coupon. Try again.';
  const body = error.error as { code?: unknown; detail?: unknown } | null;
  const code = typeof body?.code === 'string' ? body.code : extractApiErrorInfo(error).code;
  if (code && COUPON_REFUSALS[code]) return COUPON_REFUSALS[code];
  if (error.status === 404) return COUPON_REFUSALS['coupon_not_found'];
  if (error.status === 400) return COUPON_REFUSALS['coupon_invalid'];
  if (error.status === 409) return typeof body?.detail === 'string' && body.detail.trim() ? body.detail : COUPON_REFUSALS['coupon_inactive'];
  if (error.status === 403) return 'You do not have permission to apply a coupon.';
  if (error.status === 503) return COUPON_REFUSALS['coupons_unavailable'];
  const detail = typeof body?.detail === 'string' ? body.detail.trim() : '';
  return detail || 'Could not check the coupon. Try again.';
}

export function couponPreviewMessage(code: string | null | undefined, fallback: string): string {
  return (code && COUPON_REFUSALS[code]) || fallback;
}
