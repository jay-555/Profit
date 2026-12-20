import {Component,computed,effect,inject,input,signal,untracked,HostListener,DestroyRef} from '@angular/core';
import {HttpClient,HttpErrorResponse} from '@angular/common/http';
import {CurrencyPipe,DatePipe} from '@angular/common';
import {RouterLink} from '@angular/router';
import {firstValueFrom,timeout} from 'rxjs';
import {PermissionService} from '../../core/auth/permission.service';
import {environment} from '../../../environments/environment';
import {PaymentRecordingComponent,Ledger,validLedger} from '../orders/payment-recording.component';

import {DeskScope,QueueRow,SessionPreview,operationKey,uuid,validRow,validPreview} from './session-billing';

@Component({
 selector:'app-session-desk',standalone:true,
 imports:[CurrencyPipe,DatePipe,RouterLink,PaymentRecordingComponent],
 templateUrl:'./session-desk.component.html',
 styles:[`
 :host{display:block;min-width:0}section,article{display:grid;gap:12px;min-width:0;overflow-wrap:anywhere}
 header,.line{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}
 article{padding:14px;border:1px solid var(--border-hairline);border-radius:12px}
 h2,h3,p{margin:0}button,a{min-height:44px;display:inline-flex;align-items:center;justify-content:center;padding:0 14px;border-radius:9px}
 button{background:white;border:1px solid var(--border-strong);color:var(--accent-ink);font-weight:600;cursor:pointer}
 button.primary{background:var(--accent-primary);color:white}button:disabled{opacity:.55;cursor:default}
 small{color:var(--ink-secondary)}strong{font-variant-numeric:tabular-nums}
 .summary{background:var(--status-success-bg);color:var(--status-success-ink);border-radius:10px;padding:12px}
 @media(max-width:480px){button{width:100%}article{padding:10px}}
 `]
})
export class SessionDeskComponent {
 readonly scope=input.required<DeskScope>();
 readonly sessionId=input<string>();
 readonly autoLoad=input(false);
 private readonly permissions=inject(PermissionService);
 readonly collect=computed(()=>this.permissions.hasPermission('payments:collect'));
 readonly settleAllowed=computed(()=>this.collect()&&(this.permissions.permissions() as readonly string[]).includes('billing:settle'));
 readonly manage=computed(()=>this.permissions.hasPermission('tables:manage'));
 private readonly http=inject(HttpClient);
 private readonly base=environment.apiBaseUrl+'/tenants/current/billing/';
 readonly rows=signal<QueueRow[]|null>(null);readonly offset=signal(0);
 readonly selected=signal<QueueRow|null>(null);readonly preview=signal<SessionPreview|null>(null);
 readonly ledger=signal<Ledger|null>(null);readonly busy=signal(false);readonly message=signal('');
 readonly offline=signal(!navigator.onLine);
 private generation=0;
 constructor(){
  inject(DestroyRef).onDestroy(()=>this.generation++);
  effect(()=>{
   const session=this.sessionId();
   if(this.autoLoad()&&session)untracked(()=>void this.load(0));
  });
 }
 private get options(){const s=this.scope();return {headers:{'X-Tenant-Id':s.tenantId,'X-Outlet-Id':s.outletId}};}
 private get<T>(path:string){return firstValueFrom(this.http.get<T>(this.base+path,this.options).pipe(timeout(15000)));}
 private post<T>(r:QueueRow,action:string,body:unknown){
  return firstValueFrom(this.http.post<T>(this.base+'sessions/'+r.request.sessionId+'/'+action,body,this.options).pipe(timeout(15000)));
 }
 private reset(){this.preview.set(null);this.selected.set(null);this.ledger.set(null);}
 @HostListener('window:offline') disconnect(){
  this.offline.set(true);this.generation++;this.busy.set(false);this.reset();this.rows.set(null);
  this.message.set('Offline. Reconnect to verify invoices and payments.');
 }
 @HostListener('window:online') reconnect(){if(this.offline()){this.offline.set(false);void this.load(this.offset());}}
 private async run(work:(live:()=>boolean)=>Promise<void>){
  if(this.busy()||this.offline())return;
  const seq=++this.generation,live=()=>seq===this.generation;
  this.busy.set(true);this.message.set('');
  try{await work(live);}
  catch(e){
   if(!live())return;
   this.reset();this.rows.set(null);
   const status=e instanceof HttpErrorResponse?e.status:0;
   this.message.set(status===409?'Session changed. Refresh requests and review again.':
    status===401||status===403?'Access changed. Check your outlet and permissions.':
    'Unable to verify the result. Refresh requests before retrying. Do not collect again.');
  }finally{if(live())this.busy.set(false);}
 }
 load(offset=0){return this.run(async live=>{
  this.reset();this.rows.set(null);
  const sessionId=this.sessionId();
  const filter=sessionId?'&sessionId='+encodeURIComponent(sessionId):'';
  const page=await this.get<{items:QueueRow[];offset:number;limit:number}>('bill-requests?limit=20&offset='+offset+filter);
  if(!live())return;
  if(page.offset!==offset||page.limit!==20||!Array.isArray(page.items)||page.items.length>20||
    !page.items.every(row=>validRow(row)&&(!sessionId||row.request.sessionId===sessionId)))throw Error();
  this.offset.set(offset);this.rows.set(page.items);
 });}
 review(row:QueueRow){return this.run(async live=>{
  this.reset();
  const r=row.request,p=await this.post<SessionPreview>(row,'preview',{requestId:r.requestId,expectedRevision:r.revision});
  if(!live())return;
  if(!validPreview(p,r))throw Error();
  this.selected.set(row);this.preview.set(p);
 });}
 private async mutate<T>(row:QueueRow,action:string,payload:object,verify:(response:T,op:string)=>boolean){
  const key=operationKey(this.scope(),row.request.sessionId,action);
  const saved=JSON.parse(localStorage.getItem(key)??'null');
  const operationId=saved&&JSON.stringify(saved.payload)===JSON.stringify(payload)&&uuid.test(saved.operationId)
   ?saved.operationId:crypto.randomUUID();
  localStorage.setItem(key,JSON.stringify({operationId,payload}));
  const response=await this.post<T>(row,action,{...payload,operationId});
  if(!verify(response,operationId))throw Error();
  localStorage.removeItem(key);return response;
 }
 issue(row:QueueRow,p:SessionPreview){return this.run(async live=>{
  if(this.selected()!==row||this.preview()!==p||!validPreview(p,row.request))throw Error();
  const result=await this.mutate<SessionPreview&{billId:string}>(row,'issue',
   {requestId:p.requestId,previewFingerprint:p.previewFingerprint},
   b=>uuid.test(b.billId)&&validPreview(b,row.request)&&b.previewFingerprint===p.previewFingerprint&&b.totals.totalMinor===p.totals.totalMinor);
  if(live())await this.readLedger({...row,request:{...row.request,status:'issued'},billId:result.billId},live);
 });}
 open(row:QueueRow){return this.run(live=>this.readLedger(row,live));}
 private async readLedger(row:QueueRow,live:()=>boolean){
  this.reset();
  if(!row.billId)throw Error();
  const l=await this.get<Ledger>('bills/'+row.billId+'/payments');
  if(!live())return;
  if(!validLedger(l,row.billId,l.totalMinor))throw Error();
  this.selected.set(row);this.ledger.set(l);
 }
 settle(row:QueueRow,l:Ledger){return this.run(async live=>{
  if(!this.settleAllowed()||!row.billId||this.selected()!==row||this.ledger()!==l||
     l.status!=='paid'||l.remainingMinor!==0||l.totalMinor<=0)throw Error();
  await this.mutate<{billId:string;sessionId:string;billVersion:number;operationId:string;completedOrders:unknown[]}>(
   row,'settle',{billId:row.billId,expectedBillVersion:l.version},
   (s,op)=>s.operationId===op&&s.billId===row.billId&&s.billVersion===l.version&&
   s.sessionId===row.request.sessionId&&Array.isArray(s.completedOrders)&&s.completedOrders.length>0);
  if(live())this.selected.set({...row,settled:true});
 });}
 back(){void this.load(this.offset());}
}
