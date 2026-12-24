import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

/**
 * The table ticket is the one place to take orders and to bill. Old order-screen links, including
 * `bill=1`, land on the ticket. `legacy=1` is kept only for tables opened before one-bill checkout,
 * which the ticket bill dialog cannot bill.
 */
export const ticketFirstGuard: CanActivateFn = route => {
  if (route.queryParamMap.get('legacy') === '1') return true;
  const session = route.paramMap.get('sessionId');
  if (!session) return true;
  const queryParams: Record<string, string> = {};
  const outlet = route.queryParamMap.get('outlet');
  if (outlet) queryParams['outlet'] = outlet;
  if (route.queryParamMap.get('bill') === '1') queryParams['bill'] = '1';
  const coupon = route.queryParamMap.get('coupon');
  if (coupon) queryParams['coupon'] = coupon;
  return inject(Router).createUrlTree(['/ticket/session', session], Object.keys(queryParams).length ? { queryParams } : {});
};
