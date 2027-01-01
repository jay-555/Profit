import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { DiningCustomer, DiningCustomerScope, LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { isOpeningUuid } from './waiter-opening-identity';
import { WaiterOrderPreview, validWaiterOrderDetails, validWaiterTickets } from './waiter-order-preview';
import { OrderPage } from '../../core/models/order.models';

export interface OccupiedSessionRequest {
  scope: DiningCustomerScope;
  scopeKey: string;
  tableId: string;
  sessionId: string;
  version: number;
  includeCustomer?:boolean;
  includeDetails?:boolean;
  reverifyOrders?:boolean;
  offset?:number;
}
export type SessionRetrievalResult =
  | {outcome:'ready';table:LiveTable;page:OrderPage;customer?:DiningCustomer|null;previews?:WaiterOrderPreview[]}
  | {outcome:'busy'|'obsolete'|'invalid'|'review'|'denied'|'unavailable'};

// Reject malformed runtime data before it reaches the waiter workspace.
export function matchesOccupiedTable(row:unknown,tableId:string,sessionId:string,version:number):row is LiveTable {
  if(!row||typeof row!=='object')return false;
  const t=row as Partial<LiveTable>;
  return isOpeningUuid(t.tableId)&&t.tableId===tableId&&isOpeningUuid(t.sessionId)&&t.sessionId===sessionId&&
    t.status==='occupied'&&Number.isSafeInteger(t.version)&&t.version===version&&
    isOpeningUuid(t.areaId)&&typeof t.areaName==='string'&&!!t.areaName.trim()&&typeof t.label==='string'&&!!t.label.trim()&&
    Number.isSafeInteger(t.seats)&&t.seats!>0&&Number.isSafeInteger(t.guestCount)&&t.guestCount!>=1&&t.guestCount!<=99;
}
export function sameOccupiedSnapshot(a:LiveTable,b:LiveTable):boolean {
  return matchesOccupiedTable(b,a.tableId,a.sessionId!,a.version)&&a.areaId===b.areaId&&a.seats===b.seats&&a.guestCount===b.guestCount;
}
function validPage(page:unknown,sessionId:string,offset:number):page is OrderPage {
  if(!page||typeof page!=='object')return false;
  const p=page as Partial<OrderPage>;
  if(!Array.isArray(p.orders)||p.offset!==offset||p.limit!==50||typeof p.hasMore!=='boolean'||p.orders.length>50||(p.hasMore&&p.orders.length!==50))return false;
  return p.orders.every(o=>!!o&&isOpeningUuid(o.id)&&o.sessionId===sessionId&&
    ['draft','confirmed','cancelled','completed'].includes(o.status)&&o.currency==='INR'&&Number.isSafeInteger(o.version)&&o.version>=0)&&
    new Set(p.orders.map(o=>o.id.toLowerCase())).size===p.orders.length;
}

@Injectable()
export class WaiterSessionRetrieval {
  private readonly floor = inject(LiveTablesService);
  private readonly orders = inject(OrdersService);
  private readonly pending = signal(false);
  readonly busy = this.pending.asReadonly();
  private destroyed=false;
  constructor(){inject(DestroyRef).onDestroy(()=>{this.destroyed=true;});}

  async retrieve(request:OccupiedSessionRequest,currentKey:()=>string):Promise<SessionRetrievalResult> {
    if(this.pending())return {outcome:'busy'};
    const {scopeKey,tableId,sessionId,version}=request;
    const offset=request.offset??0;
    const scope={...request.scope};
    const live=()=>!this.destroyed&&!!scopeKey&&currentKey()===scopeKey;
    if(!live())return {outcome:'obsolete'};
    if(!Number.isSafeInteger(offset)||offset<0||offset%50!==0||!isOpeningUuid(scope.tenantId)||!isOpeningUuid(scope.outletId)||!isOpeningUuid(tableId)||!isOpeningUuid(sessionId)||!Number.isSafeInteger(version)||version<0)
      return {outcome:'invalid'};
    const matches=(row:unknown)=>matchesOccupiedTable(row,tableId,sessionId,version);
    this.pending.set(true);
    try {
      const table=await firstValueFrom(this.floor.getOne(scope.tenantId,scope.outletId,tableId));
      if(!live())return {outcome:'obsolete'};
      if(!matches(table))return {outcome:'review'};
      const page=await firstValueFrom(this.orders.list(scope,sessionId,offset,50));
      if(!live())return {outcome:'obsolete'};
      if(!validPage(page,sessionId,offset))
        return {outcome:'review'};
      let customer:DiningCustomer|null|undefined;
      if(request.includeCustomer===true){
        const result=await firstValueFrom(this.floor.readScopedSessionCustomer(scope,sessionId));
        if(!live())return {outcome:'obsolete'};
        if(!result||result.sessionId!==sessionId||!('customer' in result))return {outcome:'review'};
        if(result.customer===null)customer=null;
        else {
          const value=result.customer;
          if(!value||typeof value.phone!=='string'||!(value.name===null||typeof value.name==='string'))return {outcome:'review'};
          const normalized=normalizeDiningCustomer(value.phone,value.name??'');
          if(!normalized||normalized.phone!==value.phone||normalized.name!==value.name)return {outcome:'review'};
          customer=normalized;
        }
      }
      let previews:WaiterOrderPreview[]|undefined;
      if(request.includeDetails===true){
        previews=[];
        // Bounded first page, sequential reads avoid unbounded request fan-out.
        for(const header of page.orders){
          const details=await firstValueFrom(this.orders.details(scope,header.id));
          if(!live())return {outcome:'obsolete'};
          if(!validWaiterOrderDetails(details,header))return {outcome:'review'};
          const tickets=await firstValueFrom(this.orders.kitchenTickets(scope,header.id));
          if(!live())return {outcome:'obsolete'};
          if(!validWaiterTickets(tickets))return {outcome:'review'};
          previews.push({details,tickets});
        }
      }
      // Re-read the selected page to detect additions, removals and order revisions
      // independently of the dining table version. Not a database atomic snapshot.
      if(request.reverifyOrders===true){
        const again=await firstValueFrom(this.orders.list(scope,sessionId,offset,50));
        if(!live())return {outcome:'obsolete'};
        if(!validPage(again,sessionId,offset)||again.hasMore!==page.hasMore||again.orders.length!==page.orders.length||
          again.orders.some((o,i)=>{const p=page.orders[i];return o.id!==p.id||o.version!==p.version||o.status!==p.status||o.currency!==p.currency;}))
          return {outcome:'review'};
      }
      // Verify the table has not changed while the session orders were loading.
      const latest=await firstValueFrom(this.floor.getOne(scope.tenantId,scope.outletId,tableId));
      if(!live())return {outcome:'obsolete'};
      return matches(latest)&&sameOccupiedSnapshot(table,latest)?{outcome:'ready',table:latest,page,...(customer!==undefined?{customer}:{}),...(previews!==undefined?{previews}:{})}:{outcome:'review'};
    } catch(e) {
      if(!live())return {outcome:'obsolete'};
      if(e instanceof HttpErrorResponse && [401,403].includes(e.status))return {outcome:'denied'};
      if(e instanceof HttpErrorResponse && [404,409].includes(e.status))return {outcome:'review'};
      return {outcome:'unavailable'};
    } finally {this.pending.set(false);}
  }
}
