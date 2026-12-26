import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { OrderScope } from '../../core/models/order.models';
import { CancelItemBody, DiningTicket, SendRoundBody, SendRoundResponse } from './ticket.models';

@Injectable({ providedIn: 'root' })
export class TicketService {
  private readonly http = inject(HttpClient);
  private url(session: string) {
    return environment.apiBaseUrl + '/tenants/current/dining/sessions/' + encodeURIComponent(session);
  }
  private options(scope: OrderScope) {
    return { headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId } };
  }
  ticket(scope: OrderScope, session: string) {
    return this.http.get<DiningTicket>(this.url(session) + '/ticket', this.options(scope));
  }
  sendRound(scope: OrderScope, session: string, body: SendRoundBody) {
    return this.http.post<SendRoundResponse>(this.url(session) + '/rounds', body, { ...this.options(scope), observe: 'response' });
  }
  /** First KOT on a table that may still be free: opens it and sends in one call. */
  sendRoundToTable(scope: OrderScope, table: string, body: SendRoundBody) {
    return this.http.post<SendRoundResponse>(environment.apiBaseUrl + '/tenants/current/dining/tables/' + encodeURIComponent(table) + '/rounds',
      body, { ...this.options(scope), observe: 'response' });
  }
  setGuests(scope: OrderScope, session: string, guests: number) {
    return this.http.put<DiningTicket>(this.url(session) + '/guests', { guests }, this.options(scope));
  }
  setWaiter(scope: OrderScope, session: string, memberId: string | null) {
    return this.http.put<DiningTicket>(this.url(session) + '/waiter', { memberId }, this.options(scope));
  }
  listWaiters(scope: OrderScope) {
    return this.http.get<{ memberId: string; name: string; role: string }[]>(
      environment.apiBaseUrl + '/tenants/current/dining/waiters', this.options(scope));
  }
  sendDraft(scope: OrderScope, session: string, orderId: string, print: boolean) {
    return this.http.post<SendRoundResponse>(this.url(session) + '/rounds/' + encodeURIComponent(orderId) + '/send', { print }, { ...this.options(scope), observe: 'response' });
  }
  cancelItem(scope: OrderScope, itemId: string, body: CancelItemBody) {
    return this.http.post<SendRoundResponse>(environment.apiBaseUrl + '/tenants/current/dining/order-items/' + encodeURIComponent(itemId) + '/cancel',
      body, { ...this.options(scope), observe: 'response' });
  }
  reprint(scope: OrderScope, kitchenTicketId: string, operationId: string) {
    return this.http.post<SendRoundResponse>(environment.apiBaseUrl + '/tenants/current/dining/kot-tickets/' + encodeURIComponent(kitchenTicketId) + '/reprint',
      { operationId }, { ...this.options(scope), observe: 'response' });
  }
}
