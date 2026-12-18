import { SessionOrderSummary } from '../../core/models/order.models';
export function uniqueSessions(rows: {sessionId:string|null;status:string}[]):string[] {
  return [...new Set(rows.filter(r=>r.status==='occupied'&&r.sessionId).map(r=>r.sessionId!))];
}
export function validSessionSummary(value:unknown):value is SessionOrderSummary {
  if(!value||typeof value!=='object')return false;
  const r=value as SessionOrderSummary;
  const counts=[r.draftCount,r.confirmedCount,r.cancelledCount,r.completedCount];
  const amounts=[r.draftSubtotal,r.confirmedSubtotal];
  return typeof r.sessionId==='string'&&!!r.sessionId&&r.currency==='INR'&&
    counts.every(n=>Number.isSafeInteger(n)&&n>=0)&&Number.isSafeInteger(counts.reduce((a,b)=>a+b,0))&&
    amounts.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*100)))&&
    (r.draftCount!==0||r.draftSubtotal===0)&&(r.confirmedCount!==0||r.confirmedSubtotal===0);
}
export function aggregateSummaries(ids:string[],rows:SessionOrderSummary[]) {
  if(!Array.isArray(rows)||!rows.every(validSessionSummary))return null;
  const map=new Map(rows.map(r=>[r.sessionId,r]));
  if(map.size!==ids.length||rows.length!==ids.length||ids.some(id=>!map.has(id))||rows.some(r=>r.currency!=='INR'))return null;
  const orders=rows.reduce((a,r)=>a+r.draftCount+r.confirmedCount,0), paise=rows.reduce((a,r)=>a+Math.round(r.draftSubtotal*100)+Math.round(r.confirmedSubtotal*100),0);
  return Number.isSafeInteger(orders)&&Number.isSafeInteger(paise)?{orders,subtotal:paise/100}:null;
}
