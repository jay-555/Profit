import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DiningCustomerScope, LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { OrderPage } from '../../core/models/order.models';

export interface OccupiedSessionRequest {
  scope: DiningCustomerScope;
  scopeKey: string;
  tableId: string;
  sessionId: string;
  version: number;
}
export type SessionRetrievalResult =
  | {outcome:'ready';table:LiveTable;page:OrderPage}
  | {outcome:'busy'|'obsolete'|'invalid'|'review'|'denied'|'unavailable'};

@Injectable()
export class WaiterSessionRetrieval {
  private readonly floor = inject(LiveTablesService);
  private readonly orders = inject(OrdersService);
  private readonly pending = signal(false);
  readonly busy = this.pending.asReadonly();

  async retrieve(request:OccupiedSessionRequest,currentKey:()=>string):Promise<SessionRetrievalResult> {
    if(this.pending())return {outcome:'busy'};
    const {scope,scopeKey,tableId,sessionId,version}=request;
    const live=()=>!!scopeKey && currentKey()===scopeKey;
    if(!live())return {outcome:'obsolete'};
    if(!scope.tenantId||!scope.outletId||!tableId||!sessionId||!Number.isSafeInteger(version)||version<0)
      return {outcome:'invalid'};
    const matches=(row:LiveTable)=>row.tableId===tableId&&row.sessionId===sessionId&&row.status==='occupied'&&row.version===version;
    this.pending.set(true);
    try {
      const table=await firstValueFrom(this.floor.getOne(scope.tenantId,scope.outletId,tableId));
      if(!live())return {outcome:'obsolete'};
      if(!matches(table))return {outcome:'review'};
      const page=await firstValueFrom(this.orders.list(scope,sessionId,0,50));
      if(!live())return {outcome:'obsolete'};
      if(!Array.isArray(page.orders)||page.offset!==0||page.limit!==50||page.orders.length>50||
          page.orders.some(o=>o.sessionId!==sessionId||!o.id)||new Set(page.orders.map(o=>o.id)).size!==page.orders.length)
        return {outcome:'review'};
      // Verify the table has not changed while the session orders were loading.
      const latest=await firstValueFrom(this.floor.getOne(scope.tenantId,scope.outletId,tableId));
      if(!live())return {outcome:'obsolete'};
      return matches(latest)?{outcome:'ready',table:latest,page}:{outcome:'review'};
    } catch(e) {
      if(!live())return {outcome:'obsolete'};
      if(e instanceof HttpErrorResponse && [401,403].includes(e.status))return {outcome:'denied'};
      if(e instanceof HttpErrorResponse && [404,409].includes(e.status))return {outcome:'review'};
      return {outcome:'unavailable'};
    } finally {this.pending.set(false);}
  }
}
