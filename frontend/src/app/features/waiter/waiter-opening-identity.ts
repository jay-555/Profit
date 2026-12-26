import { ScopedOpeningReceipt } from '../../core/tenant/live-tables.service';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isOpeningUuid(value:unknown):value is string {
  return typeof value==='string' && uuid.test(value) && value!=='00000000-0000-0000-0000-000000000000';
}
export function matchesOpeningReceipt(receipt:unknown,operationId:string,tableId:string,version:number):receipt is ScopedOpeningReceipt {
  if(!receipt || typeof receipt!=='object')return false;
  const r=receipt as Partial<ScopedOpeningReceipt>;
  return isOpeningUuid(r.operationId) && r.operationId.toLowerCase()===operationId.toLowerCase() &&
    isOpeningUuid(r.tableId) && r.tableId.toLowerCase()===tableId.toLowerCase() &&
    isOpeningUuid(r.sessionId) && Number.isSafeInteger(r.version) && r.version===version+1;
}
export interface OpeningIdentity {
  scopeKey:string; tenantId:string; outletId:string; tableId:string; version:number; operationId:string;
}
// In-memory identity only. Do not persist customer input or receipt in browser storage.
export class OpeningIdentityStore {
  private current:OpeningIdentity|null=null;
  acquire(scopeKey:string,tenantId:string,outletId:string,tableId:string,version:number):OpeningIdentity|null {
    const old=this.current;
    if(old && old.scopeKey!==scopeKey)this.clear();
    if(this.current) {
      const c=this.current;
      return c.tenantId===tenantId && c.outletId===outletId && c.tableId===tableId && c.version===version?c:null;
    }
    if(!scopeKey || !isOpeningUuid(tableId) || !Number.isSafeInteger(version) || version<0 || version>=Number.MAX_SAFE_INTEGER)return null;
    try {
      const operationId=globalThis.crypto.randomUUID();
      if(!isOpeningUuid(operationId))return null;
      return this.current={scopeKey,tenantId,outletId,tableId,version,operationId};
    } catch {return null;}
  }
  clear():void {this.current=null;}
  discardOutside(scopeKey:string):void {if(this.current?.scopeKey!==scopeKey)this.clear();}
}
