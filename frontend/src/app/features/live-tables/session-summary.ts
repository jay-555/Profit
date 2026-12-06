import { SessionOrderSummary } from '../../core/models/order.models';
export function uniqueSessions(rows: {sessionId:string|null;status:string}[]):string[] {
  return [...new Set(rows.filter(r=>r.status==='occupied'&&r.sessionId).map(r=>r.sessionId!))];
}
export function aggregateSummaries(ids:string[],rows:SessionOrderSummary[]) {
  const map=new Map(rows.map(r=>[r.sessionId,r]));
  if(map.size!==ids.length||rows.length!==ids.length||ids.some(id=>!map.has(id))||rows.some(r=>r.currency!=='INR'))return null;
  return rows.reduce((a,r)=>({orders:a.orders+r.draftCount+r.confirmedCount,subtotal:a.subtotal+r.draftSubtotal+r.confirmedSubtotal}),{orders:0,subtotal:0});
}
