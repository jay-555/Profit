import { Component, ChangeDetectionStrategy, computed, effect, inject, input, output, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { timeout } from 'rxjs';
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
 @for(t of rows;track t.id){<p class="book-note">{{t.stationName}} · {{labels[t.status]}} · {{t.id.slice(0,8)}}</p>}}
}
<button type="button" [disabled]="loading()" (click)="retry.update(n=>n+1)">Refresh kitchen status</button>
</section>`,styles:[`:host button{min-height:44px;white-space:normal}`]})
export class OrderKitchenStatusComponent {
 readonly scope=input.required<OrderScope & {userId:string}>();
 readonly orderId=input.required<string>();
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
