import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { Component, computed, effect, inject, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, forkJoin, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { OrderWorkspaceStore } from '../orders/order-workspace.store';
import { KitchenTicket, validTickets } from '../orders/kot-dispatch.component';
type Status='queued'|'preparing'|'ready'|'served';
type Line={id:string;itemName:string;variantName:string|null;quantity:number;notes:string|null;modifiers:{groupName:string;optionName:string}[]};
type Detail={ticket:KitchenTicket;orderId:string;sessionId:string;lines:Line[]};
type Page={tickets:KitchenTicket[];hasMore:boolean;offset:number;limit:number};
@Component({standalone:true,providers:[OrderWorkspaceStore,LiveTablesRealtimeService],template:`
<section class="book-page">
<header class="book-bar">
  <div>
    <p class="book-kicker">OPERATIONS · KITCHEN</p>
    <h1 class="book-title">Kitchen display</h1>
    <p class="book-note">Selected outlet · preparation queue</p>
  </div>
  <div class="book-actions">
    <span class="sa-pill" [class.is-active]="realtime.state()==='subscribed'" role="status">Live connection: {{realtime.state()}} · periodic refresh every 30 seconds</span>
    <button type="button" class="book-primary" [disabled]="busy() || loading() || !scope()" (click)="refresh()">Refresh kitchen</button>
  </div>
</header>
@if(!scope()){<p role="status" class="book-empty">Select an outlet assigned to you.</p>}
@else{
<div class="desk-panel kds-toolbar">
  <div class="book-filters">
    <label>Kitchen station <select class="desk-input" [value]="station()" [disabled]="busy()" (change)="station.set($any($event.target).value)"><option value="">All stations on this page</option>@for(s of stations();track s.id){<option [value]="s.id">{{s.name}}</option>}</select></label>
  </div>
  <div class="book-actions">
    <button type="button" [disabled]="busy()" (click)="history.set(!history());refresh()">{{history()?'Show active tickets':'Show served history'}}</button>
  </div>
</div>
@if(error()){<p role="alert" class="desk-alert is-error">{{error()}}</p>}
@if(loading()){<p role="status" class="book-note">Loading kitchen tickets…</p>}
@if(!loading() && !error()){
<div class="kds-grid">
@for(lane of lanes();track lane){
<section class="book-card kds-lane" [attr.aria-label]="lane"><h2 class="kds-lane-title">{{lane}} · {{visible(lane).length}}</h2>
@for(d of visible(lane);track d.ticket.id){
<article class="kds-ticket" [attr.data-status]="lane"><h3>Ticket {{d.ticket.id.slice(0,8)}}</h3><p class="book-note">{{d.ticket.stationName}} · Order {{d.orderId.slice(0,8)}}</p><p class="book-note">Session {{d.sessionId.slice(0,8)}}</p>
@for(i of d.lines;track i.id){<div class="kds-line"><strong>{{i.quantity}} × {{i.itemName}}</strong>@if(i.variantName){<p>{{i.variantName}}</p>}@for(m of i.modifiers;track $index){<p>{{m.groupName}}: {{m.optionName}}</p>}@if(i.notes){<p class="kds-note">Instructions: {{i.notes}}</p>}</div>}
@if(lane!=='served' && permissions.hasPermission('kot:update_status')){<div class="book-actions kds-ticket-action"><button class="book-primary" type="button" [disabled]="busy() || loading()" (click)="transition(d)">{{lane==='queued'?'Start preparation':lane==='preparing'?'Mark ready':'Mark served'}}</button></div>}
</article>
}@empty{<p class="book-empty">No tickets on this page.</p>}
<div class="book-actions"><button type="button" [disabled]="busy() || offsets()[lane]===0" (click)="page(lane,-1)">Previous</button><button type="button" [disabled]="busy() || !more()[lane]" (click)="page(lane,1)">Next</button></div>
</section>
}
</div>}
}
</section>`,changeDetection: ChangeDetectionStrategy.Eager,
styles:[`
.kds-toolbar{flex-direction:row;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;padding:14px 16px}.kds-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.kds-lane{padding:16px;min-width:0}.kds-lane-title{text-transform:capitalize;margin:0 0 8px;font-size:1.05rem}.kds-ticket{background:var(--bg-elevated);border:1px solid var(--border-hairline);border-top:4px solid #d97706;border-radius:var(--radius-md);padding:12px;margin:10px 0;overflow-wrap:anywhere}.kds-ticket h3{margin:0 0 4px;font-size:1rem}.kds-ticket[data-status=preparing]{border-top-color:#2563eb}.kds-ticket[data-status=ready]{border-top-color:#15803d}.kds-line{border-top:1px solid var(--border-hairline);padding:8px 0;margin-top:6px}.kds-line p{margin:2px 0}.kds-note{font-weight:600;color:var(--accent-ink)}.kds-ticket-action{margin-top:10px}.kds-ticket-action button{min-height:44px;width:100%}@media(max-width:900px){.kds-grid{grid-template-columns:1fr}}
`]})
export class KitchenComponent{
 readonly realtime=inject(LiveTablesRealtimeService);
 private readonly dirty=signal(false);
 private readonly store=inject(OrderWorkspaceStore);
 private readonly http=inject(HttpClient);
 readonly scope=this.store.scope;
 readonly permissions = inject(PermissionService);
 readonly station=signal('');
 readonly history=signal(false);
 readonly lanes=computed<Status[]>(()=>this.history()?['served']:['queued','preparing','ready']);
 readonly rows=signal<Detail[]>([]);
 readonly loading=signal(false);
 readonly busy=signal(false);
 readonly error=signal('');
 readonly offsets=signal<Record<Status,number>>({queued:0,preparing:0,ready:0,served:0});
 readonly more=signal<Partial<Record<Status,boolean>>>({});
 readonly stations=computed(()=>Array.from(new Map(this.rows().map(d=>[d.ticket.stationId,{id:d.ticket.stationId,name:d.ticket.stationName}])).values()));
 private generation=0;
 private readonly base=environment.apiBaseUrl+'/tenants/current/kot/tickets';
 constructor(){
  effect(cleanup=>{const s=this.scope();untracked(()=>{this.rows.set([]);this.station.set('');this.offsets.set({queued:0,preparing:0,ready:0,served:0});this.error.set('');this.loading.set(false);this.dirty.set(!!s);});
   if(!s)return;
   const invalidate=()=>{if(this.scope()===s)this.dirty.set(true);};
   const stop=this.realtime.connect(s.tenantId,s.outletId,s.userId,()=>{},undefined,invalidate);
   const timer=setInterval(invalidate,30000);
   cleanup(()=>{++this.generation;stop();clearInterval(timer);});
  });
  effect(()=>{if(this.dirty()&&!this.busy()&&!this.loading()&&this.scope()&&!this.error()){untracked(()=>{this.dirty.set(false);void this.refresh();});}});
 }
 visible(lane:Status){return this.rows().filter(d=>d.ticket.status===lane&&(!this.station()||d.ticket.stationId===this.station()));}
 private headers(s:NonNullable<ReturnType<typeof this.scope>>){return {'X-Tenant-Id':s.tenantId,'X-Outlet-Id':s.outletId};}
 async page(lane:Status,delta:number){if(this.busy()||this.loading()||(delta>0&&!this.more()[lane]))return;this.offsets.update(o=>({...o,[lane]:Math.max(0,o[lane]+delta*20)}));await this.refresh();}
 async refresh(){
  const s=this.scope();if(!s||this.busy())return;
  const seq=++this.generation,headers=this.headers(s),lanes=this.lanes(),offsets=this.offsets();
  this.dirty.set(false);this.loading.set(true);this.error.set('');this.rows.set([]);
  try{
   const pages=await firstValueFrom(forkJoin(lanes.map(status=>this.http.get<Page>(this.base,{headers,params:{status,offset:offsets[status],limit:20}}))).pipe(timeout(15000)));
   if(seq!==this.generation||this.scope()!==s)return;
   if(pages.some((p,i)=>!Array.isArray(p.tickets)||p.tickets.length>20||(p.tickets.length>0&&!p.tickets.every(t=>validTickets([t])))||p.tickets.some(t=>t.status!==lanes[i])||p.offset!==offsets[lanes[i]]||p.limit!==20||typeof p.hasMore!=='boolean'))throw new Error('Invalid queue');
   const tickets=pages.flatMap(p=>p.tickets);
   const details=tickets.length?await firstValueFrom(forkJoin(tickets.map(t=>this.http.get<Detail>(this.base+'/'+t.id,{headers}))).pipe(timeout(15000))):[];
   if(seq!==this.generation||this.scope()!==s)return;
   if(details.some((d,i)=>!validTickets([d.ticket])||d.ticket.id!==tickets[i].id||d.ticket.status!==tickets[i].status||d.ticket.version!==tickets[i].version||!Array.isArray(d.lines)||!d.lines.length||d.lines.some(l=>typeof l.itemName!=='string'||!Number.isInteger(l.quantity)||l.quantity<1||!Array.isArray(l.modifiers))))throw new Error('Queue changed');
   this.rows.set(details);this.more.set(Object.fromEntries(lanes.map((l,i)=>[l,pages[i].hasMore])));
   if(!this.stations().some(x=>x.id===this.station()))this.station.set('');
  }catch(e){if(seq===this.generation&&this.scope()===s)this.error.set(this.message(e));}
  finally{if(seq===this.generation)this.loading.set(false);}
 }
 private message(e: unknown): string {
  const info = extractApiErrorInfo(e);
  if (info.status === 0) {
    return 'Unable to reach kitchen service. Check connection and refresh before retrying.';
  }
  if (e instanceof HttpErrorResponse) {
    return info.message;
  }
  return 'Kitchen data could not be verified. Refresh before retrying.';
 }
 async transition(d:Detail){
  if (!this.permissions.hasPermission('kot:update_status')) return;
  const s=this.scope(),action=({queued:'start',preparing:'ready',ready:'serve'} as Record<string,string>)[d.ticket.status];
  if(!s||!action||this.busy()||this.loading()||!this.rows().includes(d))return;
  this.busy.set(true);this.error.set('');let failure='';
  try{const t=await firstValueFrom(this.http.post<unknown>(this.base+'/'+d.ticket.id+'/'+action,{version:d.ticket.version},{headers:this.headers(s)}).pipe(timeout(15000)));if(!validTickets([t])||(t as KitchenTicket).id!==d.ticket.id||(t as KitchenTicket).version!==d.ticket.version+1||(t as KitchenTicket).status!==({start:'preparing',ready:'ready',serve:'served'} as Record<string,string>)[action])throw new Error('Invalid transition');}
  catch(e){failure=this.message(e);}
  finally{this.busy.set(false);}
  if(this.scope()!==s){void this.refresh();return;}
  if(failure){this.error.set(failure);return;}
  await this.refresh();
 }
}
