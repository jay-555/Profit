import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { OrderScope } from '../../core/models/order.models';

interface Totals { subtotalMinor:number; discountMinor:number; serviceMinor:number; taxableMinor:number; taxMinor:number; roundingMinor:number; totalMinor:number; }
interface Preview { orderId:string; orderVersion:number; currency:string; previewFingerprint:string; totals:Totals; }
interface Bill { id:string; orderId:string; orderVersion:number; billNumber:string; currency:string; status:string; totals:Totals; }
interface Attempt { operationId:string; preview:{orderId:string;expectedOrderVersion:number;itemDiscounts:never[];billDiscount:null};previewFingerprint:string;billId?:string; }
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash=/^[0-9a-f]{64}$/;
function validTotals(t:Totals):boolean {
 return !!t && [t.subtotalMinor,t.discountMinor,t.serviceMinor,t.taxableMinor,t.taxMinor,t.totalMinor].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=100000000000)
 && Number.isSafeInteger(t.roundingMinor)&&t.roundingMinor>=-49&&t.roundingMinor<=50&&t.discountMinor<=t.subtotalMinor&&t.totalMinor===t.taxableMinor+t.taxMinor+t.roundingMinor;
}
@Component({selector:'app-checkout',standalone:true,imports:[CurrencyPipe],template:`
<section class="checkout" aria-label="Checkout workspace" [attr.aria-busy]="busy()">
<h3>Checkout</h3>
<p>All kitchen tickets must be served before billing. Payment is not collected here.</p>
@if(error()){<p role="alert">{{error()}}</p>}
@if(bill();as b){<h4>{{b.billNumber}}</h4><p role="status">Bill {{b.status}}</p><strong>{{b.totals.totalMinor/100 | currency:'INR'}}</strong><button type="button" [disabled]="busy() || disabled()" (click)="retrieve()">Refresh issued bill</button>}
@else if(attempt()){<p role="status">A bill issuance may already exist. Recover the same request; do not create another.</p><button type="button" [disabled]="busy() || disabled() || blocked()" (click)="issue()">Recover issued bill</button>}
@else if(preview();as p){
<dl><dt>Subtotal</dt><dd>{{p.totals.subtotalMinor/100 | currency:'INR'}}</dd><dt>Discount</dt><dd>{{p.totals.discountMinor/100 | currency:'INR'}}</dd><dt>Service charge</dt><dd>{{p.totals.serviceMinor/100 | currency:'INR'}}</dd><dt>GST</dt><dd>{{p.totals.taxMinor/100 | currency:'INR'}}</dd><dt>Round-off</dt><dd>{{p.totals.roundingMinor/100 | currency:'INR'}}</dd><dt>Total payable</dt><dd><strong>{{p.totals.totalMinor/100 | currency:'INR'}}</strong></dd></dl>
@if(review()){<p>Issue this bill? The invoice number and financial snapshot will be recorded.</p><button type="button" [disabled]="busy() || disabled() || blocked() || p.orderVersion!==version()" (click)="issue()">Confirm bill issuance</button><button type="button" [disabled]="busy()" (click)="review.set(false)">Back</button>}
@else{<button type="button" [disabled]="busy() || disabled() || blocked() || p.orderVersion!==version()" (click)="review.set(true)">Review bill issuance</button><button type="button" [disabled]="busy() || disabled()" (click)="loadPreview()">Refresh bill preview</button>}
}@else{<button type="button" [disabled]="busy() || disabled() || blocked()" (click)="loadPreview()">Preview bill</button>}
@if(busy()){<p role="status">Contacting billing service…</p>}
</section>`,styles:[`.checkout{border:1px solid var(--border,#d1d5db);border-radius:12px;padding:12px;margin-top:12px;overflow-wrap:anywhere}.checkout dl{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;margin:12px 0}.checkout dd{margin:0;text-align:right}.checkout button{margin:4px 4px 4px 0;min-height:44px;max-width:100%}`]})
export class CheckoutComponent {
 readonly scope=input.required<OrderScope & {userId:string}>();
 readonly orderId=input.required<string>();
 readonly version=input.required<number>();
 readonly disabled=input(false);
 readonly busy=signal(false);readonly blocked=signal(false);readonly error=signal('');
 readonly review=signal(false);readonly preview=signal<Preview|null>(null);readonly bill=signal<Bill|null>(null);readonly attempt=signal<Attempt|null>(null);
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
 constructor(){effect(()=>{const key=this.key();untracked(()=>{this.preview.set(null);this.bill.set(null);this.review.set(false);this.error.set('');this.blocked.set(false);this.attempt.set(null);try{this.attempt.set(this.read(key));}catch{this.blocked.set(true);this.error.set('Billing recovery storage unavailable or invalid. Issuance blocked.');}});});}
 private message(e:unknown){const status=e instanceof HttpErrorResponse?e.status:0;return status===409?'Checkout conflict. Review order and kitchen status. If issuance was attempted, recover the same request.':status===503?'Billing is unavailable or not enabled.':status===401||status===403?'Billing access denied.':'Billing response could not be verified.';}
 async loadPreview(){
  if(this.busy()||this.disabled()||this.blocked()||this.attempt())return;
  const key=this.key(),request=this.request();this.busy.set(true);this.error.set('');this.preview.set(null);this.review.set(false);
  try{const p=await firstValueFrom(this.http.post<Preview>(this.base+'/preview',request,{headers:this.headers()}));
   if(this.key()!==key||this.version()!==request.expectedOrderVersion)return;
   if(!p||p.orderId!==request.orderId||p.orderVersion!==request.expectedOrderVersion||p.currency!=='INR'||!hash.test(p.previewFingerprint)||!validTotals(p.totals))throw Error('Invalid preview');
   this.preview.set(p);
  }catch(e){if(this.key()===key)this.error.set(this.message(e));}finally{this.busy.set(false);}
 }
 private validBill(b:Bill,a:Attempt){return !!b&&uuid.test(b.id)&&b.orderId===a.preview.orderId&&b.orderVersion===a.preview.expectedOrderVersion&&b.currency==='INR'&&typeof b.billNumber==='string'&&!!b.billNumber.trim()&&['issued','partially_paid','paid'].includes(b.status)&&validTotals(b.totals)&&(!a.billId||a.billId===b.id);}
 async issue(){
  if(this.busy()||this.disabled()||this.blocked()||this.bill())return;
  const key=this.key();let a:Attempt|null;
  try{a=this.read(key);if(!a){const p=this.preview();if(!this.review()||!p||p.orderVersion!==this.version())return;a={operationId:crypto.randomUUID(),preview:this.request(),previewFingerprint:p.previewFingerprint};localStorage.setItem(key,JSON.stringify(a));}}
  catch{this.blocked.set(true);this.error.set('Cannot persist billing recovery. No request sent.');return;}
  this.attempt.set(a);this.busy.set(true);this.error.set('');this.review.set(false);
  try{const b=await firstValueFrom(a.billId?this.http.get<Bill>(this.base+'/bills/'+a.billId,{headers:this.headers()}):this.http.post<Bill>(this.base+'/bills',{operationId:a.operationId,preview:a.preview,previewFingerprint:a.previewFingerprint},{headers:this.headers()}));
   if(!this.validBill(b,a))throw Error('Invalid bill');
   const saved={...a,billId:b.id};localStorage.setItem(key,JSON.stringify(saved));
   if(this.key()===key){this.attempt.set(saved);this.bill.set(b);this.preview.set(null);}
  }catch(e){if(this.key()===key)this.error.set(this.message(e));}finally{this.busy.set(false);}
 }
 async retrieve(){if(this.busy()||this.disabled())return;this.bill.set(null);await this.issue();}
}
