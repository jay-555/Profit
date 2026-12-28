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

export type TileState='bill_printed'|'food_ready'|'served'|'running'|'not_sent'|'empty';
/** What a floor tile says about its table, in the words staff use. The most urgent fact wins. */
export function tileState(row:Pick<SessionOrderSummary,'confirmedCount'|'completedCount'|'foodReadyCount'|'billIssued'>&Partial<Pick<SessionOrderSummary,'draftSubtotal'|'sentCount'|'servedCount'|'missingTicket'>>):TileState{
  if(row.billIssued||row.completedCount>0)return 'bill_printed';
  if((row.foodReadyCount??0)>0)return 'food_ready';
  if(row.sentCount && row.sentCount===row.servedCount && !row.missingTicket)return 'served';
  if(row.sentCount===0 && !row.missingTicket)return (row.draftSubtotal??0)>0?'not_sent':'empty';
  if(row.confirmedCount>0)return 'running';
  return (row.draftSubtotal??0)>0?'not_sent':'empty';
}
export const TILE_LABEL:Record<TileState,string>={bill_printed:'Bill printed',food_ready:'Food ready',served:'Served',running:'Running',not_sent:'Not sent',empty:'No items yet'};

export function kitchenProgress(sent=0, ready=0, served=0, missing=false):string {
  const preparing = sent - ready - served;
  return [
    preparing > 0 && preparing + ' preparing',
    ready > 0 && ready + ' ready',
    served > 0 && served + ' served',
    missing && 'KOT missing'
  ].filter(Boolean).join(' · ');
}

/** How long a table has been open, as staff say it: "5 min", "1 h 20 min", "3 d 8 h". Empty when the time is unknown. */
export function elapsedLabel(openedAt:string|null|undefined,now:number):string{
  const t=openedAt?Date.parse(openedAt):NaN;
  if(!Number.isFinite(t))return '';
  const mins=Math.max(0,Math.floor((now-t)/60000));
  if(mins<60)return `${mins} min`;
  const hours=Math.floor(mins/60);
  if(hours<24)return `${hours} h ${mins%60} min`;
  const days=Math.floor(hours/24), rest=hours%24;
  return rest?`${days} d ${rest} h`:`${days} d`;
}
