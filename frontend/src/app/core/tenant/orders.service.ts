import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { ActiveBillPage, CouponOffer, OpenBillMatch, OrderQuote, TakeawayOpenReceipt, VisitContext } from '../models/order.models';
import { OrderAuditPage, SessionOrderSummary, CustomizeOrderItem, AddOrderItem, OrderDetails, OrderHeader, OrderPage, OrderScope, UpdateOrderItem, FirstOrderItem, FirstOrderItemReceipt, OrderRoundReceipt, SendOrderRound } from '../models/order.models';
import { DiningCustomer } from './live-tables.service';

@Injectable({providedIn:'root'})
export class OrdersService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiBaseUrl + '/tenants/current/orders';
  private options(scope: OrderScope) {
    return {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}};
  }
  private order(id:string) { return this.url+'/'+encodeURIComponent(id); }
  list(scope:OrderScope,sessionId?:string,offset=0,limit=50) {
    const url=sessionId?this.url+'/session/'+encodeURIComponent(sessionId):this.url;
    return this.http.get<OrderPage>(url,{...this.options(scope),params:{offset,limit}});
  }
  activeBills(scope: OrderScope, query: string, paymentDue: boolean, cursor: string | null) {
    return this.http.get<ActiveBillPage>(this.url+'/active-bills',{
      ...this.options(scope),
      params: {query,paymentDue,...(cursor ? {cursor} : {})}
    });
  }
  quote(scope: OrderScope, sessionId: string) {
    return this.http.post<OrderQuote>(environment.apiBaseUrl+'/tenants/current/billing/quote',{sessionId,lines:[]},this.options(scope));
  }
  openBillByPhone(scope: OrderScope, phone: string) {
    return this.http.get<{match: OpenBillMatch | null}>(this.url+'/active-bills/open-by-phone',{
      ...this.options(scope), params: {phone}
    });
  }
  visit(scope: OrderScope, sessionId: string) {
    return this.http.get<VisitContext>(this.url+'/session/'+encodeURIComponent(sessionId)+'/visit', this.options(scope));
  }
  openTakeaway(scope: OrderScope, operationId: string, customer: DiningCustomer | null) {
    return this.http.post<TakeawayOpenReceipt>(this.url+'/takeaway', {operationId, customer}, this.options(scope));
  }
  mergeTakeaway(scope: OrderScope, sourceSessionId: string, targetSessionId: string) {
    return this.http.post<{sourceSessionId: string; targetSessionId: string}>(this.url+'/takeaway/merge', {sourceSessionId, targetSessionId}, this.options(scope));
  }
  coupon(scope: OrderScope, code: string) {
    return this.http.get<CouponOffer>(this.url+'/coupons/'+encodeURIComponent(code), this.options(scope));
  }
  sessionSummaries(scope:OrderScope,sessionIds:string[]) {
    return this.http.post<SessionOrderSummary[]>(this.url+'/session-summaries',{sessionIds},this.options(scope));
  }
  events(scope:OrderScope,id:string,offset=0,limit=50) {
    return this.http.get<OrderAuditPage>(this.order(id)+'/events',{...this.options(scope),params:{offset,limit}});
  }
  kitchenTickets(scope:OrderScope,id:string) {
    return this.http.get<unknown>(environment.apiBaseUrl+'/tenants/current/kot/orders/'+encodeURIComponent(id)+'/tickets',this.options(scope));
  }
  serveTicket(scope:OrderScope,ticketId:string,version:number) {
    return this.http.post(environment.apiBaseUrl+'/tenants/current/kot/tickets/'+encodeURIComponent(ticketId)+'/serve',{version},this.options(scope));
  }
  details(scope:OrderScope,id:string) { return this.http.get<OrderDetails>(this.order(id),this.options(scope)); }
  create(scope:OrderScope,orderId:string,sessionId:string,requireNoDraft=false) {
    return this.http.post<OrderHeader>(this.url,{orderId,sessionId,...(requireNoDraft?{requireNoDraft:true}:{})},this.options(scope));
  }
  add(scope:OrderScope,id:string,body:AddOrderItem) {
    return this.http.post<OrderDetails>(this.order(id)+'/items',body,this.options(scope));
  }
  addFirstItem(scope: OrderScope, sessionId: string, body: FirstOrderItem) {
    return this.http.post<FirstOrderItemReceipt>(this.url+'/session/'+encodeURIComponent(sessionId)+'/first-item', body, this.options(scope));
  }
  update(scope:OrderScope,id:string,itemId:string,body:UpdateOrderItem) {
    return this.http.put<OrderDetails>(this.order(id)+'/items/'+encodeURIComponent(itemId),body,this.options(scope));
  }
  customize(scope:OrderScope,id:string,itemId:string,body:CustomizeOrderItem) {
    return this.http.put<OrderDetails>(this.order(id)+'/items/'+encodeURIComponent(itemId)+'/customization',body,this.options(scope));
  }
  remove(scope:OrderScope,id:string,itemId:string,version:number) {
    return this.http.delete<OrderDetails>(this.order(id)+'/items/'+encodeURIComponent(itemId),{...this.options(scope),params:{version}});
  }
  confirm(scope:OrderScope,id:string,version:number,expectedSubtotal?:number,customerAcknowledged?:boolean) {
    return this.http.post<OrderDetails>(this.order(id)+'/confirm',{version,...(expectedSubtotal===undefined?{}:{expectedSubtotal}),...(customerAcknowledged===undefined?{}:{customerAcknowledged})},this.options(scope));
  }
  sendRound(scope: OrderScope, id: string, body: SendOrderRound) {
    return this.http.post<OrderRoundReceipt>(this.order(id)+'/send-to-kitchen', body, this.options(scope));
  }
  cancel(scope:OrderScope,id:string,version:number,reason:string) {
    return this.http.post<OrderHeader>(this.order(id)+'/cancel',{version,reason},this.options(scope));
  }
}
