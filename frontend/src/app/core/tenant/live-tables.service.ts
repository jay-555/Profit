import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { firstValueFrom } from 'rxjs';
import { CustomerBusiness } from './customer-business';
export type LiveTableStatus = 'available' | 'occupied' | 'cleaning';
export type LiveTableAction = 'open' | 'close' | 'ready';
export type GroupAction = 'merge' | 'transfer' | 'release';
export interface DiningCustomer { phone: string; name: string | null; }
export interface DiningCustomerScope { tenantId: string; outletId: string; }
/** A known customer from the phone lookup. visits counts the table and takeaway visits they were linked to. */
export interface DiningCustomerTag { name: string; kind: 'general' | 'vip' | 'allergy'; }
/** Tags and the allergy note the ticket shows. Empty on servers without the CRM tags update. */
export interface DiningCustomerFlags { tags?: DiningCustomerTag[]; allergyNote?: string | null; marketingConsent?: boolean | null; business?: CustomerBusiness | null; }
export interface DiningCustomerMatch extends DiningCustomerFlags { name: string | null; visits?: number; lastVisitAt?: string | null; }
/** Per outlet: hide the Customer button, show it, or require a customer before the bill. */
export type CustomerCaptureMode = 'off' | 'optional' | 'required_before_bill';

export interface ScopedOpeningReceipt { operationId:string; tableId:string; sessionId:string; version:number; }

export interface LiveTable {
 tableId: string; areaId: string; areaName: string; label: string; seats: number;
 status: LiveTableStatus; version: number; sessionId: string | null; guestCount: number | null; orderSeatingEnabled?: boolean;
 waiterMemberId?: string | null; waiterName?: string | null;
}
export interface FloorWaiter { memberId: string; name: string; role: string; }
/** An open takeaway order: a dining session with no table, called out by its token number. */
export interface TakeawaySession { sessionId:string; tokenNumber:number; serviceDate:string; openedAt:string; customerName:string|null; }
export function validTakeaway(value:unknown):value is TakeawaySession{
 const t=value as TakeawaySession;
 return !!t&&typeof t.sessionId==='string'&&/^[0-9a-f-]{36}$/i.test(t.sessionId)&&Number.isInteger(t.tokenNumber)&&t.tokenNumber>=1&&t.tokenNumber<=9999&&
  typeof t.serviceDate==='string'&&typeof t.openedAt==='string'&&(t.customerName===null||typeof t.customerName==='string');
}
/** An open delivery order: a dining session with no table, a daily number, customer and address. */
export interface DeliverySession { sessionId:string; tokenNumber:number; serviceDate:string; openedAt:string; customerName:string|null; customerPhone:string|null; address:string|null; }
export function validDelivery(value:unknown):value is DeliverySession{
 const t=value as DeliverySession;
 return !!t&&typeof t.sessionId==='string'&&/^[0-9a-f-]{36}$/i.test(t.sessionId)&&Number.isInteger(t.tokenNumber)&&t.tokenNumber>=1&&t.tokenNumber<=9999&&
  typeof t.serviceDate==='string'&&typeof t.openedAt==='string'&&(t.customerName===null||typeof t.customerName==='string')&&
  (t.customerPhone===null||typeof t.customerPhone==='string')&&(t.address===null||typeof t.address==='string');
}
export function normalizeDeliveryAddress(address:string):string|null{
 const value=address.replace(/\s+/g,' ').trim();
 return value.length>=5&&value.length<=300&&!/[\x00-\x1f\x7f]/.test(value)?value:null;
}
@Injectable({providedIn:'root'})
export class LiveTablesService {
 private readonly http = inject(HttpClient);
 private pendingOrderSeating?: { scope: string; tableId: string; version: number; operationId: string; guestCount: number; customer: DiningCustomer | null };

 async seatForOrder(scope: DiningCustomerScope, actorId: string, table: LiveTable, guestCount: number, customer: DiningCustomer | null): Promise<string> {
   const key = JSON.stringify([scope.tenantId, scope.outletId, actorId]);
   const pending = this.pendingOrderSeating;
   const request = pending?.scope === key && pending.tableId === table.tableId && pending.version === table.version
     ? pending
     : { scope: key, tableId: table.tableId, version: table.version, operationId: crypto.randomUUID(), guestCount, customer };
   this.pendingOrderSeating = request;
   if (request.guestCount !== guestCount || request.customer?.phone !== customer?.phone || request.customer?.name !== customer?.name) {
     throw new Error('Retry with the original guest details or refresh the table before seating again.');
   }
   const receipt = await firstValueFrom(this.http.post<ScopedOpeningReceipt>(
     environment.apiBaseUrl + '/tenants/current/live-tables/' + encodeURIComponent(table.tableId) + '/open-order',
     { operationId: request.operationId, version: request.version, guestCount, customer },
     { headers: {'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId} }
   ));
   if (receipt?.operationId !== request.operationId || receipt.tableId !== table.tableId ||
       receipt.version !== table.version + 1 || !receipt.sessionId) {
     throw new Error('The seating receipt could not be verified. Refresh the table before retrying.');
   }
   if (this.pendingOrderSeating === request) this.pendingOrderSeating = undefined;
   return receipt.sessionId;
 }
 get(tenantId: string, outletId: string) {
   return this.http.get<LiveTable[]>(environment.apiBaseUrl + '/tenants/current/live-tables',
     {headers:{'X-Tenant-Id':tenantId,'X-Outlet-Id':outletId}});
 }
 getOne(tenantId:string,outletId:string,tableId:string) {
   return this.http.get<LiveTable>(environment.apiBaseUrl + '/tenants/current/live-tables/' + encodeURIComponent(tableId),
     {headers:{'X-Tenant-Id':tenantId,'X-Outlet-Id':outletId}});
 }
 openScoped(scope:DiningCustomerScope,tableId:string,version:number,guestCount:number,customer:DiningCustomer,operationId:string) {
   return this.http.post<ScopedOpeningReceipt>(environment.apiBaseUrl + '/tenants/current/live-tables/' + encodeURIComponent(tableId) + '/open-scoped',
     {operationId,version,guestCount,customer},{headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 change(tenantId:string,outletId:string,tableId:string,action:LiveTableAction,version:number,guestCount?:number,customer?:DiningCustomer|null,waiterMemberId?:string|null) {
   return this.http.post<void>(environment.apiBaseUrl + '/tenants/current/live-tables/' + encodeURIComponent(tableId) + '/' + action,
     {version,...(action==='open'?{guestCount,...(customer ? {customer} : {}),...(waiterMemberId ? {waiterMemberId} : {})}: {})},{headers:{'X-Tenant-Id':tenantId,'X-Outlet-Id':outletId}});
 }
 listWaiters(tenantId:string,outletId:string) {
   return this.http.get<FloorWaiter[]>(environment.apiBaseUrl + '/tenants/current/dining/waiters',
     {headers:{'X-Tenant-Id':tenantId,'X-Outlet-Id':outletId}});
 }
 findCustomer(scope: DiningCustomerScope, phone: string) {
   return this.http.post<{customer: DiningCustomerMatch | null}>(environment.apiBaseUrl + '/tenants/current/live-tables/customers/lookup',
     {phone}, {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 findScopedCustomer(scope: DiningCustomerScope, phone: string) {
   return this.http.post<{customer: {name: string | null} | null}>(environment.apiBaseUrl + '/tenants/current/live-tables/customers/lookup-scoped',
     {phone}, {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 readScopedSessionCustomer(scope:DiningCustomerScope,sessionId:string) {
   return this.http.get<{sessionId:string;customer:DiningCustomer|null}>(environment.apiBaseUrl+'/tenants/current/live-tables/sessions/'+encodeURIComponent(sessionId)+'/customer-scoped',
      {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 readSessionCustomer(scope:DiningCustomerScope,sessionId:string) {
   return this.http.get<{customer:DiningCustomer|null}&DiningCustomerFlags>(environment.apiBaseUrl+'/tenants/current/live-tables/sessions/'+encodeURIComponent(sessionId)+'/customer',
      {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 attachCustomer(scope: DiningCustomerScope, sessionId: string, customer: DiningCustomer) {
   return this.http.put<void>(environment.apiBaseUrl + '/tenants/current/live-tables/sessions/' + encodeURIComponent(sessionId) + '/customer',
     customer, {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 /** Records whether the linked customer agrees to offers. */
 setCustomerBusiness(scope: DiningCustomerScope, sessionId: string, business: CustomerBusiness) {
   return this.http.put<void>(environment.apiBaseUrl + '/tenants/current/live-tables/sessions/' + encodeURIComponent(sessionId) + '/customer/business',
     business, {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 setCustomerConsent(scope: DiningCustomerScope, sessionId: string, consent: boolean) {
   return this.http.put<void>(environment.apiBaseUrl + '/tenants/current/live-tables/sessions/' + encodeURIComponent(sessionId) + '/customer/consent',
     {consent}, {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 detachCustomer(scope: DiningCustomerScope, sessionId: string) {
   return this.http.delete<void>(environment.apiBaseUrl + '/tenants/current/live-tables/sessions/' + encodeURIComponent(sessionId) + '/customer',
     {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 customerCapture(scope: DiningCustomerScope) {
   return this.http.get<{mode: CustomerCaptureMode}>(environment.apiBaseUrl + '/tenants/current/live-tables/customer-capture',
     {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 saveCustomerCapture(scope: DiningCustomerScope, mode: CustomerCaptureMode) {
   return this.http.put<{mode: CustomerCaptureMode}>(environment.apiBaseUrl + '/tenants/current/live-tables/customer-capture',
     {mode}, {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 readTakeaways(scope:DiningCustomerScope) {
   return this.http.get<TakeawaySession[]>(environment.apiBaseUrl+'/tenants/current/live-tables/takeaways',{headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 openTakeaway(scope:DiningCustomerScope,operationId:string,customer:DiningCustomer|null) {
   return this.http.post<TakeawaySession>(environment.apiBaseUrl+'/tenants/current/live-tables/takeaways',{operationId,...(customer?{customer}:{})},{headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 closeTakeaway(scope:DiningCustomerScope,sessionId:string) {
   return this.http.post<void>(environment.apiBaseUrl+'/tenants/current/live-tables/takeaways/'+encodeURIComponent(sessionId)+'/close',{},{headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 readDeliveries(scope:DiningCustomerScope) {
   return this.http.get<DeliverySession[]>(environment.apiBaseUrl+'/tenants/current/live-tables/deliveries',{headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 openDelivery(scope:DiningCustomerScope,operationId:string,customer:DiningCustomer,address:string) {
   return this.http.post<DeliverySession>(environment.apiBaseUrl+'/tenants/current/live-tables/deliveries',{operationId,customer,address},{headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 closeDelivery(scope:DiningCustomerScope,sessionId:string) {
   return this.http.post<void>(environment.apiBaseUrl+'/tenants/current/live-tables/deliveries/'+encodeURIComponent(sessionId)+'/close',{},{headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 saveDeliveryAddress(scope:DiningCustomerScope,sessionId:string,address:string) {
   return this.http.put<DeliverySession>(environment.apiBaseUrl+'/tenants/current/live-tables/deliveries/'+encodeURIComponent(sessionId)+'/address',{address},{headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 groupChange(tenantId:string,outletId:string,source:LiveTable,action:GroupAction,destination?:LiveTable) {
   const body=action==='release'?{version:source.version}:{sourceVersion:source.version,destinationTableId:destination?.tableId,destinationVersion:destination?.version};
   return this.http.post<void>(environment.apiBaseUrl+'/tenants/current/live-tables/'+encodeURIComponent(source.tableId)+'/'+action,body,{headers:{'X-Tenant-Id':tenantId,'X-Outlet-Id':outletId}});
 }
}
