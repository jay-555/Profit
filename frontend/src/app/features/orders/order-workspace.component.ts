import { WaiterPayableComponent } from './waiter-payable.component';
import { WAITER_WORKSPACE_READY } from '../../core/auth/waiter-workspace.guard';
import { OrderKitchenStatusComponent } from './order-kitchen-status.component';
import { CheckoutComponent } from './checkout.component';
import { OrderBillComponent } from './order-bill.component';
import { PosSessionBillingComponent } from '../pos/pos-session-billing.component';
import { PermissionService } from '../../core/auth/permission.service';
import { DiningCustomerComponent } from '../live-tables/dining-customer.component';
import { KotDispatchComponent } from './kot-dispatch.component';
import { ModalComponent } from '../../shared/ui/modal.component';
import { DestroyRef, HostListener, ChangeDetectionStrategy } from '@angular/core';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { forkJoin, catchError, of, firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { MenuCategory, MenuItem } from '../../core/models/menu.models';
import { FirstOrderItem, OrderAuditPage, OrderPage, OrderLine, OrderHeader, SessionOrderSummary } from '../../core/models/order.models';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { LiveTablesService, LiveTable, TakeawaySession, validTakeaway } from '../../core/tenant/live-tables.service';
import { OrderWorkspaceStore, orderError } from './order-workspace.store';
import { CustomDish, validCustomization, estimatedTotal } from './order-customization';
import { browseMenu, browseWaiterMenu, EffectivePrices } from './order-menu';
import { cancellationPresets, cancellationReason } from './order-cancellation';
import { auditLabel, validAuditPage } from './order-audit';
import { ConfirmationAttempt, recoveryKey, readRecovery, waiterDraftChoice, confirmationKey, readConfirmation } from './order-recovery';

@Component({standalone:true,imports:[ModalComponent,RouterLink,CurrencyPipe,DatePipe,NgTemplateOutlet,KotDispatchComponent,DiningCustomerComponent,CheckoutComponent, OrderBillComponent,OrderKitchenStatusComponent,WaiterPayableComponent,PosSessionBillingComponent],providers:[OrderWorkspaceStore,LiveTablesRealtimeService],
  templateUrl:'./order-workspace.component.html',changeDetection: ChangeDetectionStrategy.Eager,styleUrls:['./order-workspace.component.css','./order-dish.css','./order-workspace.pos.css','./order-workspace.pos-dialog.css','./waiter-rounds.css']})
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
  private shownOffset=-1;
  private readonly route=inject(ActivatedRoute);
  readonly isPos=this.route.snapshot.data['pos']===true;
  readonly isWaiter=this.route.snapshot.data['waiter']===true;
  readonly customerConfirmed=signal(false);
  readonly confirmationStorageFailed=signal(false);
  private readonly confirmationAttempt=signal<(ConfirmationAttempt & {context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>})|null>(null);
  readonly confirmationPending=computed(()=>this.confirmationAttempt()?.context===this.context()?this.confirmationAttempt():null);
  readonly sendingRound=signal(false);
  readonly initializingCart=signal(false);
  private destroyed=false;
  readonly cartExpanded=signal(false);
  readonly posSection=signal<'customer'|'menu'|'cart'|'billing'>('customer');
  readonly customerExpanded=signal(true);
  readonly posCustomerAttached=signal(false);
  readonly cartCount=computed(()=>this.details()?.items.reduce((sum,line)=>sum+line.quantity,0)??0);
  readonly draftItemCount=computed(()=>this.details()?.order.status==='draft'?this.cartCount():0);
  readonly draftSubtotal=computed(()=>this.details()?.order.status==='draft'?this.details()?.subtotal??0:0);
  readonly menuLineByItem=computed(()=>{
    const lines=new Map<string,OrderLine>();
    const draft=this.details();
    if(draft?.order.status==='draft'){
      for(const line of draft.items){
        if(!line.variantId&&!line.modifiers.length&&!line.notes&&!lines.has(line.menuItemId))lines.set(line.menuItemId,line);
      }
    }
    return lines;
  });
  readonly canShowCustomer=computed(()=>this.permissions.hasAllPermissions(['guests:read','guests:manage']));
  readonly billingOrder=computed(()=>this.orders().find(order=>order.status==='confirmed'||order.status==='completed'));
  private readonly host:ElementRef<HTMLElement>=inject(ElementRef);
  private readonly itemDialog=viewChild<ElementRef<HTMLDialogElement>>('posItemDialog');
  private readonly reviewDialog=viewChild<ElementRef<HTMLDialogElement>>('posReviewDialog');
  private itemTrigger?:HTMLElement;
  private reviewTrigger?:HTMLElement;
  private cartFrame:number|undefined;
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
      const target=root.querySelector<HTMLElement>(selector);
      if(!target?.getClientRects().length)return;
      target.focus({preventScroll:true});target.scrollIntoView({block:'start',behavior:'auto'});
    });
  }
  async goToPosSection(section:'customer'|'menu'|'cart'|'billing', chooseOrder=true){
    this.posSection.set(section);
    this.cartExpanded.set(section==='cart');
    if(section==='customer')this.customerExpanded.set(true);
    if(chooseOrder&&!this.unsaved()&&!this.confirmationPending()&&!this.pendingCreate()&&!this.store.busy()&&!this.store.loading()){
      const choice=this.draftChoice(),selected=this.details()?.order;
      const target=section==='cart'&&choice.kind==='resume' ? choice.id
        : section==='billing'&&selected?.status!=='confirmed'&&selected?.status!=='completed' ? this.billingOrder()?.id : undefined;
      const ctx=this.context();
      if(target&&target!==selected?.id&&ctx){
        this.clearKitchenStatus();
        await this.store.open(target,ctx.session);
        if(this.destroyed||this.context()!==ctx||this.posSection()!==section)return;
      }
    }
    this.scrollToControl(section==='customer'?'#pos-customer-heading':section==='menu'?'#pos-menu-search'
      :section==='cart'?'#session-orders-panel h2':'#pos-billing-heading');
  }
  browseCartMenu(){this.customerExpanded.set(false);void this.goToPosSection('menu');}
  closeCustomization(){
    if(this.store.busy()||this.initializingCart()||this.pendingFirstItem())return;
    this.customization.set(null);
    if(this.isPos)this.restorePosFocus(this.itemTrigger);
    else this.scrollToControl('#pos-menu-search');
  }
  dismissPosDialog(event:Event,dialog:'item'|'review'){
    event.preventDefault();
    if(dialog==='item')this.closeCustomization();
    else this.closeReview();
  }
  closeReview(){
    if(this.store.busy()||this.sendingRound())return;
    this.review.set(null);
    this.leaveAfterSend.set(false);
    if(this.isPos)this.restorePosFocus(this.reviewTrigger);
  }
  private restorePosFocus(trigger?:HTMLElement){
    if(trigger)requestAnimationFrame(()=>{
      if(!this.destroyed&&trigger.isConnected)trigger.focus({preventScroll:true});
    });
  }
  private syncDialog(dialog:HTMLDialogElement|undefined,visible:boolean){
    if(!dialog?.isConnected||dialog.open===visible)return;
    if(visible)dialog.showModal();else dialog.close();
  }

  private readonly params=toSignal(this.route.paramMap,{initialValue:this.route.snapshot.paramMap});
  private readonly query=toSignal(this.route.queryParamMap,{initialValue:this.route.snapshot.queryParamMap});
  private readonly api=inject(OrdersService);
  private readonly router=inject(Router);
  private readonly floor=inject(LiveTablesService);
  private readonly http=inject(HttpClient);
  readonly session=computed(()=>this.params().get('sessionId')??'');
  readonly context=computed(()=>{
    const scope=this.store.scope(),session=this.session();
    return this.permissions.hasAllPermissions(['orders:read','menu:read','tables:read'])&&scope&&session&&this.query().get('outlet')===scope.outletId?{scope,session}:null;
  });
  private readonly result=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;menu:ReturnType<typeof browseMenu>;page:OrderPage;tables:LiveTable[];takeaway:TakeawaySession|null;visitKind:'dine-in'|'takeaway';pickupToken:string|null}|null>(null);
  /** Remembers the takeaway token after its session closes, so the cashier sees a clear finish message. */
  private readonly lastTakeaway=signal<TakeawaySession|null>(null);
  readonly isTakeaway=computed(()=>!!this.current()?.takeaway||this.current()?.visitKind==='takeaway'||this.lastTakeaway()?.sessionId===this.session());
  readonly takeawayDone=computed(()=>this.error().startsWith('Token ')&&this.lastTakeaway()?.sessionId===this.session());
  readonly leavePrompt=signal(false);
  private readonly leaveAfterSend=signal(false);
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
  private readonly firstItemAttempt=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>; request:FirstOrderItem}|null>(null);
  readonly pendingFirstItem=computed(()=>{const attempt=this.firstItemAttempt();return attempt?.context===this.context()?attempt:null;});
  readonly atomicEntry=computed(()=>this.current()?.page.billingMode==='session');
  readonly sessionBilling=computed(()=>this.atomicEntry()&&this.current()?.visitKind!=='takeaway');
  readonly billingDesk=computed(()=>{
    const scope=this.store.scope();
    return scope?{tenantId:scope.tenantId,outletId:scope.outletId,userId:scope.userId}:null;
  });
  readonly unifiedDispatch=computed(()=>this.current()?.page.unifiedDispatch===true);
  readonly canSendRound=computed(()=>!this.unifiedDispatch()||this.permissions.hasPermission('kot:create'));
  readonly storageError=signal('');
  readonly review=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;id:string;version:number;action:'confirm'|'cancel'}|null>(null);
  readonly reason=signal('');
  readonly presets=cancellationPresets;
  readonly preset=signal('');
  readonly acknowledged=signal(false);
  readonly finalReason=computed(()=>cancellationReason(this.preset(),this.reason()));
  readonly validReview=computed(()=>{const r=this.review(),d=this.details();return !!r&&!!d&&r.context===this.context()&&r.id===d.order.id&&r.version===d.order.version&&(r.action==='confirm'?this.canEdit()&&this.canSendRound()&&d.items.length>0&&(!this.isWaiter||(this.customerConfirmed()&&!this.remoteDirty())):this.canCancel()&&!!this.finalReason()&&this.acknowledged());});
  readonly feedback=signal('');
  private key(ctx:NonNullable<ReturnType<typeof this.context>>){return recoveryKey(ctx.scope,ctx.session);}
  private clearAttempt(ctx:NonNullable<ReturnType<typeof this.context>>,id:string){
    try{const key=this.key(ctx);if(readRecovery(sessionStorage,key)===id)sessionStorage.removeItem(key);}
    catch{this.storageError.set('Could not clear recovery record. Reopen the same draft before creating another.');return;}
    this.attempt.set(null);
  }
  readonly unsaved=computed(()=>this.initializingCart()||this.sendingRound()||!!this.pendingFirstItem()||this.notesEditing()||!!this.customization()||!!this.review());
  canLeave(){return !this.store.busy()&&!this.unsaved();}
  @HostListener('window:beforeunload',['$event'])
  beforeUnload(event:BeforeUnloadEvent){if(!this.canLeave()){event.preventDefault();event.returnValue='';}}
  discardEdits(){if(this.store.busy())return;this.noteDrafts.set({});this.customization.set(null);this.review.set(null);}
  readonly hasUnsentDraft=computed(()=>this.details()?.order.status==='draft'&&(this.details()?.items.length??0)>0);
  leavePos(){
    if(!this.isPos)return;
    if(this.hasUnsentDraft()||this.unsaved()){this.leavePrompt.set(true);return;}
    void this.routerNavigatePos();
  }
  keepEditing(){this.leavePrompt.set(false);}
  async sendAndLeave(){
    this.leavePrompt.set(false);
    if(!this.hasUnsentDraft()){await this.routerNavigatePos();return;}
    this.leaveAfterSend.set(true);
    this.beginReview('confirm');
  }
  async discardAndLeave(){
    const d=this.details();
    this.leavePrompt.set(false);
    if(d?.order.status==='draft'&&this.canCancel()){
      await this.store.cancel('Left without sending');
      if(this.details()?.order.status==='draft'||this.store.recoveryRequired())return;
    }
    await this.routerNavigatePos();
  }
  private async finishLeaveAfterSend(){
    if(!this.leaveAfterSend()||this.hasUnsentDraft()||this.store.recoveryRequired())return;
    this.leaveAfterSend.set(false);
    await this.routerNavigatePos();
  }
  private async routerNavigatePos(){
    const outlet=this.query().get('outlet');
    await this.router.navigate(['/pos'], {queryParams:outlet?{outlet,mode:'bills'}:{mode:'bills'}});
  }
  async repeatLastRound(){
    const ctx=this.context();
    const last= [...this.orders()].reverse().find(order=>order.status==='confirmed');
    if(!ctx||!last||this.unsaved()||this.store.busy())return;
    if(this.details()?.order.status!=='draft'){
      if(this.roundBlock())return;
      await this.createDraft(true);
    }
    if(this.details()?.order.status!=='draft')return;
    const previous=await firstValueFrom(this.api.details(ctx.scope,last.id));
    for(const line of previous.items){
      await this.store.add(crypto.randomUUID(),line.menuItemId,line.quantity,line.notes,line.variantId,line.modifiers.map(mod=>mod.modifierOptionId).filter((id):id is string=>!!id),line.lineTotal/line.quantity);
    }
    this.feedback.set('Last round copied into the current cart.');
  }

  /** Order id waiting to be dispatched after a one-tap Send to kitchen confirms it. */
  readonly sendAfterConfirm=signal<string|null>(null);
  readonly canSendInOneTap=computed(()=>!this.isWaiter&&this.permissions.hasAllPermissions(['orders:update','kot:create']));
  async sendToKitchen(){
    const d=this.details();
    if(!d||d.order.status!=='draft'||!d.items.length||!this.canSendInOneTap()||this.sendAfterConfirm())return;
    this.beginReview('confirm');
    if(!this.review())return;
    this.sendAfterConfirm.set(d.order.id);
    await this.submitReview();
    if(this.details()?.order.id!==d.order.id||this.details()?.order.status!=='confirmed')this.sendAfterConfirm.set(null);
  }
  beginReview(action:'confirm'|'cancel',trigger?:EventTarget|null){
    const d=this.details(),context=this.context();
    if((this.isWaiter&&this.remoteDirty())||this.unsaved()||!context||(action==='cancel'?!this.canCancel():!this.canEdit()||!this.canSendRound())||!d||(action==='confirm'&&!d.items.length))return;
    this.customization.set(null);this.reason.set('');this.preset.set('');this.acknowledged.set(false);this.customerConfirmed.set(false);this.feedback.set('');
    if(this.isPos&&trigger instanceof HTMLElement)this.reviewTrigger=trigger;
    this.review.set({context,id:d.order.id,version:d.order.version,action});
  }
  async submitReview(){
    const ctx=this.context(),d=this.details(),review=this.review();
    if(!ctx||!d||!review||!this.validReview()||(review.action==='cancel'?!this.canCancel():!this.canEdit()))return;
    const reason=this.finalReason();
    if(review.action==='cancel'&&!reason)return;
    if(review.action==='confirm'&&!d.items.length)return;
    if(review.action==='confirm'&&(this.isWaiter||this.unifiedDispatch())){
      const attempt: ConfirmationAttempt = {id:review.id,version:review.version};
      if(this.unifiedDispatch()) attempt.send={operationId:crypto.randomUUID(),version:review.version,
        expectedSubtotal:d.subtotal,customerAcknowledged:this.isWaiter&&this.customerConfirmed()};
      try{sessionStorage.setItem(confirmationKey(ctx.scope,ctx.session),JSON.stringify(attempt));}
      catch{this.confirmationStorageFailed.set(true);this.feedback.set('Confirmation recovery storage unavailable. No confirmation sent.');return;}
      this.confirmationAttempt.set({context:ctx,...attempt});
      if(attempt.send){
        this.review.set(null);this.customerConfirmed.set(false);
        await this.retryRoundSend();
        return;
      }
    }
    this.review.set(null);this.customerConfirmed.set(false);
    if(review.action==='confirm'){
      await this.store.confirm(this.isWaiter?d.subtotal:undefined,this.isWaiter?true:undefined);
    }else await this.store.cancel(reason!);
    const expected=review.action==='confirm'?'confirmed':'cancelled';
    if(this.context()===ctx&&this.details()?.order.id===review.id&&this.details()?.order.status===expected&&!this.store.recoveryRequired()){
      if(this.isWaiter&&!this.clearConfirmation(ctx))return;
      this.feedback.set(this.isWaiter&&expected==='confirmed'?'Order confirmed. Kitchen dispatch is a separate action.':'Order '+expected+'.');
      if(expected==='confirmed')await this.finishLeaveAfterSend();
    }
  }
  async retryRoundSend(){
    const attempt=this.confirmationPending();
    if(!attempt?.send||this.sendingRound()||this.store.busy()||this.store.loading())return;
    const {context,id,send}=attempt;
    this.sendingRound.set(true);
    this.feedback.set('');
    try{
      const receipt=await firstValueFrom(this.api.sendRound(context.scope,id,send).pipe(timeout(15000)));
      if(receipt?.orderId!==id||receipt.version!==send.version+1||!Array.isArray(receipt.ticketIds)||
        !receipt.ticketIds.length||receipt.ticketIds.some(ticket=>typeof ticket!=='string'||!ticket)||
        new Set(receipt.ticketIds).size!==receipt.ticketIds.length)throw new Error('Invalid kitchen send receipt');
      if(this.destroyed||this.context()!==context||!this.clearConfirmation(context))return;
      await this.store.open(id,context.session);
      if(this.destroyed||this.context()!==context)return;
      this.kitchenChecked.set(false);this.kitchenRevision.update(n=>n+1);
      this.remoteDirty.set(false);this.reload.update(n=>n+1);
      this.feedback.set('Round sent to kitchen.');
      await this.finishLeaveAfterSend();
    }catch(error){
      if(this.destroyed||this.context()!==context)return;
      if(error instanceof HttpErrorResponse&&[400,404,409].includes(error.status)){
        if(!this.clearConfirmation(context))return;
        await this.store.open(id,context.session);
        if(this.destroyed||this.context()!==context)return;
        this.reload.update(n=>n+1);
        this.feedback.set(orderError(error));
      }else{
        this.feedback.set('Kitchen send could not be verified. Retry the same send to check the result.');
      }
    }finally{this.sendingRound.set(false);}
  }
  readonly permissions = inject(PermissionService);
  readonly canEdit=computed(()=>this.permissions.hasPermission('orders:update')&&this.draftActionAvailable());
  readonly canCancel = computed(() => !this.isWaiter && this.permissions.hasPermission('orders:cancel') && this.draftActionAvailable());
  private draftActionAvailable(): boolean {
    return !this.confirmationStorageFailed() && !this.confirmationPending() && !this.pendingFirstItem() && (!this.isWaiter||!this.remoteDirty()) && !!this.current() && !!this.details() && !this.workspaceLoading() && this.store.editable() && !this.pendingCreate();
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
    return [...merged.values()];
  });
  private readonly tracksRounds=this.isWaiter||this.isPos;
  readonly additionalRound=computed(()=>this.tracksRounds&&
    ((this.summary()?.confirmedCount??0)>0||this.orders().some(o=>o.status==='confirmed')));
  readonly roundBlock=computed(()=>{
    if(!this.tracksRounds||this.pendingCreate())return '';
    const totals=this.summary();
    if(this.storageError()||this.confirmationStorageFailed()||this.confirmationPending()||this.store.recoveryRequired())
      return 'Recover the previous action before starting a round.';
    if(this.remoteDirty()||this.workspaceLoading()||!this.current()||!totals)
      return 'Waiting for session details. Refresh if this continues.';
    if(!this.permissions.hasAllPermissions(['orders:create','orders:update']))
      return 'You do not have access to start a cart.';
    if(totals.completedCount>0)return 'Billing has started. Check with the cashier.';
    if(totals.draftCount>0||this.details()?.order.status==='draft'||this.draftChoice().kind==='resume')
      return 'Continue the existing draft.';
    if(this.draftChoice().kind!=='create')return 'Review the order pages before starting another cart.';
    if(this.additionalRound()){
      if(this.details()?.order.status!=='confirmed')return 'Select a confirmed round to check its kitchen status.';
      if(!this.kitchenChecked())return 'Verify kitchen status before adding another round.';
      if(!this.kitchenRecorded())return 'Send this round to the kitchen before adding another.';
    }
    return '';
  });
  async createDraft(fromCart=false){
    if(this.tracksRounds&&!this.pendingCreate()&&this.roundBlock())return;
    if(this.confirmationPending()||this.confirmationStorageFailed()||!this.permissions.hasPermission('orders:create') || (!fromCart&&this.unsaved()))return;
    if(!fromCart)this.customization.set(null);
    this.review.set(null);
    const ctx=this.context();
    if(!ctx||!this.current()||this.store.busy()||this.store.loading()||this.store.recoveryRequired()&&!this.pendingCreate())return;
    let a:{context:typeof ctx;id:string};
    try{a={context:ctx,id:readRecovery(sessionStorage,this.key(ctx))??this.pendingCreate()?.id??crypto.randomUUID()};sessionStorage.setItem(this.key(ctx),a.id);this.storageError.set('');}
    catch{this.storageError.set('Draft recovery storage is unavailable. Creation is blocked to avoid duplicate orders.');return;}
    this.attempt.set(a);
    const outcome=await this.store.create(a.id,ctx.session,this.tracksRounds);
    if(this.context()===ctx&&outcome==='rejected'){
      this.clearAttempt(ctx,a.id);this.remoteDirty.set(true);
      // The store already exposes the specific conflict as an alert.
      this.feedback.set('');return;
    }
    if(this.context()===ctx&&this.details()?.order.id===a.id&&!this.store.recoveryRequired()){
      this.clearAttempt(ctx,a.id);
      if(this.isWaiter&&!fromCart&&this.details()?.order.status==='draft'){
        this.category.set('');this.search.set('');this.jumpToWaiterSection('menu');
      }
    }
  }
  private clearConfirmation(ctx:NonNullable<ReturnType<typeof this.context>>){
    try{sessionStorage.removeItem(confirmationKey(ctx.scope,ctx.session));this.confirmationAttempt.set(null);return true;}
    catch{this.confirmationStorageFailed.set(true);this.feedback.set('Cannot clear confirmation recovery. Reload and verify before continuing.');return false;}
  }
  async recover(){
    if(this.confirmationPending()?.send){await this.retryRoundSend();return;}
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
  readonly customization=signal<{item:CustomDish;context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;orderId?:string;version?:number;lineId?:string;originalTotal?:number}|null>(null);
  readonly variant=signal<string|null>(null);
  readonly options=signal<string[]>([]);
  readonly customQuantity=signal(1);
  readonly customNotes=signal('');
  readonly customValid=computed(()=>{
    const c=this.customization(),d=this.details();
    return !!c&&c.context===this.context()&&this.current()?.menu.items.includes(c.item)===true&&
      (c.orderId ? this.canEdit()&&c.orderId===d?.order.id&&c.version===d?.order.version :
        this.atomicEntry()?this.canStartAtomic():this.isPos&&!this.initializingCart()&&this.canStartCart())&&
      validCustomization(c.item,this.variant(),this.options(),this.customQuantity(),this.customNotes());
  });
  readonly estimate=computed(()=>{const c=this.customization();return c?estimatedTotal(c.item,this.variant(),this.options(),this.customQuantity()):0;});
  groupCount(id:string){return this.customization()?.item.groups.find(g=>g.id===id)?.options.filter(o=>this.options().includes(o.id)).length??0;}
  toggleOption(id:string,checked:boolean){
    const c=this.customization(),g=c?.item.groups.find(g=>g.options.some(o=>o.id===id&&o.isAvailable));
    if(!g)return;
    this.options.update(ids=>!checked?ids.filter(x=>x!==id):ids.includes(id)||ids.length>=100||ids.filter(x=>g.options.some(o=>o.id===x)).length>=g.maxSelections?ids:[...ids,id]);
  }
  editCustomization(line:OrderLine,trigger?:EventTarget|null){
    const context=this.context(),d=this.details(),item=this.current()?.menu.items.find(i=>i.id===line.menuItemId);
    if(this.unsaved()||!context||!d||!this.canEdit()||!d.items.includes(line)||!item?.available)return;
    this.review.set(null);
    this.variant.set(item.variants.some(v=>v.id===line.variantId&&v.isAvailable)?line.variantId:null);
    this.options.set(line.modifiers.flatMap(m=>m.modifierOptionId&&item.groups.some(g=>g.options.some(o=>o.id===m.modifierOptionId&&o.isAvailable))?[m.modifierOptionId]:[]));
    this.customQuantity.set(line.quantity);this.customNotes.set(line.notes??'');
    if(this.isPos&&trigger instanceof HTMLElement)this.itemTrigger=trigger;
    this.customization.set({item,context,orderId:d.order.id,version:d.order.version,lineId:line.id,originalTotal:line.lineTotal});
    if(!this.isPos)this.scrollToControl('#pos-customization-title');
  }
  async submitCustomization(){
    let c=this.customization();if(!c||!this.customValid())return;
    if (!c.orderId && this.atomicEntry()) {
      await this.startFirstItem(c.item, this.customQuantity(), this.customNotes().trim() || null,
        this.variant(), [...this.options()], this.estimate());
      return;
    }
    if(!c.orderId){
      const catalog=this.current();
      if(!catalog||!await this.prepareCart(catalog)||this.customization()!==c)return;
      const draft=this.details()?.order;
      if(!draft)return;
      c={...c,orderId:draft.id,version:draft.version};
      this.customization.set(c);
    }
    const id=c.lineId??crypto.randomUUID();
    const reviewedTotal=this.isWaiter||this.isPos?this.estimate():undefined;
    if(c.lineId)await this.store.customize(id,this.customQuantity(),this.customNotes().trim()||null,this.variant(),[...this.options()],reviewedTotal);
    else await this.store.add(id,c.item.id,this.customQuantity(),this.customNotes().trim()||null,this.variant(),[...this.options()],reviewedTotal);
    if(this.customization()===c&&!this.store.recoveryRequired()&&(this.details()?.order.version??-1)>(c.version??-1)&&this.details()?.items.some(i=>i.id===id))this.closeCustomization();
  }
  private readonly canStartAtomic=computed(()=>this.atomicEntry()&&!this.initializingCart()&&!this.pendingFirstItem()&&
    !this.remoteDirty()&&!this.workspaceLoading()&&!this.store.busy()&&!this.store.loading()&&!this.store.recoveryRequired()&&
    !this.pendingCreate()&&!this.confirmationPending()&&!this.confirmationStorageFailed()&&!this.storageError()&&
    this.details()?.order.status!=='draft'&&this.permissions.hasPermission('orders:update'));

  private async startFirstItem(item: CustomDish, quantity: number, notes: string | null, variantId: string | null,
    modifierOptionIds: string[], expectedLineTotal: number) {
    const context=this.context();
    if(!context || !this.canStartAtomic()) return;
    this.firstItemAttempt.set({context,request:{operationId:crypto.randomUUID(),itemId:crypto.randomUUID(),menuItemId:item.id,
      quantity,notes,variantId,modifierOptionIds,expectedLineTotal}});
    await this.retryFirstItem();
  }

  async retryFirstItem() {
    const attempt=this.pendingFirstItem();
    if(!attempt || this.initializingCart() || this.store.busy() || this.store.loading()) return;
    this.initializingCart.set(true);
    this.feedback.set('');
    const {context,request}=attempt;
    try {
      const receipt=await firstValueFrom(this.api.addFirstItem(context.scope,context.session,request));
      if(!receipt?.orderId || receipt.itemId!==request.itemId || !Number.isSafeInteger(receipt.version) || receipt.version<1)
        throw new Error('Unexpected first item receipt');
      if(this.destroyed||this.context()!==context) return;
      this.firstItemAttempt.set(null);
      this.customization.set(null);
      await this.store.open(receipt.orderId,context.session);
      if(this.context()===context) { this.remoteDirty.set(false); this.reload.update(n=>n+1); }
    } catch(error) {
      if(this.destroyed||this.context()!==context) return;
      if(error instanceof HttpErrorResponse && [400,409].includes(error.status)) {
        this.firstItemAttempt.set(null);
        this.feedback.set(orderError(error));
      } else {
        this.feedback.set('The first item could not be verified. Retry the same item before continuing.');
      }
    } finally { this.initializingCart.set(false); }
  }
  readonly draftChoice=computed(()=>{const data=this.current(),ctx=this.context();return data&&ctx?waiterDraftChoice(data.page,ctx.session):{kind:'choose' as const};});
  readonly canStartCart=computed(()=>(this.isWaiter&&!this.details()||this.isPos&&this.details()?.order.status!=='draft')&&
    !this.confirmationPending()&&!this.confirmationStorageFailed()&&!!this.current()&&!this.remoteDirty()&&!this.workspaceLoading()&&
    !this.store.busy()&&!this.store.loading()&&!this.store.recoveryRequired()&&!this.pendingCreate()&&!this.storageError()&&
    this.permissions.hasPermission('orders:update')&&(this.draftChoice().kind==='resume'||
      (this.permissions.hasPermission('orders:create')&&this.draftChoice().kind==='create'&&!this.roundBlock())));
  readonly canAddDish=computed(()=>!this.unsaved()&&(this.canEdit()||(this.atomicEntry()?this.canStartAtomic():this.canStartCart())));
  private async prepareCart(catalog:NonNullable<ReturnType<typeof this.current>>){
    if(this.canEdit())return true;
    const ctx=this.context();
    if(!ctx||!this.canStartCart())return false;
    this.initializingCart.set(true);
    try{
      const choice=this.draftChoice();
      if(choice.kind==='resume'&&choice.id){this.clearKitchenStatus();await this.store.open(choice.id,ctx.session);}
      else if(choice.kind==='create')await this.createDraft(true);
      if(!this.destroyed&&this.context()===ctx&&this.current()===catalog&&this.canEdit())return true;
      if(!this.destroyed&&this.context()===ctx&&!this.store.error())this.feedback.set('Review the recovered cart and select the dish again.');
      return false;
    }finally{this.initializingCart.set(false);}
  }

  async addDish(id:string,customise=false,trigger?:EventTarget|null){
    const ctx=this.context(),catalog=this.current(),item=catalog?.menu.items.find(i=>i.id===id);
    if(!ctx||!catalog||!item?.available||!this.canAddDish()||this.review())return;
    if(item.openPrice){this.feedback.set(`${item.name} has an open price. Add it from the table ticket so the price can be entered.`);return;}
    if((this.isPos||this.atomicEntry())&&(item.requiresSelection||customise)){
      const draft=this.canEdit()?this.details()?.order:undefined;
      if(this.isPos&&trigger instanceof HTMLElement)this.itemTrigger=trigger;
      this.variant.set(null);this.options.set([]);this.customQuantity.set(1);this.customNotes.set('');
      this.customization.set({item,context:ctx,orderId:draft?.id,version:draft?.version});
      if(!this.isPos)this.scrollToControl('#pos-customization-title');
      return;
    }
    if(this.atomicEntry()&&!this.canEdit()){
      await this.startFirstItem(item,1,null,null,[],item.price);
      return;
    }
    if(!await this.prepareCart(catalog))return;
    if(this.destroyed||this.context()!==ctx||this.current()!==catalog||!this.canEdit())return;
    if(item.requiresSelection||customise){const context=this.context(),d=this.details();if(!context||!d)return;this.variant.set(null);this.options.set([]);this.customQuantity.set(1);this.customNotes.set('');this.customization.set({item,context,orderId:d.order.id,version:d.order.version});this.scrollToControl('#pos-customization-title');return;}
    await this.store.add(crypto.randomUUID(),id,1,null,null,[],this.isWaiter||this.isPos?item.price:undefined);
  }
  decreaseFromMenu(line:OrderLine){
    if(line.quantity===1)this.removeLine(line);
    else this.changeQuantity(line,-1);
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
  constructor(){
    effect(()=>this.syncDialog(this.itemDialog()?.nativeElement,!!this.customization()));
    effect(()=>this.syncDialog(this.reviewDialog()?.nativeElement,!!this.review()));
    effect(()=>{
      const ctx=this.context(), params=this.query();
      const orderId=params.get('order'), section=params.get('section');
      if(!ctx||!this.isPos||!orderId||!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(orderId))return;
      untracked(()=>void this.openBillLink(ctx,orderId,section));
    });
    effect(()=>{
      const ctx=this.context(),choice=this.draftChoice(),selected=this.details()?.order;
      if(!this.isPos||!ctx||this.query().get('order')||selected?.sessionId===ctx.session)return;
      if(choice.kind!=='resume'||!choice.id||this.store.busy()||this.store.loading()||this.unsaved()||this.pendingCreate()||this.confirmationPending())return;
      const id=choice.id;
      untracked(()=>void this.store.open(id,ctx.session));
    });
    const unblock=inject(OutletSelectionService).registerBlocker(()=>this.unsaved());
    inject(DestroyRef).onDestroy(()=>{this.destroyed=true;unblock();if(this.cartFrame!==undefined)cancelAnimationFrame(this.cartFrame);});
    effect(cleanup=>{
      const ctx=this.context();
      this.remoteDirty.set(false);this.noteDrafts.set({});
      if(!ctx)return;
      const invalidate=()=>{if(this.context()===ctx){this.remoteDirty.set(true);if(this.isWaiter)this.customerConfirmed.set(false);}};
      const kitchenChanged=()=>{if(this.context()===ctx){this.kitchenChecked.set(false);this.kitchenRevision.update(n=>n+1);}};
      const stop=this.realtime.connect(ctx.scope.tenantId,ctx.scope.outletId,ctx.scope.userId,invalidate,invalidate,kitchenChanged);
      // Live updates cover changes while subscribed; poll only as a fallback.
      const timer=setInterval(()=>{if(this.realtime.state()!=='subscribed'){invalidate();kitchenChanged();}},30000);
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
      untracked(()=>{this.cartExpanded.set(false);this.customerExpanded.set(true);this.posCustomerAttached.set(false);this.posSection.set(this.canShowCustomer()?'customer':'menu');this.pageOffset.set(0);this.known.set(null);this.summaryResult.set(null);this.category.set('');this.search.set('');
        this.customization.set(null);this.review.set(null);this.customerConfirmed.set(false);this.confirmationAttempt.set(null);this.confirmationStorageFailed.set(false);this.feedback.set('');this.attempt.set(null);this.storageError.set('');
        if(ctx)try{const a=readConfirmation(sessionStorage,confirmationKey(ctx.scope,ctx.session));if(a)this.confirmationAttempt.set({context:ctx,...a});}
        catch{this.confirmationStorageFailed.set(true);this.feedback.set('Confirmation recovery invalid. Ordering blocked until verified.');}
        if(ctx)try{const id=readRecovery(sessionStorage,this.key(ctx));if(id)this.attempt.set({context:ctx,id});}
        catch{this.storageError.set('Draft recovery storage is unavailable.');}
      });
    });
    effect(()=>{const ctx=this.context(),d=this.details()?.order;if(ctx&&d)untracked(()=>{const k=this.known();const rows=k?.context===ctx?k.orders:[];this.known.set({context:ctx,orders:[d,...rows.filter(o=>o.id!==d.id)]});});});
    effect(cleanup=>{
      const ctx=this.context();this.reload();this.details()?.order.version;this.details()?.order.id;
      // Keep the totals on screen while the same session refreshes in the background.
      if(untracked(()=>this.summaryResult()?.context)!==ctx)this.summaryResult.set(null);
      if(!ctx)return;
      const sub=this.api.sessionSummaries(ctx.scope,[ctx.session]).pipe(catchError(()=>of([] as SessionOrderSummary[]))).subscribe(rows=>{if(this.context()===ctx)this.summaryResult.set({context:ctx,summary:rows.length===1&&rows[0].sessionId===ctx.session&&rows[0].currency==='INR'?rows[0]:null});});
      cleanup(()=>sub.unsubscribe());
    });
    effect(cleanup=>{
      const ctx=this.context();this.reload();const offset=this.pageOffset();
      // A background refresh of the same order page keeps the current workspace on screen and swaps it in place.
      const sameView=untracked(()=>{const shown=this.result();return !!ctx&&!!shown&&shown.context===ctx&&this.shownOffset===offset;});
      // Resume only the same visit's shortcut, without stealing focus from another control.
      const resume=sameView?undefined:untracked(()=>{
        if(!this.isWaiter||!ctx||this.current()?.context!==ctx)return;
        const root=this.host.nativeElement;
        const active=root.ownerDocument.activeElement;
        return this.pendingJump??['#pos-menu-search','#session-orders-panel h2','#selected-round']
          .find(selector=>root.querySelector(selector)===active);
      });
      untracked(()=>{if(!sameView){this.result.set(null);this.failure.set(null);}this.workspaceLoading.set(!!ctx);});
      if(!ctx)return;
      const headers={'X-Tenant-Id':ctx.scope.tenantId,'X-Outlet-Id':ctx.scope.outletId};
      const base=environment.apiBaseUrl+'/tenants/current/menu';
      const sub=forkJoin({
        categories:this.http.get<MenuCategory[]>(base+'/categories',{headers}),
        items:this.http.get<MenuItem[]>(base+'/items',{headers,params:{outletId:ctx.scope.outletId}}),
        prices:this.http.get<EffectivePrices>(environment.apiBaseUrl+'/tenants/current/orders/effective-prices',{headers}),
        page:this.api.list(ctx.scope,ctx.session,offset),
        floor:this.floor.get(ctx.scope.tenantId,ctx.scope.outletId),
        // Takeaway sessions have no table; a 404 (takeaway off) or older API simply means none.
        takeaways:this.floor.readTakeaways({tenantId:ctx.scope.tenantId,outletId:ctx.scope.outletId}).pipe(catchError(()=>of([] as TakeawaySession[]))),
        visit:this.api.visit(ctx.scope,ctx.session).pipe(catchError(()=>of(null)))
      }).subscribe({next:r=>{
        if(this.context()!==ctx)return;
        this.workspaceLoading.set(false);
        const visit=r.visit;
        const tables=r.floor.filter(t=>t.sessionId===ctx.session&&t.status==='occupied');
        const listed=tables.length?null:(Array.isArray(r.takeaways)?r.takeaways:[]).find(t=>validTakeaway(t)&&t.sessionId===ctx.session)??null;
        const visitTakeaway=!tables.length&&visit?.kind==='takeaway';
        const closedToken=this.lastTakeaway()?.sessionId===ctx.session?this.lastTakeaway()!.tokenNumber:null;
        if(!tables.length&&!listed&&!visitTakeaway){this.result.set(null);this.failure.set({context:ctx,message:closedToken!==null?`Token ${closedToken} is complete and closed. Start the next takeaway from the POS.`:'This dining session is no longer active in the selected outlet.'});return;}
        if(listed)this.lastTakeaway.set(listed);
        const token=listed?String(listed.tokenNumber):visit?.pickupToken??null;
        try{
          const menu=this.isWaiter?browseWaiterMenu(r.categories,r.items,ctx.scope,r.prices):browseMenu(r.categories,r.items,ctx.scope,r.prices);
          this.failure.set(null);this.shownOffset=offset;
          // Takeaway has no table; a counter placeholder keeps the table-based panels working.
          this.result.set({context:ctx,menu,page:r.page,tables:tables.length?tables:[{tableId:'takeaway',areaId:'counter',areaName:'Counter',label:token?('Token '+token):'Takeaway',seats:1,status:'occupied',version:1,sessionId:ctx.session,guestCount:visit?.guestCount??1}],takeaway:listed,visitKind:tables.length?'dine-in':'takeaway',pickupToken:token});
          if(resume)this.scrollToControl(resume,true);
        }catch{this.result.set(null);this.failure.set({context:ctx,message:'Menu pricing could not be verified. Refresh workspace before ordering.'});}
      },error:e=>{if(this.context()===ctx){this.workspaceLoading.set(false);this.failure.set({context:ctx,message:orderError(e)});}}});
      cleanup(()=>sub.unsubscribe());
    });
  }
  private async openBillLink(ctx:NonNullable<ReturnType<typeof this.context>>,orderId:string,section:string|null){
    if(this.confirmationPending()||this.pendingCreate()||this.unsaved())return;
    this.clearKitchenStatus();
    await this.store.open(orderId,ctx.session);
    if(this.destroyed||this.context()!==ctx||this.details()?.order.id!==orderId)return;
    await this.goToPosSection(section==='billing'&&this.permissions.hasPermission('billing:read')?'billing':'cart',false);
  }
  changePage(delta:number){if(this.unsaved()||this.store.busy()||this.store.loading()||this.pendingCreate()||!this.current())return;if(delta>0&&!this.current()?.page.hasMore)return;this.customization.set(null);this.review.set(null);this.pageOffset.update(n=>Math.max(0,n+delta*50));}
  refresh(){if(!this.unsaved()&&!this.store.busy()&&!this.store.loading()){this.noteDrafts.set({});this.remoteDirty.set(false);this.workspaceLoading.set(true);this.known.set(null);this.pageOffset.set(0);this.customization.set(null);this.review.set(null);this.feedback.set('');this.reload.update(n=>n+1);if(this.details())void this.store.refresh();}}
  private clearKitchenStatus(){
    this.kitchenChecked.set(false);this.kitchenRecorded.set(false);this.kitchenServed.set(false);
  }
  selectOrder(id:string){if(this.unsaved()||this.store.busy()||this.store.loading())return;this.clearKitchenStatus();this.noteDrafts.set({});this.customization.set(null);this.review.set(null);this.feedback.set('');if(!this.confirmationPending()&&!this.pendingCreate()&&!this.store.busy()&&!this.store.loading()&&this.orders().some(o=>o.id===id&&o.sessionId===this.session())){const ctx=this.context();void this.store.open(id,this.session()).then(()=>{if(!this.destroyed&&ctx===this.context()&&this.details()?.order.id===id)this.jumpToWaiterSection('order');});}}
}
