import { HttpClient, HttpContext } from '@angular/common/http';
import { SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';
import { OrderScope } from '../../core/models/order.models';
import { environment } from '../../../environments/environment';

/** Tells the activity log that a bill was printed again. The guest is waiting for the paper, so nothing waits for this or fails with it. */
export function recordReprint(http: HttpClient, scope: Pick<OrderScope, 'tenantId' | 'outletId'>, billId: string): void {
  http.post(environment.apiBaseUrl + '/tenants/current/billing/bills/' + encodeURIComponent(billId) + '/reprints', null, {
    headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId },
    context: new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT, true)
  }).subscribe({ error: () => undefined });
}
