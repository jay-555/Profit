import { OrderAuditPage } from '../../core/models/order.models';
export function validAuditPage(page:OrderAuditPage,offset:number,limit:number):boolean {
  return !!page&&page.offset===offset&&page.limit===limit&&typeof page.hasMore==='boolean'&&Array.isArray(page.events)&&page.events.length<=limit&&(!page.hasMore||page.events.length===limit)&&page.events.every((e,i)=>!!e&&typeof e==='object'&&Number.isSafeInteger(e.version)&&e.version>=0&&(i===0||e.version>page.events[i-1].version)&&typeof e.eventType==='string'&&typeof e.actorId==='string'&&Number.isFinite(Date.parse(e.occurredAt))&&(e.reason===null||typeof e.reason==='string'));
}
export function auditLabel(type:string):string {
  switch(type){case 'created':return 'Order created';case 'edited':return 'Order updated';case 'confirmed':return 'Order confirmed';case 'cancelled':return 'Order cancelled';case 'completed':return 'Order completed';default:return 'Order event';}
}
