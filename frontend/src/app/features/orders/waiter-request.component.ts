import {Component,computed,effect,inject,input,signal,untracked} from '@angular/core';
import {HttpClient,HttpErrorResponse} from '@angular/common/http';
import {firstValueFrom,timeout} from 'rxjs';
import {AuthService} from '../../core/auth/auth.service';
import {environment} from '../../../environments/environment';
import {OrderScope} from '../../core/models/order.models';
import {operationKey,revision,uuid} from '../billing/session-billing';

@Component({
 selector:'app-waiter-request',standalone:true,
 template:`
 @if(status();as state){
  <div aria-live="polite">
   @switch(state){
    @case('none'){<span>Request a bill when all rounds are confirmed.</span>}
    @case('waiting'){<strong>Bill requested ? Waiting for service</strong>}
    @case('ready'){<strong>Bill requested ? Ready for cashier review</strong>}
    @case('issued'){<strong>Invoice issued ? Payment with cashier</strong>}
    @case('settled'){<strong>Settled ? Manager can close the tables</strong>}
    @case('stale'){<strong>Order changed ? Request a new bill</strong>}
   }
   @if((state==='none'||state==='stale')&&estimate()){
    <button type="button" [disabled]="busy()" (click)="send()">Request bill</button>
   }
  </div>
 }
 @if(error()){<p role="alert">{{error()}}</p><button type="button" [disabled]="busy()" (click)="reload.update(increment)">Check request</button>}
 `,
 styles:[`:host{display:block;width:100%}div{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}button{min-height:44px;border:0;border-radius:9px;padding:0 16px;background:var(--status-warning-dot);color:white;font-weight:600}`]
})
export class WaiterRequestComponent {
 readonly context=input.required<{scope:OrderScope;session:string}>();
 readonly estimate=input<string|null>(null);
 readonly refresh=input.required<string>();
 readonly reload=signal(0);readonly increment=(n:number)=>n+1;
 readonly busy=signal(false);readonly error=signal('');
 private readonly http=inject(HttpClient);private readonly auth=inject(AuthService);
 private readonly current=computed(()=>{
  const {session,scope}=this.context(),userId=this.auth.user()?.id;
  if(!userId||!uuid.test(session))return null;
  return {session,key:operationKey({...scope,userId},session,'request'),
   url:environment.apiBaseUrl+'/tenants/current/dining/sessions/'+session+'/bill-request',
   headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}};
 });
 private readonly result=signal<{status:string;revision:string|null}|null>(null);
 readonly status=computed(()=>{
  const r=this.result(),v=this.estimate();
  return r&&v&&['ready','waiting'].includes(r.status)&&r.revision!==v?'stale':r?.status;
 });
 constructor(){
  effect(cleanup=>{
   const ctx=this.current();this.refresh();this.reload();
   this.result.set(null);this.error.set('');
   if(!ctx)return;
   const sub=this.http.get<{sessionId:string;status:string;revision:string|null}>(ctx.url,{headers:ctx.headers})
    .pipe(timeout(10000)).subscribe({next:r=>{
     if(r.sessionId!==ctx.session||!['none','ready','waiting','issued','stale','settled'].includes(r.status))return;
     this.result.set(r);
     if(['issued','settled'].includes(r.status)||r.revision===untracked(this.estimate)){
      try{localStorage.removeItem(ctx.key);}catch{}
     }
    },error:e=>{if(e.status!==404)this.error.set('Bill request status unavailable.');}});
   cleanup(()=>sub.unsubscribe());
  });
 }
 async send(){
  const ctx=this.current(),expectedRevision=this.estimate();
  if(!ctx||!expectedRevision||!revision.test(expectedRevision)||this.busy())return;
  this.busy.set(true);this.error.set('');
  try{
   const old=JSON.parse(localStorage.getItem(ctx.key)??'null');
   const operationId=old?.expectedRevision===expectedRevision&&uuid.test(old.operationId)?old.operationId:crypto.randomUUID();
   const body={operationId,expectedRevision};
   localStorage.setItem(ctx.key,JSON.stringify(body));
   const receipt=await firstValueFrom(this.http.post<{sessionId:string;revision:string;requestId:string}>(ctx.url,body,{headers:ctx.headers}).pipe(timeout(15000)));
   if(receipt.sessionId!==ctx.session||receipt.revision!==expectedRevision||!uuid.test(receipt.requestId))throw Error();
   localStorage.removeItem(ctx.key);this.reload.update(this.increment);
  }catch(e){
   if(ctx!==this.current())return;
   if(e instanceof HttpErrorResponse&&e.status===409)this.error.set('Check drafts and refresh the estimate before requesting again.');
   else this.error.set('Request unverified. Check its status before retrying.');
  }finally{this.busy.set(false);}
 }
}
