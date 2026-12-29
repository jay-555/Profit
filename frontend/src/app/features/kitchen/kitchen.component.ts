import { PageStateComponent } from '../../shared/ui/page-state.component';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { Component, DestroyRef, computed, effect, inject, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, forkJoin, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { KotReprintComponent } from './kot-reprint.component';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { KitchenTicket, validTickets } from '../orders/kot-dispatch.component';
import { elapsedLabel } from '../live-tables/session-summary';
type Status='queued'|'preparing'|'ready'|'served';
export const KITCHEN_LANE_LABELS:Record<Status,string>={queued:'New',preparing:'Cooking',ready:'Ready',served:'Served'};
type Line={id:string;itemName:string;variantName:string|null;quantity:number;notes:string|null;modifiers:{groupName:string;optionName:string}[];cancelledQuantity?:number};
export type KitchenDetail={ticket:KitchenTicket;orderId:string;sessionId:string;lines:Line[];placeLabel?:string|null;kotNumber:number;sentAt:string;guestQr?:boolean};
/** Table name or takeaway token, in the words staff use on the KOT slip. */
export function kitchenPlaceHeading(placeLabel:string|null|undefined):string{
  const raw=(placeLabel??'').trim();
  if(!raw)return '';
  const token=/^(?:takeaway|token)\s+(\S.*)$/i.exec(raw);
  if(token)return 'Token '+token[1].trim();
  const delivery=/^delivery\s+(\S.*)$/i.exec(raw);
  if(delivery)return 'Delivery '+delivery[1].trim();
  if(/^table\s+/i.test(raw)||raw.toLowerCase()==='dine-in')return raw.replace(/^table/i,'Table');
  return 'Table '+raw;
}
export function kitchenCardTitle(kotNumber:number,placeLabel:string|null|undefined,guestQr=false):string{
  const place=kitchenPlaceHeading(placeLabel);
  return [`KOT #${kotNumber}`,place,guestQr?'QR':''].filter(Boolean).join(' · ');
}
type Page={tickets:KitchenTicket[];hasMore:boolean;offset:number;limit:number};
@Component({
 standalone: true,
 imports: [OperationsHeaderComponent, KotReprintComponent, PageStateComponent, DatePipe],
 providers: [LiveTablesRealtimeService],
 templateUrl: './kitchen.component.html',
 styleUrl: './kitchen.component.css',
 changeDetection: ChangeDetectionStrategy.OnPush
})
export class KitchenComponent {
 readonly realtime=inject(LiveTablesRealtimeService);
 private readonly dirty=signal(false);
 private readonly tenant = inject(TenantService);
 private readonly outlets = inject(OutletSelectionService);
 private readonly auth = inject(AuthService);
 private readonly http=inject(HttpClient);
 readonly scope = computed(() => {
   const tenantId = this.tenant.activeTenantId();
   const outlet = this.outlets.selected();
   const userId = this.auth.user()?.id;
   if (!tenantId || !outlet?.isActive || outlet.tenantId !== tenantId || !userId ||
       !this.permissions.hasPermission('kot:read')) return null;
   return {
     tenantId, outletId: outlet.id, name: outlet.name, userId,
     accessRevision: this.tenant.accessRevision(), selectionRevision: this.outlets.selectionRevision()
   };
 });
 readonly permissions = inject(PermissionService);
 readonly station=signal('');
 readonly history=signal(false);
 readonly focusLane = signal<Status | null>(null);
 readonly displayedLanes = computed(() => {
   const focus = this.focusLane();
   return this.history() || !focus ? this.lanes() : this.lanes().filter(lane => lane === focus);
 });
 readonly lanes=computed<Status[]>(()=>this.history()?['served']:['queued','preparing','ready']);
 readonly rows=signal<KitchenDetail[]>([]);
 private readonly clock=signal(Date.now());
 private readonly clockTimer=setInterval(()=>this.clock.set(Date.now()),30000);
 readonly loading=signal(false);
 readonly busy=signal(false);
 readonly error=signal('');
 readonly offsets=signal<Record<Status,number>>({queued:0,preparing:0,ready:0,served:0});
 readonly more=signal<Partial<Record<Status,boolean>>>({});
 readonly stations = signal<{id: string; name: string}[]>([]);
 changeStation(id: string) {
   if (this.busy() || this.loading() || (id && !this.stations().some(s => s.id === id))) return;
   this.station.set(id);
   this.rows.set([]);
   this.offsets.set({queued:0, preparing:0, ready:0, served:0});
   void this.refresh();
 }
 toggleHistory() {
   if (this.busy() || this.loading()) return;
   this.history.update(value => !value);
   this.rows.set([]);
   void this.refresh();
 }
 private generation=0;
 private readonly base=environment.apiBaseUrl+'/tenants/current/kot/tickets';
 constructor(){
  inject(DestroyRef).onDestroy(()=>clearInterval(this.clockTimer));
  effect(cleanup=>{const s=this.scope();untracked(()=>{this.rows.set([]);this.station.set('');this.stations.set([]);this.history.set(false);this.focusLane.set(null);this.more.set({});this.offsets.set({queued:0,preparing:0,ready:0,served:0});this.error.set('');this.loading.set(false);this.dirty.set(!!s);});
   if(!s)return;
   const invalidate=()=>{if(this.scope()===s)this.dirty.set(true);};
   const stop=this.realtime.connect(s.tenantId,s.outletId,s.userId,()=>{},undefined,invalidate);
   cleanup(()=>{++this.generation;stop();});
  });
  effect(()=>{if(this.dirty()&&!this.busy()&&!this.loading()&&this.scope()){untracked(()=>{this.dirty.set(false);void this.refresh();});}});
 }
 laneLabel(lane:Status):string{return KITCHEN_LANE_LABELS[lane];}
 visible(lane:Status){return this.rows().filter(d=>d.ticket.status===lane&&(!this.station()||d.ticket.stationId===this.station()));}
 cardTitle(d:KitchenDetail){return kitchenCardTitle(d.kotNumber,d.placeLabel,d.guestQr===true);}
 waitingLabel(d:KitchenDetail){return elapsedLabel(d.sentAt,this.clock());}
 private headers(s:NonNullable<ReturnType<typeof this.scope>>){return {'X-Tenant-Id':s.tenantId,'X-Outlet-Id':s.outletId};}
 async page(lane:Status,delta:number){if(this.busy()||this.loading()||(delta>0&&!this.more()[lane]))return;this.rows.set([]);this.offsets.update(o=>({...o,[lane]:Math.max(0,o[lane]+delta*20)}));await this.refresh();}
 async refresh(){
  const s=this.scope();if(!s||this.busy())return;
  const seq=++this.generation,headers=this.headers(s),lanes=this.lanes(),offsets=this.offsets(),stationId=this.station();
  this.dirty.set(false);this.loading.set(true);this.error.set('');
  try{
   const pages=await firstValueFrom(forkJoin(lanes.map(status=>this.http.get<Page>(this.base,{headers,params:{status,offset:offsets[status],limit:20,...(stationId ? {stationId} : {})}}))).pipe(timeout(15000)));
   if(seq!==this.generation||this.scope()!==s)return;
   if(pages.some((p,i)=>!Array.isArray(p.tickets)||p.tickets.length>20||(p.tickets.length>0&&!p.tickets.every(t=>validTickets([t])))||p.tickets.some(t=>t.status!==lanes[i] || (stationId && t.stationId !== stationId))||p.offset!==offsets[lanes[i]]||p.limit!==20||typeof p.hasMore!=='boolean'))throw new Error('Invalid queue');
   const tickets=pages.flatMap(p=>p.tickets);
   const details=tickets.length?await firstValueFrom(forkJoin(tickets.map(t=>this.http.get<KitchenDetail>(this.base+'/'+t.id,{headers}))).pipe(timeout(15000))):[];
   if(seq!==this.generation||this.scope()!==s)return;
   if(details.some((d,i)=>!validTickets([d.ticket])||d.ticket.id!==tickets[i].id||d.ticket.stationId!==tickets[i].stationId||d.ticket.status!==tickets[i].status||d.ticket.version!==tickets[i].version||!Array.isArray(d.lines)||!d.lines.length||d.lines.some(l=>typeof l.itemName!=='string'||!Number.isInteger(l.quantity)||l.quantity<0||(l.quantity===0&&!l.cancelledQuantity)||!Array.isArray(l.modifiers))||!Number.isInteger(d.kotNumber)||d.kotNumber<1||typeof d.sentAt!=='string'||!Number.isFinite(Date.parse(d.sentAt))||typeof d.placeLabel!=='string'||!d.placeLabel.trim()))throw new Error('Queue changed');
   const stations = new Map(this.stations().map(station => [station.id, station]));
   for (const ticket of tickets) {
     stations.set(ticket.stationId, {id: ticket.stationId, name: ticket.stationName});
   }
   this.stations.set([...stations.values()].sort((a, b) => a.name.localeCompare(b.name)));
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
 async transition(d:KitchenDetail){
  if (!this.permissions.hasPermission('kot:update_status')) return;
  const s=this.scope(),action=({queued:'start',preparing:'ready',ready:'serve'} as Record<string,string>)[d.ticket.status];
  if(!s||!action||this.error()||this.busy()||this.loading()||!this.rows().includes(d))return;
  this.busy.set(true);this.error.set('');let failure='';
  try{const t=await firstValueFrom(this.http.post<unknown>(this.base+'/'+d.ticket.id+'/'+action,{version:d.ticket.version},{headers:this.headers(s)}).pipe(timeout(15000)));if(!validTickets([t])||(t as KitchenTicket).id!==d.ticket.id||(t as KitchenTicket).version!==d.ticket.version+1||(t as KitchenTicket).status!==({start:'preparing',ready:'ready',serve:'served'} as Record<string,string>)[action])throw new Error('Invalid transition');}
  catch(e){failure=this.message(e);}
  finally{this.busy.set(false);}
  if(this.scope()!==s){void this.refresh();return;}
  if(failure){this.error.set(failure);return;}
  await this.refresh();
 }
}
