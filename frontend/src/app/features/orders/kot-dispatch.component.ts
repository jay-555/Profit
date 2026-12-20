import { Component, computed, effect, inject, input, output, signal, DestroyRef, untracked, ChangeDetectionStrategy } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { OrderScope } from '../../core/models/order.models';
export interface KitchenTicket { id:string; stationId:string; stationName:string; status:string; version:number; }
interface Attempt { id:string; version:number; tickets?:KitchenTicket[]; }
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validTickets(value:unknown):value is KitchenTicket[]{
  return Array.isArray(value)&&value.length>0&&value.every(t=>t&&uuid.test(t.id)&&uuid.test(t.stationId)&&typeof t.stationName==='string'&&!!t.stationName.trim()&&['queued','preparing','ready','served'].includes(t.status)&&Number.isSafeInteger(t.version)&&t.version>=0)&&new Set(value.map(t=>t.id)).size===value.length&&new Set(value.map(t=>t.stationId)).size===value.length;
}
@Component({selector:'app-kot-dispatch',standalone:true,imports:[CurrencyPipe],changeDetection: ChangeDetectionStrategy.Eager,
template:`
<section class="order-line" [class.waiter-dispatch]="waiterMode()" aria-label="Kitchen dispatch" [attr.aria-busy]="busy()">
<h3>Kitchen dispatch</h3>
@if(error() && !(waiterMode() && alreadyDispatched())){<p role="alert" class="desk-alert is-error">{{error()}}</p>}
@if(waiterMode() && alreadyDispatched()){
  <p role="status" class="book-note">Kitchen dispatch already recorded for this order.</p>
}@else if(attempt()?.tickets;as tickets){
  <p role="status" class="desk-alert is-info">Kitchen dispatch recorded · {{tickets.length}} ticket(s).</p>
  @if(!waiterMode()){@for(t of tickets;track t.id){<p class="book-note">{{t.stationName}} · {{t.id.slice(0,8)}} · {{t.status}} (last dispatch response)</p>}}
  @else{<p class="book-note">Use Kitchen status above to verify current preparation progress.</p>}
}@else if(alreadyDispatched()&&(waiterMode()||!attempt())){
  <p role="status">Kitchen dispatch already recorded for this order.</p>
}@else if(waiterMode() && staleAttempt()){
  <p role="alert">The saved dispatch belongs to an older order revision. Verify kitchen status and refresh the order. Do not retry against changed items.</p>
}@else if(review()){
  <p class="desk-alert is-info">Send all confirmed items to their assigned kitchen stations? This action cannot be undone here.</p>
  @if(waiterMode() && itemCount()!==null && subtotal()!==null){<p class="dispatch-summary">{{itemCount()}} items · {{subtotal() | currency:'INR'}} subtotal (before taxes and discounts)</p>}
  <div class="book-actions">
    <button type="button" class="book-primary" [disabled]="busy() || disabled() || storageFailed()" (click)="send()">Confirm send to kitchen</button>
    <button type="button" [disabled]="busy()" (click)="review.set(false)">Back</button>
  </div>
}@else{
  <div class="book-actions">
    <p role="status">Saved and confirmed. Not sent to the kitchen.</p>
    <button type="button" class="book-primary" [disabled]="busy() || disabled() || storageFailed()" (click)="review.set(true)">{{attempt()?'Review and retry same dispatch':'Review and send'}}</button>
  </div>
}
@if(busy()){<p role="status" class="book-note">Sending to kitchen…</p>}
@else if(waiterMode() && disabled() && !alreadyDispatched() && !attempt()?.tickets){<p role="status" class="book-note">Dispatch unavailable. Refresh the order and kitchen status before sending.</p>}
@if(waiterMode() && error() && attempt() && !attempt()?.tickets && !alreadyDispatched()){<p class="book-note">Refresh kitchen status above to check whether the order was received. If not, retry the same dispatch.</p>}
</section>`,styles:[`
.waiter-dispatch .dispatch-summary{font-weight:600;overflow-wrap:anywhere}
.waiter-dispatch .book-actions{display:flex;flex-wrap:wrap;gap:8px}
.waiter-dispatch button{min-height:44px;white-space:normal;overflow-wrap:anywhere}
@media(max-width:600px){.waiter-dispatch .book-actions{flex-direction:column;align-items:stretch}.waiter-dispatch .book-actions button{width:100%;max-width:100%}}
`]})
export class KotDispatchComponent {
  readonly scope=input.required<OrderScope & {userId:string}>();
  readonly orderId=input.required<string>();
  readonly version=input.required<number>();
  readonly disabled=input(false);
  readonly alreadyDispatched=input(false);
  readonly waiterMode=input(false);
  readonly itemCount=input<number|null>(null);
  readonly subtotal=input<number|null>(null);
  /** Set by the order workspace after a one-tap Send to kitchen: dispatch as soon as the confirmed order is ready. */
  readonly autoSend=input(false);
  readonly autoSendStarted=output<void>();
  readonly dispatched=output<void>();
  readonly busy=signal(false);
  readonly review=signal(false);
  readonly error=signal('');
  readonly storageFailed=signal(false);
  readonly attempt=signal<Attempt|null>(null);
  readonly staleAttempt=computed(()=>{const a=this.attempt();return !!a&&!a.tickets&&a.version!==this.version();});
  private readonly http=inject(HttpClient);
  private destroyed=false;
  private readonly key=computed(()=>{const s=this.scope();return ['hos_kot_v1',s.userId,s.tenantId,s.outletId,this.orderId()].join(':');});
  constructor(){inject(DestroyRef).onDestroy(()=>{this.destroyed=true;});effect(()=>{const key=this.key();this.scope();untracked(()=>{
    this.review.set(false);this.error.set('');this.attempt.set(null);this.storageFailed.set(false);
    try{const raw=localStorage.getItem(key);if(raw){const a=JSON.parse(raw) as Attempt;if(!uuid.test(a.id)||!Number.isSafeInteger(a.version)||a.version<0||(a.tickets!==undefined&&!validTickets(a.tickets)))throw new Error('Invalid recovery');this.attempt.set(a);}}
    catch{this.storageFailed.set(true);this.error.set('Kitchen recovery storage unavailable or invalid. Dispatch blocked.');}
  });});}
  private readonly autoSender=effect(()=>{
    if(!this.autoSend()||this.busy()||this.disabled()||this.storageFailed()||this.alreadyDispatched()||this.attempt()?.tickets)return;
    untracked(()=>{this.autoSendStarted.emit();this.review.set(true);void this.send();});
  });
  async send(){
    if(this.busy()||this.disabled()||this.storageFailed()||(this.waiterMode()&&this.staleAttempt())||!this.review()||this.attempt()?.tickets||(this.alreadyDispatched()&&(this.waiterMode()||!this.attempt())))return;
    const key=this.key(),scope=this.scope(),orderId=this.orderId();
    const live=()=>!this.destroyed&&this.key()===key&&this.scope()===scope;
    let a=this.attempt();
    try{
      const raw=localStorage.getItem(key);
      if(raw){const saved=JSON.parse(raw) as Attempt;if(!uuid.test(saved.id)||!Number.isSafeInteger(saved.version)||saved.version<0||(saved.tickets!==undefined&&!validTickets(saved.tickets)))throw new Error('Invalid recovery');a=saved;}
      if(a?.tickets){this.attempt.set(a);this.review.set(false);return;}
      if(this.waiterMode()&&a&&a.version!==this.version()){this.attempt.set(a);this.review.set(false);return;}
      a=a??{id:crypto.randomUUID(),version:this.version()};
      if(!Number.isSafeInteger(a.version)||a.version<0)throw new Error('Invalid version');
      localStorage.setItem(key,JSON.stringify(a));
    }catch{this.storageFailed.set(true);this.error.set('Cannot persist dispatch recovery. No request sent.');return;}
    this.attempt.set(a);this.busy.set(true);this.review.set(false);this.error.set('');
    try{
      const tickets=await firstValueFrom(this.http.post<unknown>(environment.apiBaseUrl+'/tenants/current/kot/dispatch',{orderId,dispatchId:a.id,version:a.version},{headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}}).pipe(timeout(15000)));
      if(!validTickets(tickets))throw new Error('Invalid response');
      const completed={...a,tickets};
      // The API response is committed evidence even if persisting the receipt fails.
      // Keep the original retry key and request authoritative ticket refresh.
      try{localStorage.setItem(key,JSON.stringify(completed));}catch{if(live())this.storageFailed.set(true);}
      if(live()){this.attempt.set(completed);this.dispatched.emit();}
    }catch(e){if(live()){
      const info = extractApiErrorInfo(e);
      if (info.status === 409) {
        this.error.set(`${info.message} Do not create another dispatch ID.`);
        if(this.waiterMode())this.dispatched.emit();
      } else if (info.status === 0 || (info.status!==undefined && info.status>=500)) {
        this.error.set(`${info.message} Retry the same dispatch when available.`);
      } else if (e instanceof HttpErrorResponse) {
        this.error.set(info.message);
        if(this.waiterMode())this.dispatched.emit();
      } else {
        this.error.set('Dispatch outcome could not be verified. Retry the same dispatch.');
      }
    }}finally{this.busy.set(false);}
  }
}
