import {WaiterRequestComponent} from './waiter-request.component';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpContext, HttpErrorResponse } from '@angular/common/http';
import { SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { OrderScope } from '../../core/models/order.models';

interface Estimate {
  sessionId:string;
  currency:'INR';
  issued:false;
  asOf:string;
  revision:string;
  calculationVersion:string;
  draftSubtotalMinor:number;
  confirmedPayableMinor:number|null;
}

// Allow one 30-second workspace refresh plus request time and scheduling jitter.
const maxAgeMs=45000;
function validAmount(value:unknown):value is number {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0 && value<=100_000_000_000;
}

export function validEstimate(value:unknown,session:string,now:number):value is Estimate {
  if(!value || typeof value!=='object')return false;
  const row=value as Partial<Estimate>;
  const age=now-Date.parse(row.asOf??'');
  return row.sessionId===session && row.currency==='INR' && row.issued===false &&
    typeof row.asOf==='string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(row.asOf) && age>=-5000 && age<maxAgeMs &&
    typeof row.revision==='string' && /^[a-f0-9]{64}$/i.test(row.revision) &&
    row.calculationVersion==='checkout-discounts-v1' && validAmount(row.draftSubtotalMinor) &&
    (row.confirmedPayableMinor===null || validAmount(row.confirmedPayableMinor));
}

@Component({
  selector:'app-waiter-payable', standalone:true, imports:[CurrencyPipe,DatePipe,WaiterRequestComponent],
  changeDetection:ChangeDetectionStrategy.OnPush,
  template:`
    <section aria-label="Session estimate" role="status" aria-atomic="true">
      @if(!connected()){<span>Live connection interrupted. Totals hidden until reconnection.</span>}
      @else if(blocked()){<span>Waiting for verified session changes.</span>}
      @else if(requests()&&(requestView()?.status()==='issued'||requestView()?.status()==='settled')){}
      @else if(estimate();as row){
        <div>Estimated payable
          <strong>@if(row.confirmedPayableMinor===null){No confirmed items}
            @else { {{ row.confirmedPayableMinor / 100 | currency:'INR':'symbol':'1.2-2' }} }</strong>
        </div>
        <div>Draft before tax<strong>{{ row.draftSubtotalMinor / 100 | currency:'INR':'symbol':'1.2-2' }}</strong></div>
        <small>Confirmed rounds include tax · Updated {{ row.asOf | date:'HH:mm:ss' }}</small>
      } @else if(message()){
        <span>{{message()}}</span><button type="button" (click)="retry.update(increment)">Retry estimate</button>
      } @else {<span>Updating session estimate…</span>}
      @if(requests()&&connected()&&!blocked()){
        <app-waiter-request [context]="context()" [refresh]="revision()" [estimate]="estimate()?.revision??null"/>
      }
    </section>`,
  styles:[`
    :host{display:block;min-width:0;color:#392b21;font-variant-numeric:tabular-nums}
    section{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;
      padding:12px 14px;gap:8px 0;background:#fff9f0;border:1px solid #dec9b1;border-radius:12px;
      font-size:.8125rem;line-height:1.35;overflow-wrap:anywhere}
    div{display:grid;gap:3px;color:#604d3e}
    div+div{border-inline-start:1px solid #dfcdb9;padding-inline-start:14px}
    strong{font-size:1.125rem;line-height:1.2;color:#392b21;letter-spacing:-.015em}
    div:first-child strong{color:#883809}
    small,span,app-waiter-request,button{grid-column:1/-1}
    small{font-size:.75rem;color:#6b5542}
    button{min-height:44px;border:1px solid #995226;border-radius:8px;background:white;color:#76320f;font-weight:600}
    button:focus-visible{outline:3px solid #873510;outline-offset:2px}
    @media(min-width:768px){section{grid-template-columns:1fr 1fr 2fr;align-items:center;gap:10px}
      small{grid-column:auto}strong{font-size:1.25rem}}
  `]
})
export class WaiterPayableComponent {
  readonly requestView=viewChild(WaiterRequestComponent);
  readonly requests=input(false);
  readonly context=input.required<{scope:OrderScope;session:string}>();
  readonly connected=input.required<boolean>();
  readonly blocked=input.required<boolean>();
  readonly revision=input.required<string>();
  readonly retry=signal(0);
  readonly increment=(n:number)=>n+1;
  readonly message=signal('');
  private readonly http=inject(HttpClient);
  private readonly request=computed(()=>this.connected()&&!this.blocked()
    ? {context:this.context(),revision:this.revision(),retry:this.retry()} : null);
  private readonly result=signal<{key:object;row:Estimate}|null>(null);
  readonly estimate=computed(()=>{
    const result=this.result();
    return result && result.key===this.request()?result.row:null;
  });

  constructor(){
    effect(cleanup=>{
      const key=this.request();
      this.result.set(null);
      this.message.set('');
      if(!key)return;
      const {session,scope}=key.context;
      let expiry:ReturnType<typeof setTimeout>|undefined;
      const unavailable='Estimate unavailable. Refresh before quoting a total.';
      const sub=this.http.get<unknown>(environment.apiBaseUrl+'/tenants/current/dining/sessions/'+encodeURIComponent(session)+'/payable',{
        context:new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT,true),
        headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}
      }).pipe(timeout(10000)).subscribe({
        next:row=>{
          if(key!==this.request())return;
          const now=Date.now();
          if(!validEstimate(row,session,now)){this.message.set(unavailable);return;}
          this.result.set({key,row});
          expiry=setTimeout(()=>{
            if(key!==this.request())return;
            this.result.set(null);
            this.message.set('Estimate expired.');
          },Math.min(maxAgeMs,Date.parse(row.asOf)+maxAgeMs-now));
        },
        error:(error:HttpErrorResponse)=>{
          if(key!==this.request())return;
          this.message.set(error.status===409?'Session closed or billed. Check with the cashier.':unavailable);
        }
      });
      cleanup(()=>{sub.unsubscribe();clearTimeout(expiry);});
    });
  }
}
