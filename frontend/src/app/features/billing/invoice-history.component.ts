import { PaymentTransactionsComponent } from './payment-transactions.component';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { StatusBadgeComponent } from '../../shared/ui/status-badge.component';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { PermissionService } from '../../core/auth/permission.service';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { environment } from '../../../environments/environment';
import { SessionDeskComponent } from './session-desk.component';

export interface HistoricalBill {id:string;orderId:string|null;sessionId?:string|null;billNumber:string;currency:string;status:string;totalMinor:number;issuedAt:string;orderStatus:string;sessionClosed:boolean;customerName?:string|null;customerPhone?:string|null;complimentary?:boolean;replaced?:boolean}
/** Replaced: a printed bill set aside when a free one took its place. Nothing is owed on it. */
export function billLabel(b:HistoricalBill){return b.replaced?'Replaced':b.complimentary?'Complimentary':b.status==='partially_paid'?'Partially paid':b.status==='paid'?'Paid':'Issued';}
export interface HistoricalPage {bills:HistoricalBill[];offset:number;limit:number;hasMore:boolean}
/** phone is the customer's mobile number; the server matches the bill's copy of it exactly. */
export interface HistoryFilter {number:string;from:string;to:string;status:string;phone?:string}
const empty=():HistoryFilter=>({number:'',from:'',to:'',status:'',phone:''});
const statuses=['issued','partially_paid','paid'];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function day(value:string):number|null{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const ms=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value?ms:null;
}
export function historyParams(f:HistoryFilter,offset:number,limit:number):HttpParams|null{
 const from=f.from?day(f.from):null,to=f.to?day(f.to):null;
 const phone=f.phone?.trim()?normalizeDiningCustomer(f.phone,'')?.phone??null:null;
 if(f.phone?.trim()&&!phone)return null;
 if(f.number.trim().length>100||(f.status&&!statuses.includes(f.status))||(f.from&&from===null)||(f.to&&to===null)||(from!==null&&to!==null&&from>to)||!Number.isInteger(offset)||offset<0||offset>100000||!Number.isInteger(limit)||limit<1||limit>100)return null;
 let p=new HttpParams().set('offset',offset).set('limit',limit);
 if(f.number.trim())p=p.set('number',f.number.trim());
 if(f.status)p=p.set('status',f.status);
 if(phone)p=p.set('phone',phone);
 // Calendar dates represent IST; inclusive end date becomes exclusive next midnight.
 if(from!==null)p=p.set('from',new Date(from-19800000).toISOString());
 if(to!==null)p=p.set('to',new Date(to+86400000-19800000).toISOString());
 return p;
}
export interface HistoryLoadGate { busy: boolean; queued: boolean }
export function claimHistoryLoad(gate: HistoryLoadGate): { gate: HistoryLoadGate; start: boolean } {
 if (gate.busy) return { gate: { busy: true, queued: true }, start: false };
 return { gate: { busy: true, queued: false }, start: true };
}
export function releaseHistoryLoad(gate: HistoryLoadGate): { gate: HistoryLoadGate; again: boolean } {
 if (gate.queued) return { gate: { busy: false, queued: false }, again: true };
 return { gate: { busy: false, queued: false }, again: false };
}
export function validHistoryPage(p:HistoricalPage,offset:number,limit:number):boolean{
 return !!p&&p.offset===offset&&p.limit===limit&&typeof p.hasMore==='boolean'&&Array.isArray(p.bills)&&p.bills.length<=limit&&(!p.hasMore||p.bills.length===limit)&&new Set(p.bills.map(b=>b?.id)).size===p.bills.length&&p.bills.every(b=>!!b&&uuid.test(b.id)&&(b.orderId===null?uuid.test(b.sessionId??''):uuid.test(b.orderId)&&!b.sessionId)&&typeof b.billNumber==='string'&&!!b.billNumber.trim()&&b.currency==='INR'&&statuses.includes(b.status)&&Number.isSafeInteger(b.totalMinor)&&b.totalMinor>=0&&b.totalMinor<=100000000000&&Number.isFinite(Date.parse(b.issuedAt))&&['confirmed','completed'].includes(b.orderStatus)&&typeof b.sessionClosed==='boolean');
}
export const SESSION_DESK_READY:boolean=false;
@Component({standalone:true,providers:[LiveTablesRealtimeService],imports:[PaymentTransactionsComponent,PageStateComponent,StatusBadgeComponent,OperationsHeaderComponent,SessionDeskComponent,CurrencyPipe,DatePipe,RouterLink],templateUrl:'./invoice-history.component.html',styleUrl:'./invoice-history.component.css',changeDetection:ChangeDetectionStrategy.Eager})
export class InvoiceHistoryComponent{
 private readonly http=inject(HttpClient);private readonly tenant=inject(TenantService);private readonly auth=inject(AuthService);private readonly permissions=inject(PermissionService);
 readonly outlets=inject(OutletSelectionService);
 readonly allowed=computed(()=>this.permissions.hasPermission('billing:read'));
 readonly scope=computed(()=>{const t=this.tenant.activeTenantId(),o=this.outlets.selected(),u=this.auth.user()?.id;return this.allowed()&&t&&u&&o?.isActive&&o.tenantId===t?JSON.stringify([t,o.id,u]):null;});
 readonly desk=computed(()=>{
  const key=this.scope();
  if(!SESSION_DESK_READY||!key||!this.permissions.hasPermission('billing:checkout'))return [];
  const [tenantId,outletId,userId]=JSON.parse(key);
  return [{tenantId,outletId,userId}];
 });
 readonly draft=signal<HistoryFilter>(empty());private readonly applied=signal<HistoryFilter>(empty());
 readonly limit=25;
 private readonly state=signal<{scope:string;page:HistoricalPage|null;loading:boolean;error:string}|null>(null);
 readonly current=computed(()=>{const s=this.state();return s?.scope===this.scope()?s:null;});
 readonly page=computed(()=>this.current()?.page??null);
 readonly filterError=signal('');
 private generation=0;private destroyed=false;private gate:HistoryLoadGate={busy:false,queued:false};private pendingOffset=0;
 private readonly realtime=inject(LiveTablesRealtimeService);
 constructor(){
 effect(cleanup=>{
   const key=this.scope();
   if(!key)return;
   const [tenant,outlet,user]=JSON.parse(key);
   const update=()=>{if(this.scope()===key)this.refresh();};
   cleanup(this.realtime.connect(tenant,outlet,user,update,undefined,undefined,update));
 });
 effect(()=>{this.scope();untracked(()=>{this.generation++;this.state.set(null);this.draft.set(empty());this.applied.set(empty());this.filterError.set('');void this.load(0);});});inject(DestroyRef).onDestroy(()=>{this.destroyed=true;this.generation++;});}
 edit(field:keyof HistoryFilter,value:string){this.draft.update(f=>({...f,[field]:value}));}
 readonly billLabel=billLabel;
 search(){const f=this.draft();if(!historyParams(f,0,this.limit)){this.filterError.set('Enter a valid invoice number, mobile number, status and date range.');return;}this.filterError.set('');this.applied.set({...f});void this.load(0);}
 quickDate(days: number) {
   const today = Date.now() + 19800000;
   const date = (offset: number) => new Date(today - offset * 86400000).toISOString().slice(0, 10);
   this.draft.update(f => ({...f, from: date(days - 1), to: date(0)}));
   this.search();
 }
 reset(){this.draft.set(empty());this.search();}
 refresh(){void this.load(this.page()?.offset??0);}
 move(delta:number){const p=this.page();if(!p||this.current()?.loading||(delta>0&&!p.hasMore))return;void this.load(Math.max(0,p.offset+delta*this.limit));}
 private async load(offset:number){
 this.pendingOffset=offset;
 const claim=claimHistoryLoad(this.gate);
 this.gate=claim.gate;
 if(!claim.start)return;
 const scope=this.scope(),t=this.tenant.activeTenantId(),o=this.outlets.selected();const seq=++this.generation;
 let visible:HistoricalPage|null=null;
 try{
 if(!scope||!t||!o||this.destroyed)return;
 const params=historyParams(this.applied(),offset,this.limit);if(!params)return;
 visible=this.state()?.scope===scope?this.state()?.page??null:null;
 this.state.set({scope,page:visible,loading:true,error:''});
 const p=await firstValueFrom(this.http.get<HistoricalPage>(environment.apiBaseUrl+'/tenants/current/billing/bills',{params,headers:{'X-Tenant-Id':t,'X-Outlet-Id':o.id}}).pipe(timeout(15000)));
 if(this.destroyed||seq!==this.generation||this.scope()!==scope)return;
 if(!validHistoryPage(p,offset,this.limit))throw Error('Invalid invoice page');
 this.state.set({scope,page:p,loading:false,error:''});
 }catch(e){if(!this.destroyed&&seq===this.generation&&scope&&this.scope()===scope)this.state.set({scope,page:visible,loading:false,error:e instanceof HttpErrorResponse&&[401,403].includes(e.status)?'Invoice access denied.':e instanceof HttpErrorResponse&&e.status===0?'Invoice history is offline. Refresh when the connection returns.':'Invoice history is unavailable. Refresh to retry.'});}
 finally{this.finish(scope);}
 }
 private finish(scope:string|null){
 const release=releaseHistoryLoad(this.gate);
 this.gate=release.gate;
 if(release.again&&!this.destroyed&&this.scope()===scope)void this.load(this.pendingOffset);
 }
}
