import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { firstValueFrom } from 'rxjs';
export type LiveTableStatus = 'available' | 'occupied' | 'cleaning';
export type LiveTableAction = 'open' | 'close' | 'ready';
export type GroupAction = 'merge' | 'transfer' | 'release';
export interface DiningCustomer { phone: string; name: string | null; }
export interface DiningCustomerScope { tenantId: string; outletId: string; }

export interface ScopedOpeningReceipt { operationId:string; tableId:string; sessionId:string; version:number; }

export interface LiveTable {
 tableId: string; areaId: string; areaName: string; label: string; seats: number;
 status: LiveTableStatus; version: number; sessionId: string | null; guestCount: number | null; orderSeatingEnabled?: boolean;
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
 change(tenantId:string,outletId:string,tableId:string,action:LiveTableAction,version:number,guestCount?:number,customer?:DiningCustomer|null) {
   return this.http.post<void>(environment.apiBaseUrl + '/tenants/current/live-tables/' + encodeURIComponent(tableId) + '/' + action,
     {version,...(action==='open'?{guestCount,...(customer ? {customer} : {})}: {})},{headers:{'X-Tenant-Id':tenantId,'X-Outlet-Id':outletId}});
 }
 findCustomer(scope: DiningCustomerScope, phone: string) {
   return this.http.post<{customer: {name: string | null} | null}>(environment.apiBaseUrl + '/tenants/current/live-tables/customers/lookup',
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
   return this.http.get<{customer:DiningCustomer|null}>(environment.apiBaseUrl+'/tenants/current/live-tables/sessions/'+encodeURIComponent(sessionId)+'/customer',
      {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 attachCustomer(scope: DiningCustomerScope, sessionId: string, customer: DiningCustomer) {
   return this.http.put<void>(environment.apiBaseUrl + '/tenants/current/live-tables/sessions/' + encodeURIComponent(sessionId) + '/customer',
     customer, {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}});
 }
 groupChange(tenantId:string,outletId:string,source:LiveTable,action:GroupAction,destination?:LiveTable) {
   const body=action==='release'?{version:source.version}:{sourceVersion:source.version,destinationTableId:destination?.tableId,destinationVersion:destination?.version};
   return this.http.post<void>(environment.apiBaseUrl+'/tenants/current/live-tables/'+encodeURIComponent(source.tableId)+'/'+action,body,{headers:{'X-Tenant-Id':tenantId,'X-Outlet-Id':outletId}});
 }
}
