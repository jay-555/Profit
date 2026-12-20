import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription, take } from 'rxjs';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { DiningCustomer, DiningCustomerScope, LiveTablesService } from '../../core/tenant/live-tables.service';

@Component({
  selector:'app-dining-customer', standalone:true,
  template:`
    <fieldset class="customer-details desk-form" [class.inline-customer]="hideLegend()" [attr.aria-label]="hideLegend()?'Optional customer details':null">
      @if(!hideLegend()){<legend>{{requiredCustomer()?'Customer details (mobile required)':'Customer details (optional)'}}</legend>}
      <label>Phone number
        <input class="desk-input" type="tel" inputmode="tel" autocomplete="off" maxlength="40"
          [required]="requiredCustomer()" placeholder="10-digit mobile or international number" [value]="phone()" [disabled]="attaching() || (!autoLookup() && busy()) || disabled()"
          [attr.aria-invalid]="phone().trim() && !validPhone() ? 'true' : null"
          (input)="changePhone($any($event.target).value)" />
      </label>
      @if(phone().trim() && !validPhone()){<small>Enter a valid mobile number.</small>}
      @if(!autoLookup() || error()){
        <div class="book-actions"><button type="button" [disabled]="busy() || disabled() || !validPhone()" (click)="lookup()">{{autoLookup()?'Retry lookup':'Find customer'}}</button></div>
      }
      @if(waiting() || (busy() && !attaching())){<p role="status">Finding customer…</p>}
      @if(match()==='existing'){
        <div class="customer-match" role="status"><strong>Existing customer</strong><span>{{name() || 'Name not provided'}}</span><small>{{validPhone()}}</small></div>
      }@else if(match()==='new'){
        <div class="customer-match"><strong>New customer</strong><small>{{validPhone()}}</small></div>
        <label>Name (optional)
          <input class="desk-input" autocomplete="off" maxlength="120" [value]="name()" [disabled]="busy() || disabled()" (input)="changeName($any($event.target).value)" />
        </label>
        @if(!normalized()){<small role="alert">Enter a valid optional name.</small>}
        <p class="book-note">A customer record will be created when these details are saved.</p>
      }
      @if(match() && !selected() && (!autoLookup() || sessionId())){
        <div class="book-actions"><button type="button" [disabled]="busy() || disabled() || !normalized()" (click)="useCustomer()">{{sessionId()?'Attach customer':'Use customer details'}}</button></div>
      }
      @if(selected()){
        <p class="book-note" role="status">{{sessionId()?'Customer attached to this session.':'Customer details will be saved when the table opens.'}}</p>
      }
      @if(error()){<p class="desk-alert is-error" role="alert">{{error()}}</p>}
    </fieldset>
  `,
  styles:['.customer-details{min-inline-size:0;margin:0;padding:12px;border:1px solid var(--border-hairline);border-radius:var(--radius-md)} .customer-details.inline-customer{border:0;padding:0} .customer-match{display:grid;gap:4px;padding:10px;border:1px solid var(--border-hairline);border-radius:var(--radius-md);overflow-wrap:anywhere} .customer-details input,.customer-details button{min-height:44px;max-width:100%}']
})
export class DiningCustomerComponent {
  private readonly api=inject(LiveTablesService);
  readonly scope=input.required<DiningCustomerScope>();
  readonly sessionId=input<string>();
  readonly autoLookup=input(false);
  // Future waiter integration selects the narrow endpoint explicitly; default legacy.
  readonly scopedLookup=input(false);
  readonly requiredCustomer=input(false);
  readonly hideLegend=input(false);
  readonly contextKey=input('');
  readonly disabled=input(false);
  readonly customerChange=output<DiningCustomer|null>();
  readonly onboardingBlocked=output<boolean>();
  readonly attached=output<void>();
  readonly phoneChange=output<string>();
  readonly phone=signal('');
  readonly name=signal('');
  readonly match=signal<'existing'|'new'|null>(null);
  readonly selected=signal(false);
  readonly busy=signal(false);
  readonly attaching=signal(false);
  readonly waiting=signal(false);
  readonly error=signal('');
  readonly validPhone=computed(()=>normalizeDiningCustomer(this.phone(),'')?.phone??null);
  readonly normalized=computed(()=>normalizeDiningCustomer(this.phone(),this.name()));
  private generation=0;
  private destroyed=false;
  private timer:ReturnType<typeof setTimeout>|undefined;
  private lookupSubscription?:Subscription;
  private attachmentSubscription?:Subscription;
  private key():string {
    const s=this.scope();
    return JSON.stringify([s.tenantId,s.outletId,this.contextKey(),this.sessionId()??null,this.autoLookup(),this.scopedLookup(),this.requiredCustomer()]);
  }
  constructor(){
    effect(()=>{
      this.key();
      untracked(()=>{this.reset();this.customerChange.emit(null);this.onboardingBlocked.emit(false);});
    });
    inject(DestroyRef).onDestroy(()=>{this.destroyed=true;this.cancel();this.attachmentSubscription?.unsubscribe();});
  }
  private cancel():void {
    this.generation++;
    if(this.timer!==undefined){clearTimeout(this.timer);this.timer=undefined;}
    this.lookupSubscription?.unsubscribe();this.lookupSubscription=undefined;
    this.waiting.set(false);this.busy.set(false);
  }
  private reset():void {
    this.cancel();this.attachmentSubscription?.unsubscribe();this.attachmentSubscription=undefined;
    this.attaching.set(false);this.phone.set('');this.name.set('');this.match.set(null);this.selected.set(false);this.error.set('');
  }
  private publishBlocked():void {
    this.onboardingBlocked.emit(this.autoLookup() && !this.sessionId() && (this.requiredCustomer() || !!this.phone().trim()) && !this.selected());
  }
  changePhone(value:string):void {
    if(this.disabled()||this.attaching()||this.destroyed)return;
    this.reset();this.phone.set(value);this.customerChange.emit(null);this.phoneChange.emit(value);this.publishBlocked();
    if(this.autoLookup()&&this.validPhone()){
      const generation=this.generation,key=this.key();
      this.waiting.set(true);
      this.timer=setTimeout(()=>{
        if(this.destroyed||generation!==this.generation||key!==this.key())return;
        this.timer=undefined;this.waiting.set(false);this.lookup();
      },350);
    }
  }
  changeName(value:string):void {
    if(this.disabled()||this.busy()||this.match()!=='new')return;
    this.name.set(value);this.selected.set(false);this.customerChange.emit(null);
    if(this.autoLookup()&&!this.sessionId())this.emitSelection();
    this.publishBlocked();
  }
  private emitSelection():void {
    const customer=this.normalized();
    if(!customer||!this.match())return;
    this.selected.set(true);this.customerChange.emit(customer);this.publishBlocked();
  }
  lookup():void {
    const phone=this.validPhone();
    if(this.destroyed||this.busy()||this.disabled()||!phone)return;
    this.cancel();
    const generation=this.generation,key=this.key();
    const live=()=>!this.destroyed&&generation===this.generation&&key===this.key()&&phone===this.validPhone();
    this.selected.set(false);this.customerChange.emit(null);this.match.set(null);this.name.set('');this.error.set('');this.busy.set(true);this.publishBlocked();
    const request=this.scopedLookup()?this.api.findScopedCustomer(this.scope(),phone):this.api.findCustomer(this.scope(),phone);
    this.lookupSubscription=request.pipe(take(1)).subscribe({
      next:result=>{
        if(!live())return;
        this.busy.set(false);
        if(!result||!('customer' in result)||(result.customer!==null&&(typeof result.customer!=='object'||!(result.customer.name===null||typeof result.customer.name==='string')))){
          this.error.set('Customer lookup returned an invalid response. Please retry.');return;
        }
        this.name.set(result.customer?.name??'');this.match.set(result.customer===null?'new':'existing');
        if(this.autoLookup()&&!this.sessionId())this.emitSelection();
        this.publishBlocked();
      },
      error:e=>{
        if(!live())return;
        this.busy.set(false);this.error.set(this.message(e));this.publishBlocked();
      },
      complete:()=>{if(live()&&this.busy()){this.busy.set(false);this.error.set('Customer lookup returned no response. Please retry.');this.publishBlocked();}}
    });
  }
  useCustomer():void {
    const customer=this.normalized();
    if(this.destroyed||this.busy()||this.disabled()||!customer||!this.match()||this.selected())return;
    const sessionId=this.sessionId();
    if(!sessionId){this.emitSelection();return;}
    const generation=++this.generation,key=this.key();
    const live=()=>!this.destroyed&&generation===this.generation&&key===this.key();
    this.busy.set(true);this.attaching.set(true);this.error.set('');
    this.attachmentSubscription=this.api.attachCustomer(this.scope(),sessionId,customer).pipe(take(1)).subscribe({
      next:()=>{if(live()){this.selected.set(true);this.attached.emit();}},
      error:e=>{if(live()){this.busy.set(false);this.attaching.set(false);this.error.set(this.message(e));}},
      complete:()=>{if(live()){this.busy.set(false);this.attaching.set(false);}}
    });
  }
  private message(e:unknown):string {
    const status=e instanceof HttpErrorResponse?e.status:0;
    if(status===429)return 'Too many customer lookups. Try again shortly.';
    if(status===401||status===403)return 'Customer access is not authorized.';
    if(status===400)return 'Enter a valid mobile number.';
    if(status===409)return 'Customer details conflict with this session. Refresh and review.';
    return 'Customer lookup or attachment is unavailable. Please retry.';
  }
}
