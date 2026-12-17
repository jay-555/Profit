import { BillReceiptComponent } from './bill-receipt.component';
import { PaymentRecordingComponent } from './payment-recording.component';
import { Component, computed, effect, inject, input, output, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { OrderScope } from '../../core/models/order.models';

export interface Totals { subtotalMinor:number; discountMinor:number; serviceMinor:number; taxableMinor:number; taxMinor:number; roundingMinor:number; totalMinor:number; }
interface Preview { orderId:string; orderVersion:number; currency:string; previewFingerprint:string; totals:Totals; lines:BillLine[]; }
interface Bill { id:string; sessionId?:string|null; coverage?:{orderId:string;version:number}[]; orderId:string|null; orderVersion:number|null; billNumber:string; currency:string; status:string; totals:Totals; lines:BillLine[]; }
interface TaxComponent {code:string;rateBps:number;amountMinor:number;}
interface BillLine {orderItemId:string;itemName:string;variantName:string|null;quantity:number;unitMinor:number;modifierMinor:number;modifiers:{groupName:string;optionName:string;unitMinor:number}[];grossMinor:number;itemDiscountMinor:number;billDiscountMinor:number;serviceMinor:number;taxableMinor:number;taxMinor:number;totalMinor:number;policy:{priceMode:number|string;treatment:number|string};taxComponents:TaxComponent[];}
const minor=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=100000000000;
function validLines(lines:BillLine[],t:Totals):boolean {
 if(!Array.isArray(lines)||!lines.length||lines.length>1000||new Set(lines.map(l=>l?.orderItemId)).size!==lines.length)return false;
 return lines.every(l=>!!l&&uuid.test(l.orderItemId)&&typeof l.itemName==='string'&&!!l.itemName.trim()&&Number.isInteger(l.quantity)&&l.quantity>=1&&l.quantity<=99&&[l.unitMinor,l.modifierMinor,l.grossMinor,l.itemDiscountMinor,l.billDiscountMinor,l.serviceMinor,l.taxableMinor,l.taxMinor,l.totalMinor].every(minor)&&l.totalMinor===l.taxableMinor+l.taxMinor&&Array.isArray(l.modifiers)&&l.modifiers.every(m=>!!m&&typeof m.groupName==='string'&&typeof m.optionName==='string'&&minor(m.unitMinor))&&!!l.policy&&[0,1,'Exclusive','Inclusive','exclusive','inclusive'].includes(l.policy.priceMode)&&Array.isArray(l.taxComponents)&&l.taxComponents.every(c=>!!c&&['CGST','SGST','IGST'].includes(c.code.toUpperCase())&&Number.isInteger(c.rateBps)&&c.rateBps>=0&&c.rateBps<=10000&&minor(c.amountMinor))&&l.taxComponents.reduce((a,c)=>a+c.amountMinor,0)===l.taxMinor)
 &&lines.reduce((a,l)=>a+l.grossMinor,0)===t.subtotalMinor&&lines.reduce((a,l)=>a+l.itemDiscountMinor+l.billDiscountMinor,0)===t.discountMinor&&lines.reduce((a,l)=>a+l.serviceMinor,0)===t.serviceMinor&&lines.reduce((a,l)=>a+l.taxableMinor,0)===t.taxableMinor&&lines.reduce((a,l)=>a+l.taxMinor,0)===t.taxMinor;
}
interface AuditEvent {version:number;eventType:string;actorId:string;occurredAt:string;}
interface AuditPage {events:AuditEvent[];offset:number;limit:number;hasMore:boolean;}
interface Attempt { operationId:string; preview:{orderId:string;expectedOrderVersion:number;itemDiscounts:never[];billDiscount:null};previewFingerprint:string;billId?:string; }
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash=/^[0-9a-f]{64}$/;
function validTotals(t:Totals):boolean {
 return !!t && [t.subtotalMinor,t.discountMinor,t.serviceMinor,t.taxableMinor,t.taxMinor,t.totalMinor].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=100000000000)
 && Number.isSafeInteger(t.roundingMinor)&&t.roundingMinor>=-49&&t.roundingMinor<=50&&t.discountMinor<=t.subtotalMinor&&t.totalMinor===t.taxableMinor+t.taxMinor+t.roundingMinor;
}
@Component({selector:'app-checkout',standalone:true,imports:[CurrencyPipe,DatePipe,PaymentRecordingComponent,BillReceiptComponent],template:`
<section class="checkout" [class.pos-checkout]="posMode()" aria-label="Checkout workspace" [attr.aria-busy]="busy()">
<h3>Checkout</h3>
<p class="book-note">All kitchen tickets must be served before billing. @if(posMode()){Payment recording is available after invoice issuance.}@else{Payment is not collected here.}</p>
@if(posMode()){
 @if(lookupState()==='loading'){<p role="status">Checking for an existing bill…</p>}
 @if(lookupError()){<p role="status">{{lookupError()}}</p>}
 @if(!bill()&&!attempt()&&!kitchenReady()){<p role="status">Checkout waits until all kitchen tickets are verified as served.</p>}
 @if(!bill()&&!attempt()&&lookupState()==='error'){<button type="button" [disabled]="busy()||disabled()" (click)="discover()">Retry bill lookup</button>}
}
@if(error()){<p role="alert" class="desk-alert is-error">{{error()}}</p>}
@if(bill();as b){<h4>{{b.billNumber}}</h4><p role="status" class="desk-alert is-info">Bill {{b.status}}</p><div class="book-actions"><button type="button" [disabled]="busy() || disabled()" (click)="retrieve()">Refresh issued bill</button></div>}
@else if(attempt()){<p role="status" class="desk-alert is-info">A bill issuance may already exist. Recover the same request; do not create another.</p><div class="book-actions"><button type="button" class="book-primary" [disabled]="busy() || disabled() || blocked() || (!canCheckout() && !attempt()?.billId)" (click)="issue()">Recover issued bill</button></div>}
@else if(preview()){

@if(review()){<p class="desk-alert is-info">Issue this bill? The invoice number and financial snapshot will be recorded.</p><div class="book-actions"><button type="button" class="book-primary" [disabled]="busy() || disabled() || blocked() || !mayPreview() || preview()?.orderVersion!==version()" (click)="issue()">Confirm bill issuance</button><button type="button" [disabled]="busy()" (click)="review.set(false)">Back</button></div>}
@else{<div class="book-actions"><button type="button" class="book-primary" [disabled]="busy() || disabled() || blocked() || !mayPreview() || preview()?.orderVersion!==version()" (click)="review.set(true)">Review bill issuance</button><button type="button" [disabled]="busy() || disabled()" (click)="loadPreview()">Refresh bill preview</button></div>}
}@else{<div class="book-actions"><button type="button" class="book-primary" [disabled]="busy() || disabled() || blocked() || !mayPreview()" (click)="loadPreview()">Preview bill</button></div>}
@if(bill() ?? preview();as data){
<div class="payable-highlight"><span>Total payable</span><strong>{{data.totals.totalMinor/100 | currency:'INR'}}</strong><small>{{bill()?'Issued invoice':'Preview · not yet issued'}}</small></div>
<section aria-label="Item-wise billing"><h4>Bill items</h4>
@for(l of data.lines;track l.orderItemId){<article class="bill-item"><strong>{{l.itemName}} @if(l.variantName){ · {{l.variantName}}}</strong><p>{{l.quantity}} × {{l.unitMinor/100 | currency:'INR'}} · {{priceMode(l.policy.priceMode)}}</p>
@for(m of l.modifiers;track $index){<p>{{m.groupName}}: {{m.optionName}} · {{m.unitMinor/100 | currency:'INR'}} per unit</p>}
<dl><dt>Entered subtotal</dt><dd>{{l.grossMinor/100 | currency:'INR'}}</dd><dt>Item discount</dt><dd>{{l.itemDiscountMinor/100 | currency:'INR'}}</dd><dt>Bill discount allocation</dt><dd>{{l.billDiscountMinor/100 | currency:'INR'}}</dd><dt>Taxable amount</dt><dd>{{l.taxableMinor/100 | currency:'INR'}}</dd>
@for(c of l.taxComponents;track $index){<dt>{{c.code}} ({{c.rateBps/100}}%)</dt><dd>{{c.amountMinor/100 | currency:'INR'}}</dd>}<dt>Line total</dt><dd>{{l.totalMinor/100 | currency:'INR'}}</dd></dl></article>}
</section>
<h4>Financial summary</h4><p class="book-note">Discounts are read-only until authorized discount policies are available.</p>
<dl><dt>Subtotal</dt><dd>{{data.totals.subtotalMinor/100 | currency:'INR'}}</dd><dt>Discount</dt><dd>{{data.totals.discountMinor/100 | currency:'INR'}}</dd><dt>Service charge</dt><dd>{{data.totals.serviceMinor/100 | currency:'INR'}}</dd><dt>Taxable amount</dt><dd>{{data.totals.taxableMinor/100 | currency:'INR'}}</dd><dt>GST</dt><dd>{{data.totals.taxMinor/100 | currency:'INR'}}</dd><dt>Round-off</dt><dd>{{data.totals.roundingMinor/100 | currency:'INR'}}</dd><dt>Total payable</dt><dd><strong>{{data.totals.totalMinor/100 | currency:'INR'}}</strong></dd></dl>
}
@if(bill();as issued){
@if(posMode()&&!completed()){@for(billKey of [issued.id];track billKey){<app-payment-recording [sessionBill]="!!issued.sessionId" (ledgerVersion)="paymentVersion.set($event)" [scope]="scope()" [billId]="billKey" [totalMinor]="issued.totals.totalMinor" [canCollect]="canCollect()" [disabled]="busy()||disabled()" (statusChanged)="updatePaymentStatus($event)" />}}
@if(posMode()){@for(receiptKey of [issued.id];track receiptKey){<app-bill-receipt [paymentVersion]="paymentVersion()" [scope]="scope()" [billId]="receiptKey" [totalMinor]="issued.totals.totalMinor" [billStatus]="issued.status" [disabled]="busy()||disabled()" />}}
@if(posMode()&&completed()){<p role="status">Order completed. Close the dining session separately when all orders are resolved.</p>}
@if(posMode()&&!completed()&&!issued.sessionId&&canComplete()&&issued.status==='paid'){
<section aria-label="Order settlement">
<h4>Complete order</h4>
@if(settlementError()){<p role="status">{{settlementError()}}</p>}
@if(settlementReview()){
<p>Confirm completion of this paid order? The dining session will stay open.</p>
<button type="button" class="book-primary" [disabled]="disabled()||busy()||settlementBusy()" (click)="completeOrder()">Confirm order completion</button>
<button type="button" [disabled]="settlementBusy()" (click)="settlementReview.set(false)">Back</button>
}@else{<button type="button" [disabled]="disabled()||busy()||settlementBusy()" (click)="settlementReview.set(true)">Review order completion</button>}
</section>}
<section aria-label="Bill audit history"><h4>Bill activity</h4>
@if(auditError()){<p role="alert" class="desk-alert is-error">{{auditError()}}</p>}
@if(audit();as page){@for(e of page.events;track e.version){<p><strong>{{e.eventType}}</strong> · Version {{e.version}}<br>{{e.occurredAt | date:'dd/MM/yyyy HH:mm:ss':'+0530'}} IST<br>Actor: {{e.actorId}}</p>}@empty{<p class="book-note">No events on this page.</p>}
<div class="book-actions"><button type="button" [disabled]="auditBusy() || disabled() || page.offset===0" (click)="loadAudit(page.offset-50)">Previous bill events</button><button type="button" [disabled]="auditBusy() || disabled() || !page.hasMore" (click)="loadAudit(page.offset+50)">Next bill events</button></div>
}
<div class="book-actions"><button type="button" [disabled]="auditBusy() || disabled()" (click)="loadAudit(0)">Load bill history</button></div>
@if(auditBusy()){<p role="status" class="book-note">Loading bill history…</p>}
</section>}
@if(busy()){<p role="status" class="book-note">Contacting billing service…</p>}
</section>`,changeDetection: ChangeDetectionStrategy.Eager,
styles:[`.checkout{background:var(--bg-elevated);border:1px solid var(--border-hairline);border-radius:var(--radius-lg);padding:14px;margin-top:12px;overflow-wrap:anywhere}.checkout h3,.checkout h4{margin:8px 0 4px}.bill-item{border-top:1px solid var(--border-hairline);padding:10px 0}.bill-item p{margin:4px 0}.checkout dl{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;margin:12px 0}.checkout dd{margin:0;text-align:right;font-variant-numeric:tabular-nums}.checkout button{min-height:44px;max-width:100%}.checkout{min-width:0;container-type:inline-size}.checkout dl{grid-template-columns:minmax(0,1fr) minmax(0,auto)}.checkout dd{overflow-wrap:anywhere}.payable-highlight{display:grid;gap:4px;padding:12px;border:1px solid var(--border-hairline);border-radius:var(--radius-md);background:var(--accent-tint);color:var(--accent-ink)}.payable-highlight strong{font-size:1.5rem;font-variant-numeric:tabular-nums}.checkout .book-actions{display:flex;flex-wrap:wrap;gap:8px}.checkout button:focus-visible{outline:2px solid var(--accent-primary);outline-offset:2px}@container(max-width:360px){.checkout .book-actions>*{flex:1 1 100%}.checkout button{white-space:normal}.checkout section[aria-label="Order settlement"] button{display:block;width:100%;margin-top:8px}}`]})
export class CheckoutComponent {
 readonly scope=input.required<OrderScope & {userId:string}>();
 readonly paymentVersion=signal(0);
 readonly orderId=input.required<string>();
 readonly version=input.required<number>();
 readonly disabled=input(false);
 readonly posMode=input(false);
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
 readonly lookupState=signal<'idle'|'loading'|'absent'|'found'|'error'>('idle');
 readonly lookupError=signal('');
 readonly mayPreview=computed(()=>this.canCheckout()&&(!this.posMode()||(this.lookupState()==='absent'&&this.kitchenReady())));
 readonly busy=signal(false);readonly blocked=signal(false);readonly error=signal('');
 readonly audit=signal<AuditPage|null>(null);readonly auditBusy=signal(false);readonly auditError=signal('');
 readonly review=signal(false);readonly preview=signal<Preview|null>(null);readonly bill=signal<Bill|null>(null);readonly attempt=signal<Attempt|null>(null);
 priceMode(mode:number|string){return mode===1||String(mode).toLowerCase()==='inclusive'?'GST inclusive':'GST exclusive';}
 private readonly http=inject(HttpClient);
 private readonly key=computed(()=>{const s=this.scope();return ['hos_bill_v1',s.userId,s.tenantId,s.outletId,this.orderId()].join(':');});
 private readonly base=environment.apiBaseUrl+'/tenants/current/billing';
 private headers(){const s=this.scope();return {'X-Tenant-Id':s.tenantId,'X-Outlet-Id':s.outletId};}
 private request(){return {orderId:this.orderId(),expectedOrderVersion:this.version(),itemDiscounts:[] as never[],billDiscount:null};}
 private read(key:string):Attempt|null {
  const raw=localStorage.getItem(key);if(!raw)return null;
  const a=JSON.parse(raw) as Attempt;
  if(!uuid.test(a.operationId)||!hash.test(a.previewFingerprint)||a.preview?.orderId!==this.orderId()||!Number.isSafeInteger(a.preview.expectedOrderVersion)||a.preview.expectedOrderVersion<0||!Array.isArray(a.preview.itemDiscounts)||a.preview.itemDiscounts.length||a.preview.billDiscount!==null||(a.billId!==undefined&&!uuid.test(a.billId)))throw Error('Invalid recovery');
  return a;
 }
 constructor(){effect(cleanup=>{const key=this.key();this.canCheckout();this.canCollect();this.canComplete();untracked(()=>{this.generation++;this.busy.set(false);this.auditBusy.set(false);this.settlementBusy.set(false);this.settlementReview.set(false);this.settlementError.set('');this.preview.set(null);this.bill.set(null);this.audit.set(null);this.auditError.set('');this.review.set(false);this.error.set('');this.blocked.set(false);this.attempt.set(null);this.lookupState.set('idle');this.lookupError.set('');try{this.attempt.set(this.read(key));}catch{this.blocked.set(true);this.error.set('Billing recovery storage unavailable or invalid. Issuance blocked.');}if(this.posMode()&&!this.attempt()&&!this.blocked())void this.discover();});cleanup(()=>{this.generation++;});});}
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
  if(!this.posMode()||this.attempt()||this.blocked()||this.busy()||this.lookupState()==='loading')return;
  const seq=this.generation,key=this.key(),id=this.orderId();this.lookupState.set('loading');this.lookupError.set('');
  try{
   const b=await firstValueFrom(this.http.get<Bill>(this.base+'/orders/'+encodeURIComponent(id)+'/bill',{headers:this.headers()}));
   if(seq!==this.generation||this.key()!==key)return;
   if(!this.validDiscovered(b,id))throw Error('Invalid issued bill');
   this.bill.set(b);this.preview.set(null);this.review.set(false);this.lookupState.set('found');
  }catch(e){if(seq===this.generation&&this.key()===key){
   if(e instanceof HttpErrorResponse&&e.status===404){this.lookupState.set('absent');}
   else{this.lookupState.set('error');this.lookupError.set('Existing bill could not be verified. Retry lookup before issuing.');}
  }}
 }
 private validDiscovered(b:Bill,id:string){return !!b&&uuid.test(b.id)&&(b.sessionId?uuid.test(b.sessionId)&&b.orderId===null&&Array.isArray(b.coverage)&&b.coverage.some(o=>o.orderId===id&&Number.isSafeInteger(o.version)&&o.version>=0):b.orderId===id&&b.orderVersion!==null&&Number.isSafeInteger(b.orderVersion)&&b.orderVersion>=0)&&b.currency==='INR'&&typeof b.billNumber==='string'&&!!b.billNumber.trim()&&['issued','partially_paid','paid'].includes(b.status)&&validTotals(b.totals)&&validLines(b.lines,b.totals);}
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
 updatePaymentStatus(status:string){const b=this.bill();if(b&&b.status!==status&&['issued','partially_paid','paid'].includes(status))this.bill.set({...b,status});}
 async completeOrder(){
  const b=this.bill();if(!b||b.sessionId||b.status!=='paid'||!this.canComplete()||this.completed()||!this.settlementReview()||this.disabled()||this.busy()||this.settlementBusy())return;
  const seq=this.generation,key=this.key(),id=this.orderId(),version=this.version();
  this.settlementBusy.set(true);this.settlementError.set('');
  try{
   const result=await firstValueFrom(this.http.post<{orderId:string;billId:string;orderVersion:number;status:string}>(this.base+'/orders/'+encodeURIComponent(id)+'/complete',{expectedVersion:version},{headers:this.headers()}).pipe(timeout(15000)));
   if(seq!==this.generation||this.key()!==key)return;
   if(!result||result.orderId!==id||result.billId!==b.id||result.orderVersion!==version+1||result.status!=='completed')throw Error('Unverified completion');
   this.settlementReview.set(false);this.orderCompleted.emit();
  }catch{if(seq===this.generation&&this.key()===key)this.settlementError.set('Completion could not be verified. Refresh the order or retry the same version. Do not collect payment again.');}
  finally{if(seq===this.generation)this.settlementBusy.set(false);}
 }
 async retrieve(){if(this.busy()||this.disabled())return;this.bill.set(null);this.audit.set(null);this.auditError.set('');if(this.posMode()&&!this.attempt()){await this.discover();return;}await this.issue();}
}
