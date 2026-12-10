import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { SessionOrderSummary } from '../../core/models/order.models';
import { validSessionSummary } from '../live-tables/session-summary';

@Component({
 selector:'app-waiter-session-summary',standalone:true,imports:[CurrencyPipe],changeDetection:ChangeDetectionStrategy.OnPush,
 template:`
 <section class="book-card waiter-session-summary" aria-label="Session order summary">
   <h3>Current session summary</h3>
   @if(verified();as row){
     <dl class="summary-values">
       <div><dt>Confirmed subtotal</dt><dd class="confirmed">{{row.confirmedSubtotal | currency:'INR':'symbol':'1.2-2'}}</dd><small>{{row.confirmedCount}} confirmed orders</small></div>
       <div><dt>Draft subtotal</dt><dd>{{row.draftSubtotal | currency:'INR':'symbol':'1.2-2'}}</dd><small>{{row.draftCount}} draft orders · not confirmed</small></div>
       <div><dt>Active orders</dt><dd>{{row.draftCount+row.confirmedCount}}</dd><small>{{row.cancelledCount}} cancelled · {{row.completedCount}} completed (excluded)</small></div>
     </dl>
   }@else if(state()==='loading'){<p role="status">Updating session summary…</p>}
   @else{<p role="status">Session subtotal unavailable. Refresh to verify.</p>}
   <p class="book-note">Subtotals exclude tax, discounts, service charges, rounding and payments. Final payable amount is not available here.</p>
 </section>`,
 styles:[':host{display:block;min-width:0}.waiter-session-summary{position:sticky;top:0;z-index:1;background:var(--bg-surface);padding:12px}.summary-values{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,125px),1fr));gap:12px;margin:8px 0}.summary-values div{min-width:0;overflow-wrap:anywhere}.summary-values dt{font-size:.85rem}.summary-values dd{font-weight:600;margin:4px 0}.confirmed{font-size:1.3rem}']
})
export class WaiterSessionSummaryComponent{
 readonly sessionId=input.required<string>();
 readonly summary=input<SessionOrderSummary|null>(null);
 readonly state=input<'loading'|'ready'|'unavailable'>('unavailable');
 readonly verified=computed(()=>{const r=this.summary();return this.state()==='ready'&&validSessionSummary(r)&&r.sessionId===this.sessionId()?r:null;});
}
