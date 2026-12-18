import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { OrderKitchenStatusComponent } from './order-kitchen-status.component';
import { CheckoutComponent } from './checkout.component';
import { PermissionService } from '../../core/auth/permission.service';
import { DiningCustomerComponent } from '../live-tables/dining-customer.component';
import { KotDispatchComponent } from './kot-dispatch.component';
import { DestroyRef, HostListener, ChangeDetectionStrategy } from '@angular/core';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, ElementRef, viewChild, computed, effect, inject, signal, untracked } from '@angular/core';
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
import { browseMenu, EffectivePrices } from './order-menu';
import { cancellationPresets, cancellationReason } from './order-cancellation';
import { auditLabel, validAuditPage } from './order-audit';
import { recoveryKey, readRecovery } from './order-recovery';

@Component({standalone:true,imports:[OperationsHeaderComponent,RouterLink,CurrencyPipe,DatePipe,KotDispatchComponent,DiningCustomerComponent,CheckoutComponent,OrderKitchenStatusComponent],providers:[OrderWorkspaceStore,LiveTablesRealtimeService],
  templateUrl:'./order-workspace.component.html',changeDetection: ChangeDetectionStrategy.Eager,styleUrls:['./order-workspace.component.css','./order-workspace.pos.css']})
export class OrderWorkspaceComponent {
  private readonly checkout = viewChild(CheckoutComponent);
  readonly store=inject(OrderWorkspaceStore);
  readonly outlets = inject(OutletSelectionService);
  readonly sessionLabel = computed(() => {
    const tables = this.current()?.tables ?? [];
    if (!tables.length) return 'Dine-in orders';
    const first = tables[0];
    return [first.areaName, tables.map(t => t.label).join(', '),
      first.guestCount == null ? '' : first.guestCount + (first.guestCount === 1 ? ' guest' : ' guests')
    ].filter(Boolean).join(' · ');
  });
  readonly realtime=inject(LiveTablesRealtimeService);
  readonly remoteDirty=signal(false);
  private readonly syncRequest=signal(0);
  private readonly floorRevision=signal(0);
  private readonly billingDirty=signal(false);
  readonly syncWarning=signal('');
  readonly kitchenRevision=signal(0);
  private readonly dispatch = viewChild(KotDispatchComponent);
  private readonly sendOrder = signal<string|null>(null);
  readonly sendOnConfirm = computed(() => this.isPos && this.permissions.hasPermission('kot:create'));
  readonly sending = computed(() => !!this.sendOrder() || !!this.dispatch()?.busy());
  readonly kitchenRecorded=signal(false);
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
  readonly cartExpanded=signal(false);
  readonly cartCount=computed(()=>this.details()?.items.reduce((sum,line)=>sum+line.quantity,0)??0);
  private readonly host:ElementRef<HTMLElement>=inject(ElementRef);
  private cartFrame:number|undefined;
  private scrollToControl(selector:string){
    if(!this.isPos)return;
    if(this.cartFrame!==undefined)cancelAnimationFrame(this.cartFrame);
    this.cartFrame=requestAnimationFrame(()=>{
      this.cartFrame=undefined;
      const root:HTMLElement=this.host.nativeElement;
      const toggle=root.querySelector<HTMLElement>('.pos-cart-toggle');
      if(!toggle||!toggle.getClientRects().length)return;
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
  closeCustomization(){const editing=!!this.customization()?.lineId;this.customization.set(null);if(editing&&this.isPos){this.cartExpanded.set(true);this.scrollToControl('#session-orders-panel h2');}else this.scrollToControl('#pos-menu-search');}

  private readonly params=toSignal(this.route.paramMap,{initialValue:this.route.snapshot.paramMap});
  private readonly query=toSignal(this.route.queryParamMap,{initialValue:this.route.snapshot.queryParamMap});
  private readonly api=inject(OrdersService);
  private readonly floor=inject(LiveTablesService);
  private readonly http=inject(HttpClient);
  readonly session=computed(()=>this.params().get('sessionId')??'');
  readonly context=computed(()=>{
    const scope=this.store.scope(),session=this.session();
    return this.permissions.hasAllPermissions(['orders:read','menu:read','tables:read'])&&scope&&session&&this.query().get('outlet')===scope.outletId?{scope,session}:null;
  },{equal:(a,b)=>a===b || (!!a && !!b && a.scope===b.scope && a.session===b.session)});
  private readonly result=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;menu:ReturnType<typeof browseMenu>;page:OrderPage;tables:LiveTable[]}|null>(null);
  private readonly failure=signal<{context:NonNullable<ReturnType<OrderWorkspaceComponent['context']>>;message:string}|null>(null);
  private readonly reload=signal(0);
  readonly current=computed(()=>{const r=this.result();return r&&r.context===this.context()?r:null;});
  readonly error=computed(()=>{const f=this.failure();return f&&f.context===this.context()?f.message:'';});
  readonly category=signal('');
  readonly search=signal('');
  readonly availableOnly = signal(false);
  clearMenuFilters() {
    this.availableOnly.set(false);
    this.search.set('');
    this.category.set('');
  }
  readonly visible=computed(()=>this.current()?.menu.items.filter(i=>(!this.availableOnly() || i.available)&&(!this.category()||i.categoryId===this.category())&&i.name.toLowerCase().includes(this.search().trim().toLowerCase()))??[]);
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
  readonly validReview=computed(()=>{const r=this.review(),d=this.details();return !!r&&!!d&&r.context===this.context()&&r.id===d.order.id&&r.version===d.order.version&&(r.action==='confirm'?this.canEdit()&&d.items.length>0:this.canCancel()&&!!this.finalReason()&&this.acknowledged());});
  readonly feedback=signal('');
  private key(ctx:NonNullable<ReturnType<typeof this.context>>){return recoveryKey(ctx.scope,ctx.session);}
  private clearAttempt(ctx:NonNullable<ReturnType<typeof this.context>>,id:string){
    try{const key=this.key(ctx);if(readRecovery(sessionStorage,key)===id)sessionStorage.removeItem(key);}
    catch{this.storageError.set('Could not clear recovery record. Reopen the same draft before creating another.');return;}
    this.attempt.set(null);
  }
  readonly unsaved=computed(()=>this.notesEditing()||!!this.customization()||!!this.review());
  canLeave(){return !this.sending()&&!this.store.busy()&&!this.unsaved();}
  @HostListener('window:beforeunload',['$event'])
  beforeUnload(event:BeforeUnloadEvent){if(!this.canLeave()){event.preventDefault();event.returnValue='';}}
  discardEdits(){if(this.store.busy())return;this.noteDrafts.set({});this.customization.set(null);this.review.set(null);}

  beginReview(action:'confirm'|'cancel'){
    const d=this.details(),context=this.context();
    if(this.unsaved()||!context||(action==='cancel'?!this.canCancel():!this.canEdit())||!d||(action==='confirm'&&!d.items.length))return;
    this.customization.set(null);this.reason.set('');this.preset.set('');this.acknowledged.set(false);this.feedback.set('');
    this.review.set({context,id:d.order.id,version:d.order.version,action});
  }
  async submitReview(){
    const ctx=this.context(),d=this.details(),review=this.review();
    if(!ctx||!d||!review||!this.validReview()||(review.action==='cancel'?!this.canCancel():!this.canEdit()))return;
    const reason=this.finalReason();
    if(review.action==='cancel'&&!reason)return;
    if(review.action==='confirm'&&!d.items.length)return;
    this.review.set(null);
    if(review.action==='confirm')await this.store.confirm();else await this.store.cancel(reason!);
    const expected=review.action==='confirm'?'confirmed':'cancelled';
    if(this.context()===ctx&&this.details()?.order.id===review.id&&this.details()?.order.status===expected&&!this.store.recoveryRequired())
    {
      if (expected === 'confirmed' && this.sendOnConfirm()) {
        this.feedback.set('Order confirmed. Sending to kitchen…');
        this.sendOrder.set(review.id);
      } else this.feedback.set('Order '+expected+'.');
    }
  }
  readonly permissions = inject(PermissionService);
  readonly canEdit=computed(()=>this.permissions.hasPermission('orders:update')&&this.draftActionAvailable());
  readonly canCancel = computed(() => this.permissions.hasPermission('orders:cancel') && this.draftActionAvailable());
  private draftActionAvailable(): boolean {
    return !!this.current() && !!this.details() && !this.workspaceLoading() && this.store.editable() && !this.pendingCreate();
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
  async createDraft(){
    if(this.sending()||!this.permissions.hasPermission('orders:create') || this.unsaved())return;
    this.customization.set(null);this.review.set(null);
    const ctx=this.context();
    if(!ctx||!this.current()||this.store.busy()||this.store.loading()||this.store.recoveryRequired()&&!this.pendingCreate())return;
    let a:{context:typeof ctx;id:string};
    try{a={context:ctx,id:readRecovery(sessionStorage,this.key(ctx))??this.pendingCreate()?.id??crypto.randomUUID()};sessionStorage.setItem(this.key(ctx),a.id);this.storageError.set('');}
    catch{this.storageError.set('Draft recovery storage is unavailable. Creation is blocked to avoid duplicate orders.');return;}
    this.attempt.set(a);
    await this.store.create(a.id,ctx.session);
    if(this.context()===ctx&&this.details()?.order.id===a.id&&!this.store.recoveryRequired())this.clearAttempt(ctx,a.id);
  }
  async recover(){
    if(this.unsaved())return;
    this.customization.set(null);
    const ctx=this.context();
    if(!ctx||!this.current()||this.store.busy()||this.store.loading())return;
    const pending=this.pendingCreate();
    this.review.set(null);this.feedback.set('');
    if(pending)await this.store.open(pending.id,this.session());else await this.store.refresh();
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
    if(c.lineId)await this.store.customize(id,this.customQuantity(),this.customNotes().trim()||null,this.variant(),[...this.options()]);
    else await this.store.add(id,c.item.id,this.customQuantity(),this.customNotes().trim()||null,this.variant(),[...this.options()]);
    if(this.customization()===c&&!this.store.recoveryRequired()&&(this.details()?.order.version??-1)>c.version&&this.details()?.items.some(i=>i.id===id))this.closeCustomization();
  }
  readonly canStart = computed(() => this.isPos && !!this.current() && !this.current()?.page.hasMore &&
    this.offset() === 0 && !this.details() && !this.orders().some(o => o.status === 'draft' || o.status === 'confirmed') &&
    !this.pendingCreate() && !this.store.busy() && !this.store.loading() && !this.workspaceLoading() &&
    !this.store.recoveryRequired() && this.permissions.hasAllPermissions(['orders:create','orders:update']));
  async addDish(id:string){
    if (this.canStart() && !this.unsaved() && this.current()?.menu.items.some(i => i.id === id && i.available)) {
      const ctx = this.context();
      await this.createDraft();
      if (ctx !== this.context()) return;
    }
    const item=this.current()?.menu.items.find(i=>i.id===id);
    if(this.unsaved()||!this.canEdit()||!item?.available||this.review())return;
    if(item.requiresSelection){const context=this.context(),d=this.details();if(!context||!d)return;this.variant.set(null);this.options.set([]);this.customQuantity.set(1);this.customNotes.set('');this.customization.set({item,context,orderId:d.order.id,version:d.order.version});this.scrollToControl('#pos-customization-title');return;}
    void this.store.add(crypto.randomUUID(),id,1);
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
    const unblock=this.outlets.registerBlocker(()=>this.unsaved() || this.sending());
    effect(() => {
      const id = this.sendOrder(), panel = this.dispatch();
      if (!id || !panel || panel.orderId() !== id || panel.disabled()) return;
      untracked(() => {
        this.sendOrder.set(null);
        panel.review.set(true);
        void panel.send().then(() => {
          if (this.dispatch() === panel && panel.orderId() === id)
            this.feedback.set(panel.attempt()?.tickets ? 'Sent to kitchen.' : 'Order confirmed. Check kitchen dispatch below before leaving.');
        });
      });
    });
    inject(DestroyRef).onDestroy(()=>{unblock();if(this.cartFrame!==undefined)cancelAnimationFrame(this.cartFrame);});
    effect(cleanup=>{
      const ctx=this.context();
      this.remoteDirty.set(false);this.billingDirty.set(false);
      this.syncWarning.set('');this.noteDrafts.set({});this.clearMenuFilters();
      if(!ctx)return;
      const invalidate=()=>{if(this.context()===ctx)this.remoteDirty.set(true);};
      const kitchenChanged=()=>{if(this.context()===ctx)this.kitchenRevision.update(n=>n+1);};
      const floorChanged=()=>{if(this.context()===ctx)this.floorRevision.update(n=>n+1);};
      const billChanged=()=>{if(this.context()===ctx)this.billingDirty.set(true);};
      const stop=this.realtime.connect(ctx.scope.tenantId,ctx.scope.outletId,ctx.scope.userId,floorChanged,invalidate,kitchenChanged,billChanged);
      cleanup(stop);
    });
    effect(()=>{
      const ctx=this.context(),dirty=this.remoteDirty(),blocked=this.sending()||this.checkout()?.pauseRefresh()||this.store.busy()||this.store.loading()||this.workspaceLoading()||!!this.review()||!!this.customization()||this.notesEditing()||!!this.pendingCreate()||this.store.recoveryRequired();
      if(!ctx || blocked)return;
      if(dirty){
        this.remoteDirty.set(false);
        this.syncRequest.update(n=>n+1);
      }
      if(this.billingDirty()){
        this.billingDirty.set(false);
        untracked(()=>this.checkout()?.syncBilling());
      }
    });
    effect(cleanup=>{
      if(!this.floorRevision())return;
      untracked(()=>{
        const ctx=this.context();
        if(!ctx || !this.current())return;
        const sub=this.floor.get(ctx.scope.tenantId,ctx.scope.outletId).subscribe({
          next:floor=>{
            const current=this.current();
            if(this.context()!==ctx || !current)return;
            const tables=floor.filter(t=>t.sessionId===ctx.session && t.status==='occupied');
            if(!tables.length){
              this.failure.set({context:ctx,message:'This table session has closed. Return to the floor to continue.'});
              return;
            }
            this.result.set({...current,tables});
          },
          error:()=>{if(this.context()===ctx)this.syncWarning.set('Table update failed. Refresh to verify the session.');}
        });
        cleanup(()=>sub.unsubscribe());
      });
    });
    // A local write already returned the updated cart. Only read details again
    // when a newer revision arrives from another terminal.
    effect(cleanup=>{
      if(!this.syncRequest())return;
      untracked(()=>{
        const ctx=this.context(), offset=this.pageOffset();
        if(!ctx || !this.current())return;
        const sub=this.api.list(ctx.scope,ctx.session,offset).subscribe({
          next:page=>{
            const current=this.current();
            if(this.context()!==ctx || !current || this.pageOffset()!==offset || this.workspaceLoading())return;
            this.result.set({...current,page});
            const selected=this.details()?.order;
            if(!selected)return;
            const latest=page.orders.find(o=>o.id===selected.id);
            if(latest && latest.version<=selected.version)return;
            if(this.store.busy() || this.store.loading() || this.unsaved() || this.sending() || this.checkout()?.pauseRefresh()){
              this.remoteDirty.set(true);
            }else if(!this.store.recoveryRequired())void this.store.refresh();
          },
          error:()=>{if(this.context()===ctx)this.syncWarning.set('Order update failed. Refresh to check the latest items.');}
        });
        cleanup(()=>sub.unsubscribe());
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
      untracked(()=>{this.sendOrder.set(null);this.cartExpanded.set(false);this.pageOffset.set(0);this.known.set(null);this.summaryResult.set(null);this.category.set('');this.search.set('');
        this.customization.set(null);this.review.set(null);this.feedback.set('');this.attempt.set(null);this.storageError.set('');
        if(ctx)try{const id=readRecovery(sessionStorage,this.key(ctx));if(id)this.attempt.set({context:ctx,id});}
        catch{this.storageError.set('Draft recovery storage is unavailable.');}
      });
    });
    effect(()=>{const ctx=this.context(),d=this.details()?.order;if(ctx&&d)untracked(()=>{const k=this.known();const rows=k?.context===ctx?k.orders:[];this.known.set({context:ctx,orders:[d,...rows.filter(o=>o.id!==d.id)]});});});
    effect(cleanup=>{
      const ctx=this.context();this.reload();this.syncRequest();this.details()?.order.version;this.details()?.order.id;
      if(!ctx)return;
      const sub=this.api.sessionSummaries(ctx.scope,[ctx.session]).pipe(catchError(()=>of([] as SessionOrderSummary[]))).subscribe(rows=>{if(this.context()===ctx)this.summaryResult.set({context:ctx,summary:rows.length===1&&rows[0].sessionId===ctx.session&&rows[0].currency==='INR'?rows[0]:null});});
      cleanup(()=>sub.unsubscribe());
    });
    effect(cleanup=>{
      const ctx=this.context();this.reload();const offset=this.pageOffset();
      untracked(()=>{if(!this.current())this.result.set(null);this.failure.set(null);this.syncWarning.set('');this.workspaceLoading.set(!!ctx);});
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
        this.result.set({context:ctx,menu:browseMenu(r.categories,r.items,ctx.scope,r.prices),page:r.page,tables});
        if (this.isPos && !offset && !r.page.hasMore && !this.details() && !this.pendingCreate() && !this.store.recoveryRequired()) {
          const active = r.page.orders.filter(o => o.status === 'draft' || o.status === 'confirmed');
          if (active.length === 1) untracked(() => this.selectOrder(active[0].id));
        }
      },error:e=>{if(this.context()===ctx){this.workspaceLoading.set(false);this.failure.set({context:ctx,message:orderError(e)});}}});
      cleanup(()=>sub.unsubscribe());
    });
  }
  changePage(delta:number){if(this.unsaved()||this.store.busy()||this.store.loading()||this.pendingCreate()||!this.current())return;if(delta>0&&!this.current()?.page.hasMore)return;this.customization.set(null);this.review.set(null);this.pageOffset.update(n=>Math.max(0,n+delta*50));}
  refresh(){if(!this.unsaved()&&!this.store.busy()&&!this.store.loading()){this.noteDrafts.set({});this.remoteDirty.set(false);this.workspaceLoading.set(true);this.known.set(null);this.pageOffset.set(0);this.customization.set(null);this.review.set(null);this.feedback.set('');this.reload.update(n=>n+1);if(this.details())void this.store.refresh();}}
  selectOrder(id:string){if(this.sending())return;this.kitchenRecorded.set(false);this.kitchenServed.set(false);if(this.unsaved()||this.store.busy()||this.store.loading())return;this.noteDrafts.set({});this.customization.set(null);this.review.set(null);this.feedback.set('');if(!this.pendingCreate()&&!this.store.busy()&&!this.store.loading()&&this.orders().some(o=>o.id===id&&o.sessionId===this.session()))void this.store.open(id,this.session());}
}
