import { OpeningIdentityStore, matchesOpeningReceipt, isOpeningUuid } from './waiter-opening-identity';
import { normalizeWaiterCustomer } from './waiter-customer-rules';
import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DiningCustomer, DiningCustomerScope, LiveTable, LiveTablesService, ScopedOpeningReceipt } from '../../core/tenant/live-tables.service';

export interface ScopedOpenRequest {
  scope: DiningCustomerScope;
  scopeKey: string;
  table: LiveTable;
  guests: number;
  customer: DiningCustomer;
}
export type OpenOutcome = 'disabled'|'invalid'|'busy'|'obsolete'|'confirmed'|'review'|'denied'|'unverified';
export interface OpenResult { outcome: OpenOutcome; sessionId?: string; }

// Deliberately disabled until scoped grants, customer form and activation gates are ready.
export const SCOPED_OPEN_READY: boolean = false;

@Injectable()
export class WaiterSessionOpening {
  private readonly api = inject(LiveTablesService);
  private readonly pending = signal(false);
  readonly busy = this.pending.asReadonly();
  private readonly identity = new OpeningIdentityStore();
  private destroyed=false;
  constructor(){inject(DestroyRef).onDestroy(()=>{this.destroyed=true;this.identity.clear();});}
  discardOutside(scopeKey:string):void {this.identity.discardOutside(scopeKey);}

  async open(request: ScopedOpenRequest, currentKey: () => string, enabled = SCOPED_OPEN_READY): Promise<OpenResult> {
    if (!enabled) return {outcome:'disabled'};
    if (this.pending()) return {outcome:'busy'};
    const {scope,scopeKey,table,guests}=request;
    const customer=normalizeWaiterCustomer(request.customer.phone,request.customer.name??'');
    const live=()=>!this.destroyed && !!scopeKey && currentKey()===scopeKey;
    this.identity.discardOutside(currentKey());
    if (!live()) return {outcome:'obsolete'};
    if (!scope.tenantId || !scope.outletId || !isOpeningUuid(table.tableId) || table.status!=='available' || table.sessionId!==null ||
        !Number.isSafeInteger(table.version) || table.version<0 || table.version>=Number.MAX_SAFE_INTEGER || !Number.isSafeInteger(table.seats) ||
        !Number.isSafeInteger(guests) || guests<1 || guests>Math.min(99,table.seats) ||
        !customer)
      return {outcome:'invalid'};
    const operation=this.identity.acquire(scopeKey,scope.tenantId,scope.outletId,table.tableId,table.version);
    if(!operation)return {outcome:'review'};
    this.pending.set(true);
    try {
      // Re-read the selected table before issuing exactly one mutation.
      let fresh:LiveTable;
      try { fresh=await firstValueFrom(this.api.getOne(scope.tenantId,scope.outletId,table.tableId)); }
      catch(e) {return {outcome:!live()?'obsolete':this.denied(e)?'denied':'unverified'};}
      if (!live()) return {outcome:'obsolete'};
      if (fresh.tableId!==table.tableId || fresh.version!==table.version || fresh.seats!==table.seats ||
          fresh.status!=='available' || fresh.sessionId!==null) return {outcome:'review'};
      let receipt:ScopedOpeningReceipt;
      try {
        receipt=await firstValueFrom(this.api.openScoped(scope,table.tableId,table.version,guests,customer,operation.operationId));
      } catch(e) {
        if (!live()) return {outcome:'obsolete'};
        if (this.denied(e)) return {outcome:'denied'};
        // Ambiguous response or conflict: observe current state, never replay or adopt
        // a competing session as our own without a successful POST acknowledgment.
        try { await firstValueFrom(this.api.getOne(scope.tenantId,scope.outletId,table.tableId)); }
        catch { return {outcome:live()?'unverified':'obsolete'}; }
        return {outcome:live()?'review':'obsolete'};
      }
      if (!live()) return {outcome:'obsolete'};
      if(!matchesOpeningReceipt(receipt,operation.operationId,table.tableId,table.version))return {outcome:'unverified'};
      try {
        const row=await firstValueFrom(this.api.getOne(scope.tenantId,scope.outletId,table.tableId));
        if (!live()) return {outcome:'obsolete'};
        return row.tableId===table.tableId && row.status==='occupied' && row.sessionId===receipt.sessionId &&
          row.version===table.version+1 && row.guestCount===guests
          ? {outcome:'confirmed',sessionId:receipt.sessionId} : {outcome:'review'};
      } catch(e) { return {outcome:!live()?'obsolete':this.denied(e)?'denied':'unverified'}; }
    } finally { if(!live())this.identity.discardOutside(currentKey()); this.pending.set(false); }
  }
  private denied(error:unknown):boolean {return error instanceof HttpErrorResponse && [401,403].includes(error.status);}
}
