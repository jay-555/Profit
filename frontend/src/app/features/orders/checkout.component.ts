import { BillReceiptComponent } from './bill-receipt.component';
import { BillTotalsComponent, Totals, validTotals } from '../billing/bill-totals.component';
export type { Totals } from '../billing/bill-totals.component';
import { BillCorrectionComponent } from './bill-correction.component';
import { Ledger, PaymentRecordingComponent } from './payment-recording.component';
import { RouterLink } from '@angular/router';
import { Component, viewChild, computed, effect, inject, input, output, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { OrderScope } from '../../core/models/order.models';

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
interface AuditEvent {version:number;eventType:string;actorId:string;occurredAt:string;}
interface AuditPage {events:AuditEvent[];offset:number;limit:number;hasMore:boolean;}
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
@Component({
  selector: 'app-checkout',
  standalone: true,
  imports: [RouterLink, CurrencyPipe, DatePipe, PaymentRecordingComponent, BillReceiptComponent, BillTotalsComponent, BillCorrectionComponent],
  templateUrl: './checkout.component.html',
  styleUrl: './checkout.component.css',
  changeDetection: ChangeDetectionStrategy.Eager
})
export class CheckoutComponent {
 readonly scope=input.required<OrderScope & {userId:string}>();
 readonly orderId=input.required<string>();
 readonly version=input.required<number>();
 readonly disabled=input(false);
 readonly posMode=input(false);
 readonly tableSession=input<string|null>(null);
 readonly completed=input(false);
 readonly canComplete=input(false);
 readonly canCheckout=input(false);
 readonly canCollect=input(false);
 private generation=0;
 readonly orderCompleted=output<void>();
 readonly settlementReview=signal(false);
 readonly settlementBusy=signal(false);
 readonly settlementError=signal('');
 readonly kitchenReady=input(false);
 readonly canReadKitchen = input(true);
 private readonly payments = viewChild(PaymentRecordingComponent);
 private readonly receipt = viewChild(BillReceiptComponent);
 readonly pauseRefresh = computed(() => {
   const pay = this.payments();
   const print = this.receipt();
   return !!(this.busy() || this.review() || this.preview() || this.settlementReview() ||
     this.settlementBusy() || pay?.busy() || pay?.review() || pay?.attempt() || pay?.method() ||
     (pay && pay.splitCount() > 1) || (pay?.eligible() && pay.requestedAmountMinor() !== pay.ledger()?.remainingMinor) ||
     print?.busy() || print?.receipt());
 });
 readonly lookupState=signal<'idle'|'loading'|'absent'|'found'|'error'>('idle');
 readonly lookupError=signal('');
 readonly mayPreview=computed(()=>this.canCheckout()&&(!this.posMode()||(this.lookupState()==='absent'&&(this.kitchenReady()||!this.canReadKitchen()))));
 readonly busy=signal(false);readonly blocked=signal(false);readonly error=signal('');
 /** Where the cashier is in the POS checkout: print the bill, take payment, then close the order. */
 readonly step=computed<'bill'|'pay'|'done'>(()=>{const b=this.bill();if(this.completed())return 'done';if(!b)return 'bill';return b.status==='paid'&&this.ledger()?.status==='paid'?'done':'pay';});
 private autoPreviewKey='';
 readonly audit=signal<AuditPage|null>(null);readonly auditBusy=signal(false);readonly auditError=signal('');
 readonly review=signal(false);readonly preview=signal<Preview|null>(null);readonly bill=signal<Bill|null>(null);readonly attempt=signal<Attempt|null>(null);
 readonly stalePreview=computed(()=>{const p=this.preview();return !!p&&p.orderVersion!==this.version();});
 priceMode(mode:number|string){return mode===1||String(mode).toLowerCase()==='inclusive'?'GST inclusive':'GST exclusive';}
 private readonly http=inject(HttpClient);
 private readonly key=computed(()=>{const s=this.scope();return ['hos_bill_v1',s.userId,s.tenantId,s.outletId,this.orderId()].join(':');});
 private readonly base=environment.apiBaseUrl+'/tenants/current/billing';
 private headers(){const s=this.scope();return {'X-Tenant-Id':s.tenantId,'X-Outlet-Id':s.outletId};}
 private request(){return {orderId:this.orderId(),expectedOrderVersion:this.version(),itemDiscounts:[] as never[],...savedDiscountRequest(this.scope(),this.orderId())};}
 private read(key:string):Attempt|null {
  const raw=localStorage.getItem(key);if(!raw)return null;
  const a=JSON.parse(raw) as Attempt;
  if(!uuid.test(a.operationId)||!hash.test(a.previewFingerprint)||a.preview?.orderId!==this.orderId()||!Number.isSafeInteger(a.preview.expectedOrderVersion)||a.preview.expectedOrderVersion<0||!Array.isArray(a.preview.itemDiscounts)||a.preview.itemDiscounts.length||(a.preview.billDiscount!==null&&(!a.preview.billDiscount||!Number.isSafeInteger(a.preview.billDiscount.value)))||(a.billId!==undefined&&!uuid.test(a.billId)))throw Error('Invalid recovery');
  return a;
 }
 constructor(){
  // POS: once every ticket is served and no bill exists yet, show the bill straight away instead of waiting for a Preview click.
  effect(()=>{
   if(!this.posMode()||!this.mayPreview()||this.completed()||this.disabled())return;
   if(this.preview()||this.bill()||this.attempt()||this.busy()||this.blocked()||this.error())return;
   const key=this.key()+':'+this.version();
   if(key===this.autoPreviewKey)return;
   untracked(()=>{this.autoPreviewKey=key;void this.loadPreview();});
  });
  effect(cleanup=>{const key=this.key();this.canCheckout();this.canCollect();this.canComplete();untracked(()=>{this.generation++;this.busy.set(false);this.auditBusy.set(false);this.settlementBusy.set(false);this.ledger.set(null);this.settlementReview.set(false);this.settlementError.set('');this.preview.set(null);this.bill.set(null);this.audit.set(null);this.auditError.set('');this.review.set(false);this.error.set('');this.blocked.set(false);this.attempt.set(null);this.lookupState.set('idle');this.lookupError.set('');try{this.attempt.set(this.read(key));}catch{this.blocked.set(true);this.error.set('Billing recovery storage unavailable or invalid. Issuance blocked.');}if(this.posMode()&&!this.blocked())void this.discover();});cleanup(()=>{this.generation++;});});}
 private message(e: unknown): string {
  const info = extractApiErrorInfo(e);
  if (info.status === 0) {
    return this.attempt()
      ? 'Unable to reach the billing service. Use Recover issued bill to avoid creating a duplicate.'
      : 'Unable to reach the billing service. Check your connection and retry.';
  }
  if (info.status === 409 && this.attempt()) {
    return `${info.message} Use Recover issued bill to check the existing request.`;
  }
  if (e instanceof HttpErrorResponse) {
    return info.message;
  }
  return 'Billing response could not be verified.';
 }
 async discover(){
  const saved = this.attempt();
  // Only a confirmed bill ID can be restored without retrying an issuance.
  if(!this.posMode()||(saved && !saved.billId)||this.blocked()||this.busy()||this.lookupState()==='loading')return;
  const seq=this.generation,key=this.key(),id=this.orderId();this.lookupState.set('loading');this.lookupError.set('');
  try{
   const b=await firstValueFrom(this.http.get<Bill>(this.base+'/orders/'+encodeURIComponent(id)+'/bill',{headers:this.headers()}));
   if(seq!==this.generation||this.key()!==key)return;
   if(!this.validDiscovered(b,id) || (saved && !this.validBill(b,saved)))throw Error('Invalid issued bill');
   this.bill.set(b);this.preview.set(null);this.review.set(false);this.lookupState.set('found');
  }catch(e){if(seq===this.generation&&this.key()===key){
   if(!saved && !this.completed() && e instanceof HttpErrorResponse&&e.status===404){this.lookupState.set('absent');}
   else{this.lookupState.set('error');this.lookupError.set('Could not verify this order’s invoice. Retry the lookup before continuing.');}
  }}
 }
 private validDiscovered(b:Bill,id:string){return !!b&&uuid.test(b.id)&&b.orderId===id&&Number.isSafeInteger(b.orderVersion)&&b.orderVersion>=0&&b.currency==='INR'&&typeof b.billNumber==='string'&&!!b.billNumber.trim()&&['issued','partially_paid','paid'].includes(b.status)&&validTotals(b.totals)&&validLines(b.lines,b.totals);}
 async loadPreview(){
  if(this.busy()||this.disabled()||this.blocked()||this.attempt()||!this.mayPreview())return;
  const seq=this.generation,key=this.key(),request=this.request();this.busy.set(true);this.error.set('');this.preview.set(null);this.review.set(false);
  try{const p=await firstValueFrom(this.http.post<Preview>(this.base+'/preview',request,{headers:this.headers()}));
   if(seq!==this.generation||this.key()!==key||this.version()!==request.expectedOrderVersion)return;
   if(!p||p.orderId!==request.orderId||p.orderVersion!==request.expectedOrderVersion||p.currency!=='INR'||!hash.test(p.previewFingerprint)||(!validTotals(p.totals)||!validLines(p.lines,p.totals)))throw Error('Invalid preview');
   this.preview.set(p);
  }catch(e){if(seq===this.generation&&this.key()===key)this.error.set(this.message(e));}finally{if(seq===this.generation)this.busy.set(false);}
 }
 private validBill(b:Bill,a:Attempt){return !!b&&uuid.test(b.id)&&b.orderId===a.preview.orderId&&b.orderVersion===a.preview.expectedOrderVersion&&b.currency==='INR'&&typeof b.billNumber==='string'&&!!b.billNumber.trim()&&['issued','partially_paid','paid'].includes(b.status)&&validTotals(b.totals)&&validLines(b.lines,b.totals)&&(!a.billId||a.billId===b.id);}
 async issue(){
  if(this.busy()||this.disabled()||this.blocked()||this.bill())return;
  const seq=this.generation,key=this.key();let a:Attempt|null;
  try{a=this.read(key);if(!this.canCheckout()&&!a?.billId)return;if(!a){const p=this.preview();if(!this.review()||!p||!this.mayPreview()||p.orderVersion!==this.version())return;a={operationId:crypto.randomUUID(),preview:this.request(),previewFingerprint:p.previewFingerprint};localStorage.setItem(key,JSON.stringify(a));}}
  catch{this.blocked.set(true);this.error.set('Cannot persist billing recovery. No request sent.');return;}
  this.attempt.set(a);this.busy.set(true);this.error.set('');this.review.set(false);
  try{const b=await firstValueFrom(a.billId?this.http.get<Bill>(this.base+'/bills/'+a.billId,{headers:this.headers()}):this.http.post<Bill>(this.base+'/bills',{operationId:a.operationId,preview:a.preview,previewFingerprint:a.previewFingerprint},{headers:this.headers()}));
   if(!this.validBill(b,a))throw Error('Invalid bill');
   const saved={...a,billId:b.id};localStorage.setItem(key,JSON.stringify(saved));
   if(seq===this.generation&&this.key()===key){this.attempt.set(saved);this.bill.set(b);this.preview.set(null);}
  }catch(e){if(seq===this.generation&&this.key()===key)this.error.set(this.message(e));}finally{if(seq===this.generation)this.busy.set(false);}
 }
 async loadAudit(offset:number){
  const b=this.bill();if(!b||this.disabled()||this.auditBusy()||!Number.isSafeInteger(offset)||offset<0)return;
  const seq=this.generation,key=this.key();this.auditBusy.set(true);this.auditError.set('');
  try{const p=await firstValueFrom(this.http.get<AuditPage>(this.base+'/bills/'+b.id+'/events',{headers:this.headers(),params:{offset,limit:50}}));
   if(seq!==this.generation||this.key()!==key||this.bill()!==b)return;
   if(!p||p.offset!==offset||p.limit!==50||typeof p.hasMore!=='boolean'||!Array.isArray(p.events)||p.events.length>50||!p.events.every((e,i)=>!!e&&Number.isSafeInteger(e.version)&&e.version>=0&&(i===0||e.version>p.events[i-1].version)&&typeof e.eventType==='string'&&uuid.test(e.actorId)&&typeof e.occurredAt==='string'&&Number.isFinite(Date.parse(e.occurredAt))))throw Error('Invalid audit');
   this.audit.set(p);
  }catch(e){if(seq===this.generation&&this.key()===key&&this.bill()===b)this.auditError.set(this.message(e));}finally{if(seq===this.generation)this.auditBusy.set(false);}
 }
 readonly ledger = signal<Ledger | null>(null);
 updateLedger(ledger: Ledger | null) {
   const bill = this.bill();
   if (!bill || (ledger && ledger.billId !== bill.id)) return;
   this.ledger.set(ledger);
   this.settlementReview.set(false);
   this.audit.set(null);
   if (ledger && ledger.status !== bill.status) this.bill.set({...bill, status: ledger.status});
 }
 async completeOrder(){
  const b=this.bill();if(!b||b.sessionId||this.ledger()?.status!=='paid'||b.status!=='paid'||!this.canComplete()||this.completed()||!this.settlementReview()||this.disabled()||this.busy()||this.settlementBusy())return;
  const seq=this.generation,key=this.key(),id=this.orderId(),version=this.version();
  this.settlementBusy.set(true);this.settlementError.set('');
  try{
   const result=await firstValueFrom(this.http.post<{orderId:string;billId:string;orderVersion:number;status:string}>(this.base+'/orders/'+encodeURIComponent(id)+'/complete',{expectedVersion:version},{headers:this.headers()}).pipe(timeout(15000)));
   if(seq!==this.generation||this.key()!==key)return;
   if(!result||result.orderId!==id||result.billId!==b.id||result.orderVersion!==version+1||result.status!=='completed')throw Error('Unverified completion');
   this.settlementReview.set(false);this.orderCompleted.emit();
  }catch(e){if(seq===this.generation&&this.key()===key)this.settlementError.set(this.message(e));}
  finally{if(seq===this.generation)this.settlementBusy.set(false);}
 }
 syncBilling(){
   if(this.pauseRefresh() || !this.posMode() || this.disabled() || this.blocked())return;
   const payments=this.payments();
   if(payments)void payments.refresh();
   else if(!this.bill() && this.lookupState()==='absent')void this.discover();
 }
 async retrieve(){if(this.busy()||this.disabled())return;this.bill.set(null);this.ledger.set(null);this.settlementReview.set(false);this.audit.set(null);this.auditError.set('');if(this.posMode() && (!this.attempt() || this.attempt()?.billId)){await this.discover();return;}await this.issue();}
}
