import { HttpErrorResponse } from '@angular/common/http';
import { couponDiscount, couponLookupMessage, couponCodeOk } from './bill-coupon';

describe('Bill coupon helpers', () => {
  it('turns a percentage coupon into a basis-point discount', () => {
    expect(couponDiscount({ code: 'SAVE10', kind: 'percentage', value: 1000, minSubtotalMinor: 0 }))
      .toEqual({ kind: 1, value: 1000 });
  });

  it('accepts a 2 to 32 character letter or digit code', () => {
    expect(couponCodeOk('SAVE10')).toBeTrue();
    expect(couponCodeOk('A')).toBeFalse();
    expect(couponCodeOk('SAVE-10')).toBeFalse();
  });

  it('names inactive and missing coupons separately', () => {
    expect(couponLookupMessage(new HttpErrorResponse({ status: 404, error: { detail: 'Coupon code was not found for this outlet.' } })))
      .toContain('not found');
    expect(couponLookupMessage(new HttpErrorResponse({ status: 409, error: { detail: 'This coupon is no longer active.', code: 'coupon_inactive' } })))
      .toBe('This coupon is no longer active.');
  });
});
