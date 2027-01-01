import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

/** A free table opens the Point of Sale itself with that table chosen, so both are one screen. This keeps older table links working. */
export const tableFirstGuard: CanActivateFn = route =>
  inject(Router).createUrlTree(['/pos'], { queryParams: { table: route.paramMap.get('tableId') } });

/**
 * The table ticket is the one place to take orders and to bill. Old order-screen links, including
 * `bill=1`, land on the ticket, whose bill dialog also bills tables opened before one-bill checkout.
 * `legacy=1` was the link to the retired screen for those tables, so it opens the bill dialog.
 */
export const ticketFirstGuard: CanActivateFn = route => {
  const session = route.paramMap.get('sessionId');
  if (!session) return true;
  const queryParams: Record<string, string> = {};
  const outlet = route.queryParamMap.get('outlet');
  if (outlet) queryParams['outlet'] = outlet;
  if (['bill', 'legacy'].some(key => route.queryParamMap.get(key) === '1')) queryParams['bill'] = '1';
  const coupon = route.queryParamMap.get('coupon');
  if (coupon) queryParams['coupon'] = coupon;
  return inject(Router).createUrlTree(['/ticket/session', session], Object.keys(queryParams).length ? { queryParams } : {});
};
