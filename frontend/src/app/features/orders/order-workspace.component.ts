import { WaiterToolsDirective } from './waiter-tools.directive';
import { WaiterPayableComponent } from './waiter-payable.component';
import { WAITER_WORKSPACE_READY } from '../../core/auth/waiter-workspace.guard';
import { OrderKitchenStatusComponent } from './order-kitchen-status.component';
import { CheckoutComponent } from './checkout.component';
import { PermissionService } from '../../core/auth/permission.service';
import { DiningCustomerComponent } from '../live-tables/dining-customer.component';
import { KotDispatchComponent } from './kot-dispatch.component';
import { DestroyRef, HostListener, ChangeDetectionStrategy } from '@angular/core';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { forkJoin, catchError, of } from 'rxjs';
import { environment } from '../../../environments/environment';
import { MenuCategory, MenuItem } from '../../core/models/menu.models';
import { OrderAuditPage, OrderPage, OrderLine, OrderHeader, SessionOrderSummary } from '../../core/models/order.models';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { LiveTablesService, LiveTable } from '../../core/tenant/live-tables.service';
import { OrderWorkspaceStore, orderError } from './order-workspace.store';
import { CustomDish, validCustomization, estimatedTotal } from './order-customization';
import { browseMenu, browseWaiterMenu, EffectivePrices } from './order-menu';
import { cancellationPresets, cancellationReason } from './order-cancellation';
import { auditLabel, validAuditPage } from './order-audit';
import { recoveryKey, readRecovery, waiterDraftChoice, confirmationKey, readConfirmation } from './order-recovery';

@Component({standalone:true,imports:[RouterLink,CurrencyPipe,DatePipe,KotDispatchComponent,DiningCustomerComponent,CheckoutComponent,OrderKitchenStatusComponent,WaiterPayableComponent,WaiterToolsDirective],providers:[OrderWorkspaceStore,LiveTablesRealtimeService],
  templateUrl:'./order-workspace.component.html',changeDetection: ChangeDetectionStrategy.Eager,styleUrls:['./order-workspace.component.css','./waiter-rounds.css','./waiter-service.css','./waiter-mobile.css']})
export class OrderWorkspaceComponent {
  readonly store=inject(OrderWorkspaceStore);
  readonly realtime=inject(LiveTablesRealtimeService);
  readonly remoteDirty=signal(false);
  readonly kitchenRevision=signal(0);
  readonly kitchenRecorded=signal(false);
  readonly kitchenChecked=signal(false);
  readonly kitchenServed=signal(false);
  readonly noteDrafts=signal<Partial<Record<string,string>>>({});
  readonly notesEditing=computed(()=>Object.keys(this.noteDrafts()).length>0);
  editNote(line:OrderLine,value:string){
    if(!this.canEdit()||!this.details()?.items.includes(line))return;
    this.noteDrafts.update(old=>{const next={...old};if(value===(line.notes??''))delete next[line.id];else next[line.id]=value;return next;});
  }
  readonly workspaceLoading=signal(false);
  private readonly route=inject(ActivatedRoute);
  readonly isPos=this.route.snapshot.data['pos']===true;
  readonly isWaiter=this.route.snapshot.data['waiter']===true;
  readonly customerConfirmed=signal(false);
  readonly confirmationStorageFailed=signal(false);
  private readonly confirmationAttempt=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;id:string;version:number}|null>(null);
  readonly confirmationPending=computed(()=>this.confirmationAttempt()?.context===this.context()?this.confirmationAttempt():null);
  readonly initializingCart=signal(false);
  private destroyed=false;
  readonly cartExpanded=signal(false);
  readonly cartCount=computed(()=>this.details()?.items.reduce((sum,line)=>sum+line.quantity,0)??0);
  private readonly host:ElementRef<HTMLElement>=inject(ElementRef);
  private cartFrame:number|undefined;
  readonly waiterCartOpen=signal(false);
  readonly waiterMenu=computed(()=>{
    if(!this.isWaiter)return false;
    if(this.customization())return true;
    if(this.waiterCartOpen()||this.confirmationPending()||this.pendingCreate()||
       this.store.recoveryRequired()||this.storageError()||this.review())return false;
    const selected=this.details();
    return selected ? selected.order.status==='draft' : this.orders().length===0;
  });
  showWaiterCart(){
    if(!this.isWaiter||this.customization())return;
    this.waiterCartOpen.set(true);
    this.jumpToWaiterSection(this.details()?'order':'rounds');
  }
  showWaiterMenu(){
    if(!this.isWaiter||this.unsaved()||this.store.busy()||this.confirmationPending())return;
    this.waiterCartOpen.set(false);
    this.jumpToWaiterSection('menu');
  }
  private pendingJump?:string;
  jumpToWaiterSection(section:'menu'|'rounds'|'order'){
    if(!this.isWaiter)return;
    this.scrollToControl(section==='menu'?'#pos-menu-search':section==='rounds'?'#session-orders-panel h2':'#selected-round');
  }
  private scrollToControl(selector:string,restore=false){
    if(!this.isPos&&!this.isWaiter)return;
    if(this.isWaiter)this.pendingJump=selector;
    if(this.cartFrame!==undefined)cancelAnimationFrame(this.cartFrame);
    this.cartFrame=requestAnimationFrame(()=>{
      this.cartFrame=undefined;
      const root:HTMLElement=this.host.nativeElement;
      this.pendingJump=undefined;
      if(restore && root.ownerDocument.activeElement!==root.ownerDocument.body)return;
      const toggle=root.querySelector<HTMLElement>('.pos-cart-toggle');
      if(!this.isWaiter&&(!toggle||!toggle.getClientRects().length))return;
      const target=root.querySelector<HTMLElement>(selector);
      if(!target?.getClientRects().length)return;
      target.focus({preventScroll:true});target.scrollIntoView({block:'start',behavior:'auto'});
    });
  }
  toggleCart(){
    const next=!this.cartExpanded();this.cartExpanded.set(next);
    this.scrollToControl(next?'#session-orders-panel h2':'.pos-cart-toggle');
  }
  browseCartMenu(){this.cartExpanded.set(false);this.scrollToControl('#pos-menu-search');}
  closeCustomization(){const editing=!!this.customization()?.lineId;this.customization.set(null);if(editing&&this.isWaiter){this.showWaiterCart();}else if(editing&&this.isPos){this.cartExpanded.set(true);this.scrollToControl('#session-orders-panel h2');}else this.scrollToControl('#pos-menu-search');}

  private readonly params=toSignal(this.route.paramMap,{initialValue:this.route.snapshot.paramMap});
  private readonly query=toSignal(this.route.queryParamMap,{initialValue:this.route.snapshot.queryParamMap});
  private readonly api=inject(OrdersService);
  private readonly floor=inject(LiveTablesService);
  private readonly http=inject(HttpClient);
  readonly session=computed(()=>this.params().get('sessionId')??'');
  readonly context=computed(()=>{
    const scope=this.store.scope(),session=this.session();
    return this.permissions.hasAllPermissions(['orders:read','menu:read','tables:read'])&&scope&&session&&this.query().get('outlet')===scope.outletId?{scope,session}:null;
  });
  private readonly result=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;menu:ReturnType<typeof browseMenu>;page:OrderPage;tables:LiveTable[]}|null>(null);
  private readonly failure=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;message:string}|null>(null);
  private readonly reload=signal(0);
  readonly requestEnabled=computed(()=>(this.permissions.permissions() as readonly string[]).includes('dining:bill_request'));
  readonly payableEnabled=computed(()=>{
    const grants:readonly string[]=this.permissions.permissions();
    return this.isWaiter && WAITER_WORKSPACE_READY && grants.includes('dining:payable_read');
  });
  readonly payableBlocked=computed(()=>this.remoteDirty()||this.workspaceLoading()||this.store.busy()||
    this.store.loading()||this.store.recoveryRequired()||!!this.pendingCreate()||!!this.confirmationPending()||
    this.confirmationStorageFailed()||!!this.storageError()||this.initializingCart());
  readonly payableRevision=computed(()=>{
    const order=this.details()?.order;
    return [this.reload(),order?.id,order?.version].join(':');
  });
  readonly current=computed(()=>{const r=this.result();return r&&r.context===this.context()?r:null;});
  readonly error=computed(()=>{const f=this.failure();return f&&f.context===this.context()?f.message:'';});
  readonly category=signal('');
  readonly search=signal('');
  readonly visible=computed(()=>this.current()?.menu.items.filter(i=>(!this.category()||i.categoryId===this.category())&&i.name.toLowerCase().includes(this.search().trim().toLowerCase()))??[]);
  readonly details=computed(()=>{const d=this.store.details();return this.context()&&d?.order.sessionId===this.session()?d:null;});
  readonly auditLabel=auditLabel;
  private readonly auditKey=computed(()=>{const context=this.context(),order=this.details()?.order;return context&&order?{context,id:order.id,version:order.version}:null;}, {equal:(a,b)=>a===b||!!a&&!!b&&a.context===b.context&&a.id===b.id&&a.version===b.version});
  private readonly auditRequest=signal<{key:NonNullable<ReturnType<OrderWorkspaceComponent['auditKey']>>;offset:number;retry:number}|null>(null);
  readonly auditOffset=computed(()=>{const r=this.auditRequest();return r?.key===this.auditKey()?r?.offset??0:0;});
  private readonly auditResult=signal<{key:NonNullable<ReturnType<OrderWorkspaceComponent['auditKey']>>;offset:number;page:OrderAuditPage|null;error:string}|null>(null);
  readonly audit=computed(()=>{const r=this.auditResult();return r&&r.key===this.auditKey()&&r.offset===this.auditOffset()?r:null;});
  changeAuditPage(delta:number){
    const key=this.auditKey(),r=this.audit();if(!key||!r?.page||this.store.loading()||this.store.busy()||(delta>0&&!r.page.hasMore))return;
    this.auditRequest.set({key,offset:Math.max(0,r.offset+delta*50),retry:0});
  }
  retryAudit(){const key=this.auditKey();if(key)this.auditRequest.set({key,offset:this.auditOffset(),retry:(this.auditRequest()?.retry??0)+1});}
  private readonly attempt=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;id:string}|null>(null);
  readonly pendingCreate=computed(()=>{const a=this.attempt();return a&&a.context===this.context()?a:null;});
  readonly storageError=signal('');
  readonly review=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;id:string;version:number;action:'confirm'|'cancel'}|null>(null);
  readonly reason=signal('');
  readonly presets=cancellationPresets;
  readonly preset=signal('');
  readonly acknowledged=signal(false);
  readonly finalReason=computed(()=>cancellationReason(this.preset(),this.reason()));
  readonly validReview=computed(()=>{const r=this.review(),d=this.details();return !!r&&!!d&&r.context===this.context()&&r.id===d.order.id&&r.version===d.order.version&&(r.action==='confirm'?this.canEdit()&&d.items.length>0&&(!this.isWaiter||(this.customerConfirmed()&&!this.remoteDirty())):this.canCancel()&&!!this.finalReason()&&this.acknowledged());});
  readonly feedback=signal('');
  private key(ctx:NonNullable<ReturnType<typeof this.context>>){return recoveryKey(ctx.scope,ctx.session);}
  private clearAttempt(ctx:NonNullable<ReturnType<typeof this.context>>,id:string){
    try{const key=this.key(ctx);if(readRecovery(sessionStorage,key)===id)sessionStorage.removeItem(key);}
    catch{this.storageError.set('Could not clear recovery record. Reopen the same draft before creating another.');return;}
    this.attempt.set(null);
  }
  readonly unsaved=computed(()=>this.initializingCart()||this.notesEditing()||!!this.customization()||!!this.review());
  canLeave(){return !this.store.busy()&&!this.unsaved();}
  @HostListener('window:beforeunload',['$event'])
  beforeUnload(event:BeforeUnloadEvent){if(!this.canLeave()){event.preventDefault();event.returnValue='';}}
  discardEdits(){if(this.store.busy())return;this.noteDrafts.set({});this.customization.set(null);this.review.set(null);}

  beginReview(action:'confirm'|'cancel'){
    const d=this.details(),context=this.context();
    if((this.isWaiter&&this.remoteDirty())||this.unsaved()||!context||(action==='cancel'?!this.canCancel():!this.canEdit())||!d||(action==='confirm'&&!d.items.length))return;
    this.customization.set(null);this.reason.set('');this.preset.set('');this.acknowledged.set(false);this.customerConfirmed.set(false);this.feedback.set('');
    this.review.set({context,id:d.order.id,version:d.order.version,action});
  }
  async submitReview(){
    const ctx=this.context(),d=this.details(),review=this.review();
    if(!ctx||!d||!review||!this.validReview()||(review.action==='cancel'?!this.canCancel():!this.canEdit()))return;
    const reason=this.finalReason();
    if(review.action==='cancel'&&!reason)return;
    if(review.action==='confirm'&&!d.items.length)return;
    if(review.action==='confirm'&&this.isWaiter){
      try{sessionStorage.setItem(confirmationKey(ctx.scope,ctx.session),JSON.stringify({id:review.id,version:review.version}));}
      catch{this.confirmationStorageFailed.set(true);this.feedback.set('Confirmation recovery storage unavailable. No confirmation sent.');return;}
      this.confirmationAttempt.set({context:ctx,id:review.id,version:review.version});
    }
    this.review.set(null);this.customerConfirmed.set(false);
    if(review.action==='confirm'){
      await this.store.confirm(this.isWaiter?d.subtotal:undefined,this.isWaiter?true:undefined);
    }else await this.store.cancel(reason!);
    const expected=review.action==='confirm'?'confirmed':'cancelled';
    if(this.context()===ctx&&this.details()?.order.id===review.id&&this.details()?.order.status===expected&&!this.store.recoveryRequired()){
      if(this.isWaiter&&!this.clearConfirmation(ctx))return;
      this.feedback.set(this.isWaiter&&expected==='confirmed'?'Order confirmed. Kitchen dispatch is a separate action.':'Order '+expected+'.');
    }
  }
  readonly permissions = inject(PermissionService);
  readonly canEdit=computed(()=>this.permissions.hasPermission('orders:update')&&this.draftActionAvailable());
  readonly canCancel = computed(() => !this.isWaiter && this.permissions.hasPermission('orders:cancel') && this.draftActionAvailable());
  private draftActionAvailable(): boolean {
    return !this.confirmationStorageFailed() && !this.confirmationPending() && (!this.isWaiter||!this.remoteDirty()) && !!this.current() && !!this.details() && !this.workspaceLoading() && this.store.editable() && !this.pendingCreate();
  }
  private readonly pageOffset=signal(0);
  readonly offset=this.pageOffset.asReadonly();
  private readonly known=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;orders:OrderHeader[]}|null>(null);
  private readonly summaryResult=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;summary:SessionOrderSummary|null}|null>(null);
  readonly summary=computed(()=>{const r=this.summaryResult();return r?.context===this.context()?r?.summary:null;});
  readonly orders=computed(()=>{
    const rows=this.current()?.page.orders??[],d=this.details()?.order;
    const known=this.known();
    const merged=new Map((known&&known.context===this.context()?known.orders:[]).map(o=>[o.id,o] as const));
    for(const o of rows)merged.set(o.id,o);
    if(d)merged.set(d.id,d);
    const history=[...merged.values()];
    return this.isWaiter?history.sort((a,b)=>Date.parse(b.createdAt??'1970-01-01')-Date.parse(a.createdAt??'1970-01-01')):history;
  });
  readonly additionalRound=computed(()=>this.isWaiter&&
    ((this.summary()?.confirmedCount??0)>0||this.orders().some(o=>o.status==='confirmed')));
  readonly roundBlock=computed(()=>{
    if(!this.isWaiter||this.pendingCreate())return '';
    const totals=this.summary();
    if(this.storageError()||this.confirmationStorageFailed()||this.confirmationPending()||this.store.recoveryRequired())
      return 'Recover the previous action before adding items.';
    if(this.remoteDirty()||this.workspaceLoading()||!this.current()||!totals)
      return 'Waiting for session details. Refresh if this continues.';
    if(!this.permissions.hasAllPermissions(['orders:create','orders:update']))
      return 'You do not have access to start a cart.';
    if(totals.completedCount>0)return 'Billing has started. Check with the cashier.';
    if(totals.draftCount>0||this.details()?.order.status==='draft'||this.draftChoice().kind==='resume')
      return 'Continue the existing draft.';
    if(this.draftChoice().kind!=='create')return 'Review the order pages before starting another cart.';
    if(this.additionalRound()){
      if(this.details()?.order.status!=='confirmed')return 'Select a confirmed order to check its kitchen status.';
      if(!this.kitchenChecked())return 'Verify kitchen status before adding more items.';
      if(!this.kitchenRecorded())return 'Send this order to the kitchen before adding more items.';
    }
    return '';
  });
  async createDraft(fromCart=false){
    if(this.isWaiter&&!this.pendingCreate()&&this.roundBlock())return;
    if(this.confirmationPending()||this.confirmationStorageFailed()||!this.permissions.hasPermission('orders:create') || (!fromCart&&this.unsaved()))return;
    this.customization.set(null);this.review.set(null);
    const ctx=this.context();
    if(!ctx||!this.current()||this.store.busy()||this.store.loading()||this.store.recoveryRequired()&&!this.pendingCreate())return;
    let a:{context:typeof ctx;id:string};
    try{a={context:ctx,id:readRecovery(sessionStorage,this.key(ctx))??this.pendingCreate()?.id??crypto.randomUUID()};sessionStorage.setItem(this.key(ctx),a.id);this.storageError.set('');}
    catch{this.storageError.set('Draft recovery storage is unavailable. Creation is blocked to avoid duplicate orders.');return;}
    this.attempt.set(a);
    const outcome=await this.store.create(a.id,ctx.session,this.isWaiter);
    if(this.context()===ctx&&outcome==='rejected'){
      this.clearAttempt(ctx,a.id);this.remoteDirty.set(true);
      // The store already exposes the specific conflict as an alert.
      this.feedback.set('');return;
    }
    if(this.context()===ctx&&this.details()?.order.id===a.id&&!this.store.recoveryRequired()){
      this.clearAttempt(ctx,a.id);
      if(this.isWaiter&&!fromCart&&this.details()?.order.status==='draft'){
        this.category.set('');this.search.set('');this.showWaiterMenu();
      }
    }
  }
  private clearConfirmation(ctx:NonNullable<ReturnType<typeof this.context>>){
    try{sessionStorage.removeItem(confirmationKey(ctx.scope,ctx.session));this.confirmationAttempt.set(null);return true;}
    catch{this.confirmationStorageFailed.set(true);this.feedback.set('Cannot clear confirmation recovery. Reload and verify before continuing.');return false;}
  }
  async recover(){
    if(this.unsaved())return;
    this.customization.set(null);
    const ctx=this.context();
    if(!ctx||!this.current()||this.store.busy()||this.store.loading())return;
    const pending=this.pendingCreate();
    this.review.set(null);this.feedback.set('');
    const confirmation=this.confirmationPending();
    if(confirmation)await this.store.open(confirmation.id,ctx.session);
    else if(pending)await this.store.open(pending.id,this.session());else await this.store.refresh();
    if(this.context()===ctx&&confirmation&&!this.store.recoveryRequired()){
      const d=this.details()?.order;
      if(d?.id===confirmation.id&&d.version>=confirmation.version){
        if(!this.clearConfirmation(ctx))return;this.customerConfirmed.set(false);
        this.feedback.set(d.status==='confirmed'?'Order is confirmed. Verify kitchen status separately.':d.status==='draft'?'Order is still a draft. Review it with the customer before confirming again.':'Order status changed. Review the current order.');
      }
    }
    if(this.context()===ctx&&pending&&pending.id===this.details()?.order.id&&!this.store.recoveryRequired())this.clearAttempt(ctx,pending.id);
  }
  readonly customization=signal<{item:CustomDish;context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;orderId:string;version:number;lineId?:string;originalTotal?:number}|null>(null);
  readonly variant=signal<string|null>(null);
  readonly options=signal<string[]>([]);
  readonly customQuantity=signal(1);
  readonly customNotes=signal('');
  readonly customValid=computed(()=>{
    const c=this.customization(),d=this.details();
    return !!c&&this.canEdit()&&c.context===this.context()&&c.orderId===d?.order.id&&c.version===d.order.version&&this.current()?.menu.items.includes(c.item)===true&&validCustomization(c.item,this.variant(),this.options(),this.customQuantity(),this.customNotes());
  });
  readonly estimate=computed(()=>{const c=this.customization();return c?estimatedTotal(c.item,this.variant(),this.options(),this.customQuantity()):0;});
  groupCount(id:string){return this.customization()?.item.groups.find(g=>g.id===id)?.options.filter(o=>this.options().includes(o.id)).length??0;}
  toggleOption(id:string,checked:boolean){
    const c=this.customization(),g=c?.item.groups.find(g=>g.options.some(o=>o.id===id&&o.isAvailable));
    if(!g)return;
    this.options.update(ids=>!checked?ids.filter(x=>x!==id):ids.includes(id)||ids.length>=100||ids.filter(x=>g.options.some(o=>o.id===x)).length>=g.maxSelections?ids:[...ids,id]);
  }
  editCustomization(line:OrderLine){
    const context=this.context(),d=this.details(),item=this.current()?.menu.items.find(i=>i.id===line.menuItemId);
    if(this.unsaved()||!context||!d||!this.canEdit()||!d.items.includes(line)||!item?.available)return;
    this.review.set(null);
    this.variant.set(item.variants.some(v=>v.id===line.variantId&&v.isAvailable)?line.variantId:null);
    this.options.set(line.modifiers.flatMap(m=>m.modifierOptionId&&item.groups.some(g=>g.options.some(o=>o.id===m.modifierOptionId&&o.isAvailable))?[m.modifierOptionId]:[]));
    this.customQuantity.set(line.quantity);this.customNotes.set(line.notes??'');
    this.customization.set({item,context,orderId:d.order.id,version:d.order.version,lineId:line.id,originalTotal:line.lineTotal});
    this.scrollToControl('#pos-customization-title');
  }
  async submitCustomization(){
    const c=this.customization();if(!c||!this.customValid())return;
    const id=c.lineId??crypto.randomUUID();
    if(c.lineId)await this.store.customize(id,this.customQuantity(),this.customNotes().trim()||null,this.variant(),[...this.options()],this.isWaiter?this.estimate():undefined);
    else await this.store.add(id,c.item.id,this.customQuantity(),this.customNotes().trim()||null,this.variant(),[...this.options()],this.isWaiter?this.estimate():undefined);
    if(this.customization()===c&&!this.store.recoveryRequired()&&(this.details()?.order.version??-1)>c.version&&this.details()?.items.some(i=>i.id===id))this.closeCustomization();
  }
  readonly draftChoice=computed(()=>{const data=this.current(),ctx=this.context();return data&&ctx?waiterDraftChoice(data.page,ctx.session):{kind:'choose' as const};});
  readonly canStartCart=computed(()=>this.isWaiter&&!this.confirmationPending()&&!this.confirmationStorageFailed()&&!this.details()&&!!this.current()&&!this.remoteDirty()&&!this.workspaceLoading()&&!this.store.busy()&&!this.store.loading()&&!this.store.recoveryRequired()&&!this.pendingCreate()&&!this.storageError()&&this.permissions.hasAllPermissions(['orders:create','orders:update'])&&(this.draftChoice().kind==='resume'||!this.roundBlock()));
  readonly menuQuantities=computed(()=>{
    const plain=new Map<string,OrderLine>();
    const repeated=new Set<string>();
    const cart=this.details();
    if(!this.isWaiter||cart?.order.status!=='draft')return plain;
    for(const line of cart.items){
      if(line.variantId||line.modifiers.length||line.notes)continue;
      if(plain.has(line.menuItemId))repeated.add(line.menuItemId);
      plain.set(line.menuItemId,line);
    }
    for(const id of repeated)plain.delete(id);
    return plain;
  });
  readonly canAddDish=computed(()=>!this.unsaved()&&(this.canEdit()||this.canStartCart()));
  async addDish(id:string){
    const ctx=this.context(),catalog=this.current(),item=catalog?.menu.items.find(i=>i.id===id);
    if(!ctx||!item?.available||!this.canAddDish()||this.review())return;
    if(!this.canEdit()){
      if(!this.canStartCart())return;
      this.initializingCart.set(true);
      try{
        const choice=this.draftChoice();
        if(choice.kind==='resume'&&choice.id)await this.store.open(choice.id,ctx.session);
        else if(choice.kind==='create')await this.createDraft(true);
        // Never carry an implicit click across scope changes, refresh or ambiguous writes.
        if(this.destroyed||this.context()!==ctx||this.current()!==catalog||!this.canEdit()){
          if(!this.destroyed&&this.context()===ctx&&!this.store.error())this.feedback.set('Review the recovered cart and select the dish again.');
          return;
        }
      }finally{this.initializingCart.set(false);}
    }
    if(this.destroyed||this.context()!==ctx||this.current()!==catalog||!this.canEdit())return;
    if(item.requiresSelection){const context=this.context(),d=this.details();if(!context||!d)return;this.variant.set(null);this.options.set([]);this.customQuantity.set(1);this.customNotes.set('');this.customization.set({item,context,orderId:d.order.id,version:d.order.version});this.scrollToControl('#pos-customization-title');return;}
    await this.store.add(crypto.randomUUID(),id,1,null,null,[],this.isWaiter?item.price:undefined);
  }
  changeQuantity(line:OrderLine,delta:number){
    if(this.notesEditing()||!this.canEdit()||this.review()||!this.details()?.items.includes(line))return;
    const q=line.quantity+delta;
    if(q>=1&&q<=99)void this.store.update(line.id,q,line.notes);
  }
  async saveNotes(line:OrderLine,notes:string){
    if(!this.canEdit()||this.review()||!this.details()?.items.includes(line)||notes.length>500||this.noteDrafts()[line.id]!==notes)return;
    const ctx=this.context(),order=this.details()?.order;
    await this.store.update(line.id,line.quantity,notes.trim()||null);
    if(this.context()===ctx&&this.details()?.order.id===order?.id&&
      (this.details()?.order.version??-1)>(order?.version??-1)&&!this.store.recoveryRequired()){
      this.noteDrafts.update(old=>{const next={...old};if(next[line.id]===notes)delete next[line.id];return next;});
    }
  }
  removeLine(line:OrderLine){
    if(!this.unsaved()&&this.canEdit()&&!this.review()&&this.details()?.items.includes(line))void this.store.remove(line.id);
  }
  readonly slowSave=signal(false);
  private fieldFrame?:number;
  private readonly revealField=()=>{
    if(!this.isWaiter||this.fieldFrame!==undefined)return;
    this.fieldFrame=requestAnimationFrame(()=>{
      this.fieldFrame=undefined;
      const field=document.activeElement;
      if(!(field instanceof HTMLElement)||!this.host.nativeElement.contains(field)||
         !field.matches('textarea,input:not([type=radio],[type=checkbox])'))return;
      const viewport=window.visualViewport;
      const top=viewport?.offsetTop??0;
      const bottom=top+(viewport?.height??window.innerHeight);
      const rect=field.getBoundingClientRect();
      const margin=parseFloat(getComputedStyle(field).scrollMarginTop)||12;
      if(rect.top<top+margin||rect.bottom>bottom-12)
        field.scrollIntoView({block:'center',behavior:'instant'});
    });
  };

  constructor(){
    if(this.isWaiter){
      const host=this.host.nativeElement;
      host.addEventListener('focusin',this.revealField);
      window.visualViewport?.addEventListener('resize',this.revealField);
      window.addEventListener('resize',this.revealField);
      inject(DestroyRef).onDestroy(()=>{
        host.removeEventListener('focusin',this.revealField);
        window.visualViewport?.removeEventListener('resize',this.revealField);
        window.removeEventListener('resize',this.revealField);
        if(this.fieldFrame!==undefined)cancelAnimationFrame(this.fieldFrame);
      });
      effect(cleanup=>{
        if(!this.store.busy()){this.slowSave.set(false);return;}
        const timer=setTimeout(()=>this.slowSave.set(true),800);
        cleanup(()=>clearTimeout(timer));
      });
    }
    const unblock=inject(OutletSelectionService).registerBlocker(()=>this.unsaved());
    inject(DestroyRef).onDestroy(()=>{this.destroyed=true;unblock();if(this.cartFrame!==undefined)cancelAnimationFrame(this.cartFrame);});
    effect(cleanup=>{
      const ctx=this.context();
      this.remoteDirty.set(false);this.noteDrafts.set({});
      if(!ctx)return;
      const invalidate=()=>{if(this.context()===ctx){this.remoteDirty.set(true);if(this.isWaiter)this.customerConfirmed.set(false);}};
      const kitchenChanged=()=>{if(this.context()===ctx){this.kitchenChecked.set(false);this.kitchenRevision.update(n=>n+1);}};
      const stop=this.realtime.connect(ctx.scope.tenantId,ctx.scope.outletId,ctx.scope.userId,invalidate,invalidate,kitchenChanged);
      const timer=setInterval(()=>{invalidate();kitchenChanged();},30000);
      cleanup(()=>{clearInterval(timer);stop();});
    });
    effect(()=>{
      const ctx=this.context(),dirty=this.remoteDirty(),blocked=this.initializingCart()||this.store.busy()||this.store.loading()||this.workspaceLoading()||!!this.review()||!!this.customization()||this.notesEditing()||!!this.pendingCreate()||this.store.recoveryRequired();
      if(ctx&&dirty&&!blocked)untracked(()=>{
        this.remoteDirty.set(false);this.known.set(null);this.workspaceLoading.set(true);
        this.reload.update(n=>n+1);
        if(this.details())void this.store.refresh();
      });
    });
    effect(cleanup=>{
      const key=this.auditKey(),offset=this.auditOffset();this.auditRequest();this.reload();
      this.auditResult.set(null);if(!key)return;
      const sub=this.api.events(key.context.scope,key.id,offset,50).subscribe({next:page=>{
        if(this.auditKey()!==key||this.auditOffset()!==offset)return;
        this.auditResult.set({key,offset,page:validAuditPage(page,offset,50)?page:null,error:validAuditPage(page,offset,50)?'':'Invalid audit response.'});
      },error:e=>{if(this.auditKey()===key&&this.auditOffset()===offset)this.auditResult.set({key,offset,page:null,error:orderError(e)});}});
      cleanup(()=>sub.unsubscribe());
    });
    effect(()=>{
      const ctx=this.context();
      untracked(()=>{this.cartExpanded.set(false);this.waiterCartOpen.set(false);this.pageOffset.set(0);this.known.set(null);this.summaryResult.set(null);this.category.set('');this.search.set('');
        this.customization.set(null);this.review.set(null);this.customerConfirmed.set(false);this.confirmationAttempt.set(null);this.confirmationStorageFailed.set(false);this.feedback.set('');this.attempt.set(null);this.storageError.set('');
        if(ctx&&this.isWaiter)try{const a=readConfirmation(sessionStorage,confirmationKey(ctx.scope,ctx.session));if(a)this.confirmationAttempt.set({context:ctx,...a});}
        catch{this.confirmationStorageFailed.set(true);this.feedback.set('Confirmation recovery invalid. Ordering blocked until verified.');}
        if(ctx)try{const id=readRecovery(sessionStorage,this.key(ctx));if(id)this.attempt.set({context:ctx,id});}
        catch{this.storageError.set('Draft recovery storage is unavailable.');}
      });
    });
    effect(()=>{const ctx=this.context(),d=this.details()?.order;if(ctx&&d)untracked(()=>{const k=this.known();const rows=k?.context===ctx?k.orders:[];this.known.set({context:ctx,orders:[d,...rows.filter(o=>o.id!==d.id)]});});});
    effect(cleanup=>{
      const ctx=this.context();this.reload();this.details()?.order.version;this.details()?.order.id;
      this.summaryResult.set(null);
      if(!ctx)return;
      const sub=this.api.sessionSummaries(ctx.scope,[ctx.session]).pipe(catchError(()=>of([] as SessionOrderSummary[]))).subscribe(rows=>{if(this.context()===ctx)this.summaryResult.set({context:ctx,summary:rows.length===1&&rows[0].sessionId===ctx.session&&rows[0].currency==='INR'?rows[0]:null});});
      cleanup(()=>sub.unsubscribe());
    });
    effect(cleanup=>{
      const ctx=this.context();this.reload();const offset=this.pageOffset();
      // A subscription refresh removes the workspace while the scoped reads run.
      // Resume only the same visit's shortcut, without stealing focus from another control.
      const resume=untracked(()=>{
        if(!this.isWaiter||!ctx||this.current()?.context!==ctx)return;
        const root=this.host.nativeElement;
        const active=root.ownerDocument.activeElement;
        return this.pendingJump??['#pos-menu-search','#session-orders-panel h2','#selected-round']
          .find(selector=>root.querySelector(selector)===active);
      });
      untracked(()=>{this.result.set(null);this.failure.set(null);this.workspaceLoading.set(!!ctx);});
      if(!ctx)return;
      const headers={'X-Tenant-Id':ctx.scope.tenantId,'X-Outlet-Id':ctx.scope.outletId};
      const base=environment.apiBaseUrl+'/tenants/current/menu';
      const sub=forkJoin({
        categories:this.http.get<MenuCategory[]>(base+'/categories',{headers}),
        items:this.http.get<MenuItem[]>(base+'/items',{headers,params:{outletId:ctx.scope.outletId}}),
        prices:this.http.get<EffectivePrices>(environment.apiBaseUrl+'/tenants/current/orders/effective-prices',{headers}),
        page:this.api.list(ctx.scope,ctx.session,offset),
        floor:this.floor.get(ctx.scope.tenantId,ctx.scope.outletId)
      }).subscribe({next:r=>{
        if(this.context()!==ctx)return;
        this.workspaceLoading.set(false);
        const tables=r.floor.filter(t=>t.sessionId===ctx.session&&t.status==='occupied');
        if(!tables.length){this.failure.set({context:ctx,message:'This dining session is no longer active in the selected outlet.'});return;}
        try{
          const menu=this.isWaiter?browseWaiterMenu(r.categories,r.items,ctx.scope,r.prices):browseMenu(r.categories,r.items,ctx.scope,r.prices);
          this.result.set({context:ctx,menu,page:r.page,tables});
          if(resume)this.scrollToControl(resume,true);
        }catch{this.failure.set({context:ctx,message:'Menu pricing could not be verified. Refresh workspace before ordering.'});}
      },error:e=>{if(this.context()===ctx){this.workspaceLoading.set(false);this.failure.set({context:ctx,message:orderError(e)});}}});
      cleanup(()=>sub.unsubscribe());
    });
  }
  changePage(delta:number){if(this.unsaved()||this.store.busy()||this.store.loading()||this.pendingCreate()||!this.current())return;if(delta>0&&!this.current()?.page.hasMore)return;this.customization.set(null);this.review.set(null);this.pageOffset.update(n=>Math.max(0,n+delta*50));}
  refresh(){if(!this.unsaved()&&!this.store.busy()&&!this.store.loading()){this.noteDrafts.set({});this.remoteDirty.set(false);this.workspaceLoading.set(true);this.known.set(null);this.pageOffset.set(0);this.customization.set(null);this.review.set(null);this.feedback.set('');this.reload.update(n=>n+1);if(this.details())void this.store.refresh();}}
  selectOrder(id:string){if(this.unsaved()||this.store.busy()||this.store.loading())return;this.kitchenChecked.set(false);this.kitchenRecorded.set(false);this.kitchenServed.set(false);this.noteDrafts.set({});this.customization.set(null);this.review.set(null);this.feedback.set('');if(!this.confirmationPending()&&!this.pendingCreate()&&!this.store.busy()&&!this.store.loading()&&this.orders().some(o=>o.id===id&&o.sessionId===this.session())){const ctx=this.context();void this.store.open(id,this.session()).then(()=>{if(!this.destroyed&&ctx===this.context()&&this.details()?.order.id===id)this.jumpToWaiterSection('order');});}}
}
