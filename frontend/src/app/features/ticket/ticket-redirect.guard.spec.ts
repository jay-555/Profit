import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, UrlTree, convertToParamMap } from '@angular/router';
import { tableFirstGuard, ticketFirstGuard } from './ticket-redirect.guard';

describe('Ticket-first redirect', () => {
  const route = (query: Record<string, string>, session: string | null = 's1') =>
    ({ paramMap: convertToParamMap(session ? { sessionId: session } : {}), queryParamMap: convertToParamMap(query) }) as ActivatedRouteSnapshot;
  const run = (r: ActivatedRouteSnapshot) => TestBed.runInInjectionContext(() => ticketFirstGuard(r, {} as never));
  const router = () => TestBed.inject(Router);

  it('sends an old order link to the table ticket and keeps the outlet', () => {
    const result = run(route({ outlet: 'o1' })) as UrlTree;
    expect(router().serializeUrl(result)).toBe('/ticket/session/s1?outlet=o1');
  });
  it('sends an old bill=1 link to the ticket bill dialog', () => {
    const result = run(route({ outlet: 'o1', bill: '1' })) as UrlTree;
    expect(router().serializeUrl(result)).toBe('/ticket/session/s1?outlet=o1&bill=1');
  });
  it('keeps a coupon code when redirecting a bill link', () => {
    const result = run(route({ outlet: 'o1', bill: '1', coupon: 'SAVE10' })) as UrlTree;
    expect(router().serializeUrl(result)).toBe('/ticket/session/s1?outlet=o1&bill=1&coupon=SAVE10');
  });
  it('opens the bill dialog from an old link to the retired older-table screen', () => {
    const result = run(route({ outlet: 'o1', legacy: '1' })) as UrlTree;
    expect(router().serializeUrl(result)).toBe('/ticket/session/s1?outlet=o1&bill=1');
  });
  it('sends an old free-table link to the Point of Sale with that table chosen', () => {
    const old = { paramMap: convertToParamMap({ tableId: 't1' }), queryParamMap: convertToParamMap({ outlet: 'o1' }) } as ActivatedRouteSnapshot;
    const result = TestBed.runInInjectionContext(() => tableFirstGuard(old, {} as never)) as UrlTree;
    expect(router().serializeUrl(result)).toBe('/pos?table=t1');
  });
  it('does not loop on a link with no table', () => {
    expect(run(route({}, null))).toBeTrue();
  });
});
