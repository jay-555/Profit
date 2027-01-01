export interface DeskScope {tenantId:string; outletId:string; userId:string}
export interface QueueRow {
 request:{requestId:string;sessionId:string;revision:string;requestedAt:string;status:'ready'|'waiting'|'issued'|'stale'};
 tableLabels:string[]; blocker:string|null; billId:string|null; settled:boolean;
}
export interface SessionPreview {
 sessionId:string; requestId:string; revision:string; currency:string; previewFingerprint:string;
 totals:{totalMinor:number; taxableMinor:number;taxMinor:number;roundingMinor:number};
 lines:{orderId:string;line:{orderItemId:string;itemName:string;quantity:number;totalMinor:number}}[];
 coverage:{orderId:string;version:number}[];
}
export const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const revision=/^[A-F0-9]{64}$/;
export function validRow(row:QueueRow){
 const r=row?.request;
 return !!r&&uuid.test(r.requestId)&&uuid.test(r.sessionId)&&revision.test(r.revision)&&
  Number.isFinite(Date.parse(r.requestedAt))&&['waiting','ready','issued','stale'].includes(r.status)&&
  Array.isArray(row.tableLabels)&&row.tableLabels.every(t=>typeof t==='string')&&
  typeof row.settled==='boolean'&&(r.status==='issued'?uuid.test(row.billId??''):!row.billId&&!row.settled);
}
export function validPreview(p:SessionPreview,r:QueueRow['request']){
 const t=p?.totals;
 const minor=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=100000000000;
 if(!t||p.sessionId!==r.sessionId||p.requestId!==r.requestId||p.revision!==r.revision||
   p.currency!=='INR'||!(/^[a-f0-9]{64}$/).test(p.previewFingerprint)||
   ![t.totalMinor,t.taxableMinor,t.taxMinor].every(minor)||!Number.isInteger(t.roundingMinor)||
   t.roundingMinor < -49||t.roundingMinor>50||t.taxableMinor+t.taxMinor+t.roundingMinor!==t.totalMinor||
   !Array.isArray(p.lines)||!p.lines.length||p.lines.length>1000||!Array.isArray(p.coverage))return false;
 const ids=new Set(p.coverage.map(o=>o.orderId));
 return ids.size===p.coverage.length&&p.coverage.every(o=>uuid.test(o.orderId)&&Number.isSafeInteger(o.version)&&o.version>=0)
  &&p.lines.every(x=>ids.has(x.orderId)&&uuid.test(x.line.orderItemId)&&typeof x.line.itemName==='string'
    &&Number.isInteger(x.line.quantity)&&x.line.quantity>0&&minor(x.line.totalMinor))
  &&new Set(p.lines.map(x=>x.orderId)).size===ids.size&&new Set(p.lines.map(x=>x.line.orderItemId)).size===p.lines.length
  &&p.lines.reduce((sum,x)=>sum+x.line.totalMinor,0)+t.roundingMinor===t.totalMinor;
}

export function operationKey(scope:DeskScope,session:string,action:string){
 return ['hos_session_v1',scope.tenantId,scope.outletId,scope.userId,session,action].join(':');
}
