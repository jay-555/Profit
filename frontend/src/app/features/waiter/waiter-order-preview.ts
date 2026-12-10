import { OrderDetails, OrderHeader } from '../../core/models/order.models';
import { isOpeningUuid } from './waiter-opening-identity';
export interface WaiterKitchenTicket {id:string;stationId:string;stationName:string;status:'queued'|'preparing'|'ready'|'served';version:number}
export interface WaiterOrderPreview {details:OrderDetails;tickets:WaiterKitchenTicket[]}
const money=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const text=(v:unknown):v is string=>typeof v==='string'&&!!v.trim();
const optionalText=(v:unknown)=>v===null||typeof v==='string';
const unique=(ids:string[])=>new Set(ids.map(id=>id.toLowerCase())).size===ids.length;
export function validWaiterOrderDetails(value:unknown,header:OrderHeader):value is OrderDetails{
  if(!value||typeof value!=='object')return false;
  const d=value as OrderDetails;
  const h=d.order;
  if(!h||h.id!==header.id||h.sessionId!==header.sessionId||h.version!==header.version||h.status!==header.status||h.currency!==header.currency||!money(d.subtotal)||!Array.isArray(d.items))return false;
  return d.items.every(i=>i&&isOpeningUuid(i.id)&&isOpeningUuid(i.menuItemId)&&(i.variantId===null||isOpeningUuid(i.variantId))&&text(i.itemName)&&optionalText(i.variantName)&&text(i.taxCategory)&&money(i.unitPrice)&&money(i.lineTotal)&&Number.isSafeInteger(i.quantity)&&i.quantity>0&&optionalText(i.notes)&&Array.isArray(i.modifiers)&&
    i.modifiers.every(m=>m&&isOpeningUuid(m.id)&&text(m.groupName)&&text(m.optionName)&&money(m.unitPrice)&&(m.modifierOptionId==null||isOpeningUuid(m.modifierOptionId)))&&unique(i.modifiers.map(m=>m.id)))&&unique(d.items.map(i=>i.id));
}
export function validWaiterTickets(value:unknown):value is WaiterKitchenTicket[]{
  return Array.isArray(value)&&value.every(t=>t&&isOpeningUuid(t.id)&&isOpeningUuid(t.stationId)&&text(t.stationName)&&['queued','preparing','ready','served'].includes(t.status)&&Number.isSafeInteger(t.version)&&t.version>=0)&&unique(value.map(t=>t.id))&&unique(value.map(t=>t.stationId));
}
