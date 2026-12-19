import { SendOrderRound } from '../../core/models/order.models';

export interface RecoveryScope {userId:string;tenantId:string;outletId:string;}
export function recoveryKey(scope:RecoveryScope,session:string):string {
  return 'hos_order_create:'+JSON.stringify([scope.userId,scope.tenantId,scope.outletId,session]);
}
export function readRecovery(storage:Storage,key:string):string|null {
  const id=storage.getItem(key);
  return id&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)?id:null;
}

/** A complete first page is required before concluding that no draft exists. */
export function waiterDraftChoice(page:{orders:readonly {id:string;sessionId:string;status:string}[];offset:number;hasMore:boolean},session:string):{kind:'create'|'resume'|'choose';id?:string}{
  if(page.offset!==0||page.hasMore!==false||!Array.isArray(page.orders)||page.orders.some(o=>!o||o.sessionId!==session||!o.id)||new Set(page.orders.map(o=>o.id)).size!==page.orders.length)return {kind:'choose'};
  const drafts=page.orders.filter(o=>o.status==='draft');
  return drafts.length===0?{kind:'create'}:drafts.length===1?{kind:'resume',id:drafts[0].id}:{kind:'choose'};
}

export function confirmationKey(scope:RecoveryScope,session:string):string{return recoveryKey(scope,session)+':confirm';}
export interface ConfirmationAttempt { id: string; version: number; send?: SendOrderRound; }
export function readConfirmation(storage:Storage,key:string):ConfirmationAttempt|null{
 const raw=storage.getItem(key);if(raw===null)return null;
 const a=JSON.parse(raw);
 if(!a||typeof a.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a.id)||!Number.isSafeInteger(a.version)||a.version<0)throw new Error('Invalid confirmation recovery');
 if(a.send===undefined) return {id:a.id,version:a.version};
 const send=a.send;
 if(!send || typeof send.operationId!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(send.operationId) ||
    send.version!==a.version || !Number.isFinite(send.expectedSubtotal) || send.expectedSubtotal<0 ||
    typeof send.customerAcknowledged!=='boolean') throw new Error('Invalid kitchen send recovery');
 return {id:a.id,version:a.version,send:{operationId:send.operationId,version:send.version,
   expectedSubtotal:send.expectedSubtotal,customerAcknowledged:send.customerAcknowledged}};
}
