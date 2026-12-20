import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { OrderScope } from '../../core/models/order.models';
import { DiningTicket, SendRoundBody, SendRoundResponse } from './ticket.models';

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
}
