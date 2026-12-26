import { Totals } from '../billing/bill-totals.component';

/** The preview, bill and saved issuance of one order, and the checks a server answer must pass before it is shown. */
export interface Preview { orderId:string; orderVersion:number; currency:string; previewFingerprint:string; totals:Totals; lines:BillLine[]; }
export interface Bill { id:string; sessionId?:string|null; orderId:string; orderVersion:number; billNumber:string; currency:string; status:string; totals:Totals; lines:BillLine[]; }
export interface TaxComponent {code:string;rateBps:number;amountMinor:number;}
export interface BillLine {orderItemId:string;itemName:string;variantName:string|null;quantity:number;unitMinor:number;modifierMinor:number;modifiers:{groupName:string;optionName:string;unitMinor:number}[];grossMinor:number;itemDiscountMinor:number;billDiscountMinor:number;serviceMinor:number;taxableMinor:number;taxMinor:number;totalMinor:number;policy:{priceMode:number|string;treatment:number|string};taxComponents:TaxComponent[];}
const minor=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=100000000000;
export function validLines(lines:BillLine[],t:Totals):boolean {
 if(!Array.isArray(lines)||!lines.length||lines.length>1000||new Set(lines.map(l=>l?.orderItemId)).size!==lines.length)return false;
 return lines.every(l=>!!l&&uuid.test(l.orderItemId)&&typeof l.itemName==='string'&&!!l.itemName.trim()&&Number.isInteger(l.quantity)&&l.quantity>=1&&l.quantity<=99&&[l.unitMinor,l.modifierMinor,l.grossMinor,l.itemDiscountMinor,l.billDiscountMinor,l.serviceMinor,l.taxableMinor,l.taxMinor,l.totalMinor].every(minor)&&l.totalMinor===l.taxableMinor+l.taxMinor&&Array.isArray(l.modifiers)&&l.modifiers.every(m=>!!m&&typeof m.groupName==='string'&&typeof m.optionName==='string'&&minor(m.unitMinor))&&!!l.policy&&[0,1,'Exclusive','Inclusive','exclusive','inclusive'].includes(l.policy.priceMode)&&Array.isArray(l.taxComponents)&&l.taxComponents.every(c=>!!c&&['CGST','SGST','IGST'].includes(c.code.toUpperCase())&&Number.isInteger(c.rateBps)&&c.rateBps>=0&&c.rateBps<=10000&&minor(c.amountMinor))&&l.taxComponents.reduce((a,c)=>a+c.amountMinor,0)===l.taxMinor)
 &&lines.reduce((a,l)=>a+l.grossMinor,0)===t.subtotalMinor&&lines.reduce((a,l)=>a+l.itemDiscountMinor+l.billDiscountMinor,0)===t.discountMinor&&lines.reduce((a,l)=>a+l.serviceMinor,0)===t.serviceMinor&&lines.reduce((a,l)=>a+l.taxableMinor,0)===t.taxableMinor&&lines.reduce((a,l)=>a+l.taxMinor,0)===t.taxMinor;
}
export interface BillDiscount { kind: 0 | 1; value: number; }
export interface Attempt { operationId:string; preview:{orderId:string;expectedOrderVersion:number;itemDiscounts:never[];billDiscount:BillDiscount|null;couponCode?:string};previewFingerprint:string;billId?:string; }
/** A coupon the POS saved for this order, sent as the bill discount. */
export function savedBillDiscount(scope:{tenantId:string;outletId:string},orderId:string): BillDiscount | null {
 try {
  const raw = sessionStorage.getItem(`hos_coupon_v1:${scope.tenantId}:${scope.outletId}:${orderId}`);
  if (!raw) return null;
  const offer = JSON.parse(raw) as { kind?: string; value?: number; minSubtotalMinor?: number };
  if ((offer.kind !== 'fixed' && offer.kind !== 'percentage') || !Number.isSafeInteger(offer.value) || offer.value! <= 0) return null;
  return { kind: offer.kind === 'fixed' ? 0 : 1, value: offer.value! };
 } catch { return null; }
}
/** The code of the coupon the POS saved for this order, so the server can tell an owner's offer from a manual discount. */
export function savedCouponCode(scope:{tenantId:string;outletId:string},orderId:string): string | null {
 try {
  const raw = sessionStorage.getItem(`hos_coupon_v1:${scope.tenantId}:${scope.outletId}:${orderId}`);
  const code = raw ? (JSON.parse(raw) as { code?: unknown }).code : null;
  return typeof code === 'string' && /^[A-Za-z0-9_-]{2,32}$/.test(code.trim()) ? code.trim() : null;
 } catch { return null; }
}
/** The bill discount and, for an owner's coupon, its code, as the preview request sends them. */
export function savedDiscountRequest(scope:{tenantId:string;outletId:string},orderId:string): {billDiscount:BillDiscount|null;couponCode?:string} {
 const billDiscount = savedBillDiscount(scope, orderId), code = billDiscount ? savedCouponCode(scope, orderId) : null;
 return code ? { billDiscount, couponCode: code } : { billDiscount };
}
export const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const hash=/^[0-9a-f]{64}$/;
