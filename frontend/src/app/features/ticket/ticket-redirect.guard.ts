import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

/**
 * The table ticket is the one place to take orders. The old order screens still do the billing, so they open only
 * when the link says `bill=1` (the Bill button adds it). Any other link to them lands on the ticket.
 */
export const ticketFirstGuard: CanActivateFn = route => {
  if (route.queryParamMap.get('bill') === '1') return true;
  const session = route.paramMap.get('sessionId');
  if (!session) return true;
  const outlet = route.queryParamMap.get('outlet');
  return inject(Router).createUrlTree(['/ticket/session', session], outlet ? { queryParams: { outlet } } : {});
};
