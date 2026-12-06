import { LiveTable, LiveTableAction, GroupAction } from '../../core/tenant/live-tables.service';
export function canChange(t:LiveTable,action:LiveTableAction,guests:number):boolean {
 if(!Number.isSafeInteger(t.version)||t.version<0) return false;
 switch(action){
 case 'open': return t.status==='available' && !t.sessionId && Number.isInteger(guests) && guests>=1 && guests<=Math.min(t.seats,99);
 case 'close': return t.status==='occupied' && !!t.sessionId;
 case 'ready': return t.status==='cleaning' && !t.sessionId;
 }
}

export function sessionMembers(rows:LiveTable[],source:LiveTable):LiveTable[]{
 return source.sessionId?rows.filter(t=>t.sessionId===source.sessionId):[];
}
export function groupCapacity(rows:LiveTable[],source:LiveTable):number{
 return sessionMembers(rows,source).reduce((sum,t)=>sum+t.seats,0);
}
export function canGroupChange(rows:LiveTable[],source:LiveTable,action:GroupAction,destination?:LiveTable):boolean{
 const members=sessionMembers(rows,source), guests=source.guestCount;
 if(!members.some(t=>t.tableId===source.tableId)||guests===null||!Number.isInteger(guests)||guests<1||members.some(t=>t.status!=='occupied'||t.guestCount!==guests||!Number.isSafeInteger(t.version)||t.version<0))return false;
 const capacity=groupCapacity(rows,source);
 if(action==='release')return members.length>1&&capacity-source.seats>=guests;
 if(!destination||!rows.includes(destination)||destination.tableId===source.tableId||destination.status!=='available'||destination.sessionId||!Number.isSafeInteger(destination.version)||destination.version<0)return false;
 return capacity+destination.seats-(action==='transfer'?source.seats:0)>=guests;
}
