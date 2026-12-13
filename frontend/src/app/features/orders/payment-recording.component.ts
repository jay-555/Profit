import { Component, ChangeDetectionStrategy, computed, effect, ElementRef, DestroyRef, inject, input, output, signal, untracked } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { OrderScope } from '../../core/models/order.models';
import { PaymentPreferences } from '../../core/tenant/payment-preferences.service';

const methods=['cash','upi','debit_card','credit_card'] as const;
type Method=typeof methods[number];
const labels:Record<Method,string>={cash:'Cash',upi:'UPI',debit_card:'Debit card',credit_card:'Credit card'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const minor=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=100000000000;
interface Attempt {operationId:string;expectedVersion:number;method:Method;amountMinor:number;cashTenderedMinor:number|null;}
export interface Payment {id:string;billId:string;operationId:string;method:number;amountMinor:number;cashTenderedMinor:number|null;changeMinor:number;remainingMinor:number;resultingBillVersion:number;recordedBy:string;recordedAt:string;}
export interface Ledger {billId:string;currency:string;status:string;version:number;totalMinor:number;paidMinor:number;remainingMinor:number;payments:Payment[];}
export function parseTender(value:string):number|null {
 if(!/^\d{1,10}(\.\d{1,2})?$/.test(value))return null;
 const [whole,part='']=value.split('.');
 const result=Number(whole)*100+Number(part.padEnd(2,'0'));
 return minor(result)?result:null;
}
function validAttempt(a:Attempt):boolean{return !!a&&uuid.test(a.operationId)&&Number.isSafeInteger(a.expectedVersion)&&a.expectedVersion>=0&&methods.includes(a.method)&&minor(a.amountMinor)&&a.amountMinor>0&&(a.method==='cash'?minor(a.cashTenderedMinor)&&a.cashTenderedMinor>=a.amountMinor:a.cashTenderedMinor===null);}
function validPayment(p:Payment,id:string):boolean{return !!p&&uuid.test(p.id)&&p.billId===id&&uuid.test(p.operationId)&&Number.isInteger(p.method)&&p.method>=0&&p.method<4&&minor(p.amountMinor)&&p.amountMinor>0&&minor(p.changeMinor)&&minor(p.remainingMinor)&&Number.isSafeInteger(p.resultingBillVersion)&&p.resultingBillVersion>0&&uuid.test(p.recordedBy)&&typeof p.recordedAt==='string'&&Number.isFinite(Date.parse(p.recordedAt))&&(p.method===0?minor(p.cashTenderedMinor)&&p.cashTenderedMinor>=p.amountMinor&&p.changeMinor===p.cashTenderedMinor-p.amountMinor:p.cashTenderedMinor===null&&p.changeMinor===0);}
function matches(p:Payment,a:Attempt,id:string,actor:string):boolean{return validPayment(p,id)&&p.operationId===a.operationId&&p.recordedBy===actor&&p.method===methods.indexOf(a.method)&&p.amountMinor===a.amountMinor&&p.cashTenderedMinor===a.cashTenderedMinor&&p.resultingBillVersion===a.expectedVersion+1;}
export function validLedger(l:Ledger,id:string,total:number):boolean{return !!l&&l.billId===id&&l.currency==='INR'&&l.totalMinor===total&&minor(l.totalMinor)&&minor(l.paidMinor)&&minor(l.remainingMinor)&&l.paidMinor+l.remainingMinor===total&&Number.isSafeInteger(l.version)&&l.version>=0&&Array.isArray(l.payments)&&l.payments.length<=1000&&l.payments.every((p,i)=>validPayment(p,id)&&p.resultingBillVersion===i+1&&
 p.remainingMinor===(i===0?total:l.payments[i-1].remainingMinor)-p.amountMinor)&&l.version===l.payments.length&&new Set(l.payments.map(p=>p.operationId)).size===l.payments.length&&l.payments.reduce((sum,p)=>sum+p.amountMinor,0)===l.paidMinor&&((l.status==='issued'&&l.paidMinor===0&&!l.payments.length)||(l.status==='paid'&&l.remainingMinor===0&&l.paidMinor>0)||(l.status==='partially_paid'&&l.paidMinor>0&&l.remainingMinor>0));}

@Component({selector:'app-payment-recording',standalone:true,imports:[CurrencyPipe,DatePipe],changeDetection:ChangeDetectionStrategy.Eager,template:`
<section class="payment" aria-label="Payment recording" [attr.aria-busy]="busy()||loading()">
<h3>Payment recording</h3><p class="book-note">{{sessionBill()?'Record each payment separately.':'Full-balance manual payment only.'}} Verify external UPI or card success before recording. No payment gateway is connected.</p>
@if(error()){<p role="status" class="desk-alert is-info">{{error()}}</p>}
@if(loading()){<p role="status">Checking payment ledger and methods…</p>}
@if(ledger();as l){
<dl><dt>Bill status</dt><dd>{{l.status}}</dd><dt>Paid</dt><dd>{{l.paidMinor/100|currency:'INR'}}</dd></dl><div class="balance-highlight" role="status" aria-atomic="true"><span>Outstanding balance</span><strong>{{l.remainingMinor/100|currency:'INR'}}</strong></div>
@for(p of l.payments;track p.id){<article class="payment-history"><strong>{{methodLabel(p.method)}} · {{p.amountMinor/100|currency:'INR'}}</strong><p>{{p.recordedAt|date:'dd/MM/yyyy HH:mm':'+0530'}} IST</p>@if(p.cashTenderedMinor!==null){<p>Cash received {{p.cashTenderedMinor/100|currency:'INR'}} · Change {{p.changeMinor/100|currency:'INR'}}</p>}</article>}
}
@if(attempt()){<p role="status">A payment may already have been recorded. Do not collect again. Recover the same operation.</p><button type="button" [disabled]="busy()||loading()||disabled()||blocked()||accessDenied()||!canCollect()" (click)="submit()">Recover payment</button>}
@else if(eligible()){
 @if(sessionBill()){
  <label>Payment amount (?)<input class="desk-input" inputmode="decimal" autocomplete="off" [value]="portion()" [disabled]="review()||busy()||disabled()" (input)="portion.set($any($event.target).value); tender.set('')"/></label>
  @if(amount()>0){<p>Balance after payment {{(ledger()!.remainingMinor-amount())/100|currency:'INR'}}</p>}
  @else{<p role="status">Enter a positive amount up to the outstanding balance.</p>}
 }
 <fieldset><legend>Payment method</legend>@for(m of enabled();track m){<label class="payment-choice"><input type="radio" name="paymentMethod" [checked]="method()===m" [disabled]="review()||busy()||disabled()" (change)="choose(m)"/>{{labels[m]}}</label>}</fieldset>
 @if(method()==='cash'){<label>Cash received (₹)<input class="desk-input" inputmode="decimal" autocomplete="off" [value]="tender()" [disabled]="review()||busy()||disabled()" (input)="tender.set($any($event.target).value)"/></label><button type="button" [disabled]="review()||busy()||disabled()||!eligible()" (click)="exactCash()">Use exact amount</button>@if(change()!==null){<p role="status" aria-atomic="true">Change to return: <strong>{{change()!/100|currency:'INR'}}</strong></p>}}
 @else if(method()){<p>Confirm the external transaction succeeded before recording.</p>}
 @if(review()){<p role="status">Record {{labels[method()!]}} payment of {{amount()/100|currency:'INR'}}? @if(method()==='cash'){Cash received {{tender()}} INR; change {{change()!/100|currency:'INR'}}.} This does not release the table.</p><button data-payment-confirm class="book-primary" type="button" [disabled]="!valid()||busy()||disabled()" (click)="submit()">Confirm payment recording</button><button type="button" [disabled]="busy()" (click)="backFromReview()">Back</button>}
 @else{<button data-payment-review class="book-primary" type="button" [disabled]="!valid()||busy()||disabled()" (click)="beginReview()">Review payment</button>}
}
<button type="button" [disabled]="busy()||loading()||disabled()" (click)="refresh()">Refresh payment ledger</button>
</section>`,styles:[`.payment{border-top:1px solid var(--border-hairline);margin-top:12px;padding-top:12px;display:grid;gap:8px}.payment fieldset{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;border:1px solid var(--border-hairline);padding:8px}.payment-choice{display:flex;align-items:center;gap:6px;min-height:44px}.payment label{min-width:0}.payment input{max-width:100%}.payment button{min-height:44px}.payment-history{border-top:1px solid var(--border-hairline);padding:8px 0;overflow-wrap:anywhere}.payment{min-width:0;container-type:inline-size}.payment fieldset{min-width:0;box-sizing:border-box}.payment-choice{border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:8px;box-sizing:border-box;cursor:pointer;overflow-wrap:anywhere}.payment-choice:has(input:checked){background:var(--accent-tint);border-color:var(--accent-primary)}.payment-choice input{width:18px;height:18px;flex:none}.payment input[inputmode=decimal]{width:100%;box-sizing:border-box;font-size:16px}.balance-highlight{display:grid;gap:4px;padding:12px;border-radius:var(--radius-md);background:var(--accent-tint);color:var(--accent-ink)}.balance-highlight strong{font-size:1.5rem;font-variant-numeric:tabular-nums}.payment button{max-width:100%;white-space:normal}.payment button:focus-visible,.payment input:focus-visible{outline:2px solid var(--accent-primary);outline-offset:2px}@container(max-width:260px){.payment fieldset{grid-template-columns:minmax(0,1fr)}}`]})
export class PaymentRecordingComponent {
 readonly scope=input.required<OrderScope&{userId:string}>();
 readonly billId=input.required<string>();readonly totalMinor=input.required<number>();readonly disabled=input(false);readonly canCollect=input(false);
 readonly accessDenied=signal(false);
 readonly statusChanged=output<string>();
 readonly ledger=signal<Ledger|null>(null);readonly preferences=signal<PaymentPreferences|null>(null);
 readonly method=signal<Method|null>(null);readonly tender=signal('');readonly review=signal(false);
 readonly attempt=signal<Attempt|null>(null);readonly busy=signal(false);readonly loading=signal(false);readonly blocked=signal(false);readonly error=signal('');
 readonly labels=labels;
 private readonly http=inject(HttpClient);
 private readonly key=computed(()=>{const s=this.scope();return ['hos_payment_v1',s.userId,s.tenantId,s.outletId,this.billId()].join(':');});
 private readonly base=environment.apiBaseUrl+'/tenants/current';
 private generation=0;
 private readonly host:ElementRef<HTMLElement>=inject(ElementRef);
 private focusFrame:number|undefined;
 private focusButton(selector:string){if(this.focusFrame!==undefined)cancelAnimationFrame(this.focusFrame);this.focusFrame=requestAnimationFrame(()=>{this.focusFrame=undefined;const root:HTMLElement=this.host.nativeElement;const button=root.querySelector<HTMLButtonElement>(selector);if(button&&!button.disabled&&button.getClientRects().length)button.focus();});}
 beginReview(){if(!this.valid()||this.busy()||this.disabled())return;this.review.set(true);this.focusButton('[data-payment-confirm]');}
 backFromReview(){if(this.busy())return;this.review.set(false);this.focusButton('[data-payment-review]');}
 readonly enabled=computed(()=>{const p=this.preferences();return p?methods.filter((_,i)=>[p.cash,p.upi,p.debitCard,p.creditCard][i]):[];});
 readonly sessionBill=input(false);
 readonly ledgerVersion=output<number>();
 readonly portion=signal('');
 readonly amount=computed(()=>{
  const balance=this.ledger()?.remainingMinor??0;
  const value=this.sessionBill()?parseTender(this.portion()):balance;
  return value!==null&&value>0&&value<=balance?value:0;
 });
 readonly eligible=computed(()=>{const l=this.ledger();return this.canCollect()&&!this.accessDenied()&&!this.blocked()&&!this.loading()&&!!l&&(l.status==='issued'||(this.sessionBill()&&l.status==='partially_paid'))&&l.remainingMinor>0&&this.enabled().length>0;});
 readonly change=computed(()=>{const t=parseTender(this.tender()),l=this.ledger();return this.method()==='cash'&&t!==null&&l&&this.amount()>0&&t>=this.amount()?t-this.amount():null;});
 readonly valid=computed(()=>this.eligible()&&this.amount()>0&&this.method()!==null&&this.enabled().includes(this.method()!)&&(this.method()!=='cash'||this.change()!==null));
 exactCash(){const l=this.ledger();if(this.method()!=='cash'||!l||!this.eligible()||this.review()||this.busy()||this.disabled())return;this.tender.set((this.amount()/100).toFixed(2));}
 methodLabel(i:number){return labels[methods[i]];}
 choose(m:Method){if(!this.review()&&!this.busy()&&this.enabled().includes(m)){this.method.set(m);this.tender.set('');}}
 private headers(){const s=this.scope();return {'X-Tenant-Id':s.tenantId,'X-Outlet-Id':s.outletId};}
 private url(){return this.base+'/billing/bills/'+this.billId()+'/payments';}
 private read(key:string):Attempt|null{const raw=localStorage.getItem(key);if(!raw)return null;const a=JSON.parse(raw) as Attempt;if(!validAttempt(a))throw Error('Invalid recovery');return a;}
 constructor(){inject(DestroyRef).onDestroy(()=>{if(this.focusFrame!==undefined)cancelAnimationFrame(this.focusFrame);});effect(cleanup=>{const key=this.key();this.totalMinor();this.canCollect();untracked(()=>{this.generation++;this.ledger.set(null);this.preferences.set(null);this.method.set(null);this.tender.set('');this.review.set(false);this.busy.set(false);this.loading.set(false);this.blocked.set(false);this.accessDenied.set(false);this.error.set('');this.attempt.set(null);try{this.attempt.set(this.read(key));}catch{this.blocked.set(true);this.error.set('Payment recovery storage invalid or unavailable. Recording blocked.');}void this.refresh();});cleanup(()=>{this.generation++;});});}
 async refresh(){
  if(this.busy()||this.loading())return;
  const seq=++this.generation,key=this.key(),id=this.billId(),total=this.totalMinor(),headers=this.headers(),actor=this.scope().userId;
  this.loading.set(true);this.ledger.set(null);this.preferences.set(null);this.review.set(false);
  if(!this.blocked())this.error.set('');
  try{
   const l=await firstValueFrom(this.http.get<Ledger>(this.url(),{headers}).pipe(timeout(15000)));
   if(seq!==this.generation||key!==this.key())return;
   if(!validLedger(l,id,total))throw Error('Invalid ledger');
   this.ledger.set(l);this.statusChanged.emit(l.status);this.ledgerVersion.emit(l.version);
   this.portion.set((l.remainingMinor/100).toFixed(2));this.tender.set('');this.review.set(false);
   const a=this.attempt();
   if(a&&l.payments.some(p=>matches(p,a,id,actor))){localStorage.removeItem(key);this.attempt.set(null);}
   if((l.status==='issued'||(this.sessionBill()&&l.status==='partially_paid'))&&!this.blocked()&&this.canCollect()){
    const p=await firstValueFrom(this.http.get<PaymentPreferences>(this.base+'/payment-preferences/collection',{headers}).pipe(timeout(15000)));
    if(seq!==this.generation||key!==this.key())return;
    if(!p||![p.cash,p.upi,p.debitCard,p.creditCard].every(v=>typeof v==='boolean'))throw Error('Invalid preferences');
    this.preferences.set(p);this.accessDenied.set(false);if(!this.method()||!this.enabled().includes(this.method()!))this.method.set(null);
   }
  }catch(e){if(seq===this.generation&&key===this.key()){if(e instanceof HttpErrorResponse&&(e.status===401||e.status===403)){this.accessDenied.set(true);this.ledger.set(null);this.preferences.set(null);this.method.set(null);this.tender.set('');this.review.set(false);}this.error.set('Payment ledger or methods unavailable. Refresh before recording; do not collect again for an uncertain payment.');}}
  finally{if(seq===this.generation)this.loading.set(false);}
 }
 async submit(){
  if(!this.canCollect()||this.accessDenied()||this.busy()||this.loading()||this.disabled()||this.blocked())return;
  const key=this.key(),seq=this.generation,id=this.billId(),actor=this.scope().userId,headers=this.headers(),url=this.url();let a:Attempt|null;
  try{
   a=this.read(key);
   if(!a){const l=this.ledger(),m=this.method();if(!this.review()||!this.valid()||!l||!m)return;
    a={operationId:crypto.randomUUID(),expectedVersion:l.version,method:m,amountMinor:this.amount(),cashTenderedMinor:m==='cash'?parseTender(this.tender()):null};
    if(!validAttempt(a))return;localStorage.setItem(key,JSON.stringify(a));}
  }catch{this.blocked.set(true);this.error.set('Cannot save payment recovery. No request sent.');return;}
  this.attempt.set(a);this.busy.set(true);this.review.set(false);this.error.set('');
  try{
   const p=await firstValueFrom(this.http.post<Payment>(url,a,{headers}).pipe(timeout(15000)));
   if(!matches(p,a,id,actor))throw Error('Unverified payment');
   // Keep recovery until the authoritative ledger confirms it.
  }catch(e){if(seq===this.generation&&key===this.key()){if(e instanceof HttpErrorResponse&&(e.status===401||e.status===403)){this.accessDenied.set(true);this.ledger.set(null);this.preferences.set(null);this.method.set(null);this.tender.set('');this.review.set(false);}this.error.set('Payment outcome uncertain. Recover the same payment; do not collect again.');}}
  finally{if(seq===this.generation&&key===this.key()){this.busy.set(false);await this.refresh();}}
 }
}
