import { savedDiscountRequest } from './checkout.component';

describe('Saved POS coupon', () => {
  const scope = { tenantId: 't', outletId: 'o' };
  afterEach(() => sessionStorage.clear());

  it('sends the coupon code with its discount so the server can tell an owner offer from a manual discount', () => {
    sessionStorage.setItem('hos_coupon_v1:t:o:ord', JSON.stringify({ code: 'DIWALI10', kind: 'percentage', value: 1000, minSubtotalMinor: 0 }));
    expect(savedDiscountRequest(scope, 'ord')).toEqual({ billDiscount: { kind: 1, value: 1000 }, couponCode: 'DIWALI10' });
  });

  it('sends no discount and no code when nothing was saved', () => {
    expect(savedDiscountRequest(scope, 'ord')).toEqual({ billDiscount: null });
  });

  it('drops a code that is not a coupon code', () => {
    sessionStorage.setItem('hos_coupon_v1:t:o:ord', JSON.stringify({ code: '<b>', kind: 'fixed', value: 5000 }));
    expect(savedDiscountRequest(scope, 'ord')).toEqual({ billDiscount: { kind: 0, value: 5000 } });
  });
});
