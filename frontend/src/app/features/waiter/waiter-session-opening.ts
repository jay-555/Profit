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
export type OpenOutcome = 'disabled'|'invalid'|'busy'|'obsolete'|'confirmed'|'review'|'denied'|'unverified'|'recoverable';
export interface OpenResult { outcome: OpenOutcome; sessionId?: string; }
interface PendingOpening {
  scope: DiningCustomerScope; scopeKey:string; tableId:string; label:string; version:number;
  guests:number; customer:DiningCustomer; operationId:string; receipt?:ScopedOpeningReceipt;
}

// Deliberately disabled until scoped grants and activation gates are ready.
export const SCOPED_OPEN_READY: boolean = false;

@Injectable()
export class WaiterSessionOpening {
  private readonly api = inject(LiveTablesService);
  private readonly pending = signal(false);
  readonly busy = this.pending.asReadonly();
  private readonly identity = new OpeningIdentityStore();
  private unresolved:PendingOpening|null=null;
  private readonly recoveryState=signal<{scopeKey:string;label:string;operationId:string;committed:boolean}|null>(null);
  readonly recovery=this.recoveryState.asReadonly();
  private destroyed=false;
  constructor(){inject(DestroyRef).onDestroy(()=>{this.destroyed=true;this.clear();});}
  private clear():void {this.unresolved=null;this.identity.clear();this.recoveryState.set(null);}
  discardOutside(scopeKey:string):void {
    if(this.unresolved && this.unresolved.scopeKey!==scopeKey)this.clear();
    this.identity.discardOutside(scopeKey);
  }
  private retain(p:PendingOpening):void {
    this.unresolved=p;
    this.recoveryState.set({scopeKey:p.scopeKey,label:p.label,operationId:p.operationId,committed:!!p.receipt});
  }
  async open(request: ScopedOpenRequest, currentKey: () => string, enabled = SCOPED_OPEN_READY): Promise<OpenResult> {
    if (!enabled) return {outcome:'disabled'};
    if (this.pending()) return {outcome:'busy'};
    this.discardOutside(currentKey());
    const {scope,scopeKey,table,guests}=request;
    const customer=normalizeWaiterCustomer(request.customer.phone,request.customer.name??'');
    const live=()=>!this.destroyed && !!scopeKey && currentKey()===scopeKey;
    if (!live()) return {outcome:'obsolete'};
    // Explicit recovery only; never allow edited details or another table to replace an unresolved request.
    if(this.unresolved)return {outcome:'recoverable'};
    if (!scope.tenantId || !scope.outletId || !isOpeningUuid(table.tableId) || table.status!=='available' || table.sessionId!==null ||
        !Number.isSafeInteger(table.version) || table.version<0 || table.version>=Number.MAX_SAFE_INTEGER || !Number.isSafeInteger(table.seats) ||
        !Number.isSafeInteger(guests) || guests<1 || guests>Math.min(99,table.seats) || !customer)
      return {outcome:'invalid'};
    this.pending.set(true);
    try {
      let fresh:LiveTable;
      try { fresh=await firstValueFrom(this.api.getOne(scope.tenantId,scope.outletId,table.tableId)); }
      catch(e) {return {outcome:!live()?'obsolete':this.denied(e)?'denied':'unverified'};}
      if (!live()) return {outcome:'obsolete'};
      if (fresh.tableId!==table.tableId || fresh.version!==table.version || fresh.seats!==table.seats ||
          fresh.status!=='available' || fresh.sessionId!==null) return {outcome:'review'};
      const operation=this.identity.acquire(scopeKey,scope.tenantId,scope.outletId,table.tableId,table.version);
      if(!operation)return {outcome:'unverified'};
      const p:PendingOpening={scope:{...scope},scopeKey,tableId:table.tableId,label:table.label,version:table.version,
        guests,customer:{...customer},operationId:operation.operationId};
      this.retain(p);
      return await this.execute(p,live);
    } finally { if(!live())this.clear(); this.pending.set(false); }
  }
  async recover(currentKey:()=>string,enabled=SCOPED_OPEN_READY):Promise<OpenResult> {
    if(!enabled)return {outcome:'disabled'};
    if(this.pending())return {outcome:'busy'};
    this.discardOutside(currentKey());
    const p=this.unresolved;
    if(!p)return {outcome:'invalid'};
    const live=()=>!this.destroyed && currentKey()===p.scopeKey && this.unresolved===p;
    if(!live())return {outcome:'obsolete'};
    this.pending.set(true);
    try {return await this.execute(p,live);}
    finally {if(this.destroyed||currentKey()!==p.scopeKey)this.clear();this.pending.set(false);}
  }
  private async execute(p:PendingOpening,live:()=>boolean):Promise<OpenResult> {
    if(!live())return {outcome:'obsolete'};
    if(!p.receipt){
      try {
        // On explicit recovery, replay the exact original request even if the table
        // is now occupied. Server checks receipt before checking table availability.
        const receipt=await firstValueFrom(this.api.openScoped(p.scope,p.tableId,p.version,p.guests,p.customer,p.operationId));
        if(!live())return {outcome:'obsolete'};
        if(!matchesOpeningReceipt(receipt,p.operationId,p.tableId,p.version))return {outcome:'recoverable'};
        p.receipt=receipt;
        // Customer data is no longer needed after receipt acknowledgement.
        p.customer={phone:'',name:null};
        this.retain(p);
      } catch(e) {
        if(!live())return {outcome:'obsolete'};
        if(this.denied(e)){
          // A denial during recovery does not prove the earlier attempt failed.
          // Clear sensitive input and require manual review, never adopt a session.
          this.clear();return {outcome:'denied'};
        }
        if(e instanceof HttpErrorResponse && [400,404,409].includes(e.status)){
          // The server has rejected this exact operation. On recovery, a 409
          // could also mean a key/configuration mismatch; require floor review.
          this.clear();return {outcome:'review'};
        }
        return {outcome:'recoverable'};
      }
    }
    try {
      const row=await firstValueFrom(this.api.getOne(p.scope.tenantId,p.scope.outletId,p.tableId));
      if(!live())return {outcome:'obsolete'};
      const receipt=p.receipt!;
      const confirmed=row.tableId===p.tableId && row.status==='occupied' && row.sessionId===receipt.sessionId &&
        row.version===receipt.version && row.guestCount===p.guests;
      this.clear();
      return confirmed?{outcome:'confirmed',sessionId:receipt.sessionId}:{outcome:'review'};
    } catch(e) {
      if(!live())return {outcome:'obsolete'};
      if(this.denied(e)){this.clear();return {outcome:'denied'};}
      if(e instanceof HttpErrorResponse && e.status===404){this.clear();return {outcome:'review'};}
      // Acknowledged receipt: next recovery verifies only, never posts again.
      return {outcome:'recoverable'};
    }
  }
  private denied(error:unknown):boolean {return error instanceof HttpErrorResponse && [401,403].includes(error.status);}
}
