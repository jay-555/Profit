import { LiveTable, LiveTableAction } from '../../core/tenant/live-tables.service';
export function canChange(t:LiveTable,action:LiveTableAction,guests:number):boolean {
 if(!Number.isSafeInteger(t.version)||t.version<0) return false;
 switch(action){
 case 'open': return t.status==='available' && !t.sessionId && Number.isInteger(guests) && guests>=1 && guests<=Math.min(t.seats,99);
 case 'close': return t.status==='occupied' && !!t.sessionId;
 case 'ready': return t.status==='cleaning' && !t.sessionId;
 }
}
