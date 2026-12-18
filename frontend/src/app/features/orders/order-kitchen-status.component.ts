import { Component, ChangeDetectionStrategy, computed, effect, inject, input, output, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { OrderScope } from '../../core/models/order.models';
import { KitchenTicket, validTickets } from './kot-dispatch.component';

@Component({selector:'app-order-kitchen-status',standalone:true,changeDetection:ChangeDetectionStrategy.Eager,template:`
<section class="order-line" aria-label="Order kitchen status" [attr.aria-busy]="loading()">
<h3>Kitchen status</h3>
@if(loading()){<p role="status">Checking kitchen tickets…</p>}
@else if(error()){<p role="status">{{error()}}</p>}
@else if(tickets();as rows){
 @if(!rows.length){<p>No kitchen tickets recorded for this order.</p>}
 @else{<p role="status">{{served()}} of {{rows.length}} tickets served</p>
 @for(t of rows;track t.id){
   <div class="ticket">
     <span>{{t.stationName}} · {{labels[t.status]}} · {{t.id.slice(0,8)}}</span>
     @if(canUpdate() && steps[t.status]; as step){
       <button class="book-primary" type="button" [disabled]="!!updating()" (click)="advance(t)">
         {{updating()===t.id ? 'Updating…' : step.label}}
       </button>
     }
   </div>
 }}
}
@if(notice()){<p role="alert" class="desk-alert is-error">{{notice()}}</p>}
<button type="button" [disabled]="loading() || !!updating()" (click)="retry.update(n=>n+1)">Refresh kitchen status</button>
</section>`,styles:[`
.ticket {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.6rem;padding:.75rem 0;border-top:1px solid var(--border-strong)}
.ticket button {min-height:44px;flex:1 1 auto}
:host button{min-height:44px;white-space:normal}
`]})
export class OrderKitchenStatusComponent {
 readonly scope=input.required<OrderScope & {userId:string}>();
 readonly orderId=input.required<string>();
 readonly canUpdate=input(false);
 readonly updating=signal('');
 readonly notice=signal('');
 readonly steps: Record<string,{action:string;label:string}> = {
   queued:{action:'start',label:'Start preparation'},
   preparing:{action:'ready',label:'Mark ready'},
   ready:{action:'serve',label:'Mark served'}
 };
 async advance(ticket:KitchenTicket) {
   const step=this.steps[ticket.status];
   if(!this.canUpdate() || !step || this.updating() || this.loading() || !this.tickets()?.includes(ticket))return;
   const scope=this.scope(), order=this.orderId();
   this.updating.set(ticket.id);
   this.notice.set('');
   try {
     await firstValueFrom(this.http.post(
       environment.apiBaseUrl+'/tenants/current/kot/tickets/'+ticket.id+'/'+step.action,
       {version:ticket.version},
       {headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}}
     ).pipe(timeout(15000)));
   } catch {
     if(this.scope()===scope && this.orderId()===order)
       this.notice.set('Could not confirm the kitchen update. Check the latest ticket status before trying again.');
   } finally {
     this.updating.set('');
     this.retry.update(n=>n+1);
   }
 }
 readonly revision=input(0);
 readonly verified=output<boolean>();
 readonly checked=output<boolean>();
 readonly allServed=output<boolean>();
 readonly retry=signal(0);
 readonly tickets=signal<KitchenTicket[]|null>(null);
 readonly loading=signal(false);
 readonly error=signal('');
 readonly served=computed(()=>this.tickets()?.filter(t=>t.status==='served').length??0);
 readonly labels:Record<string,string>={queued:'Queued',preparing:'Preparing',ready:'Ready',served:'Served'};
 private readonly http=inject(HttpClient);
 constructor(){
  effect(cleanup=>{
   const s=this.scope(),id=this.orderId();this.revision();this.retry();
   this.loading.set(true);this.tickets.set(null);this.error.set('');this.checked.emit(false);this.verified.emit(false);this.allServed.emit(false);
   const sub=this.http.get<unknown>(environment.apiBaseUrl+'/tenants/current/kot/orders/'+encodeURIComponent(id)+'/tickets',{headers:{'X-Tenant-Id':s.tenantId,'X-Outlet-Id':s.outletId}}).pipe(timeout(15000)).subscribe({
    next:value=>{this.loading.set(false);if(Array.isArray(value)&&(value.length===0||validTickets(value))){this.tickets.set(value as KitchenTicket[]);this.verified.emit(value.length>0);this.allServed.emit(value.length>0&&value.every(t=>t.status==='served'));this.checked.emit(true);}else this.error.set('Kitchen status could not be verified. Refresh before continuing.');},
    error:()=>{this.loading.set(false);this.error.set('Kitchen status unavailable. Refresh when the service is available.');}
   });
   cleanup(()=>sub.unsubscribe());
  });
 }
}
