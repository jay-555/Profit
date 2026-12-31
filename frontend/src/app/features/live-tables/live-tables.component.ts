import { SendQueueFloorComponent } from '../ticket/send-queue-banner.component';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { CardState, FloorView, STATE_LABEL, cardState, matchesTable, matchesView } from './floor-view';
import { FloorIconComponent } from './floor-icon.component';
import { TableCardComponent } from './table-card.component';
import { PermissionService } from '../../core/auth/permission.service';
import { POS_ACCESS } from '../../core/auth/desk-access';
import { extractApiErrorInfo, extractApiErrorMessage } from '../../core/http/error.interceptor';
import { DiningCustomerComponent } from './dining-customer.component';
import { Component, DestroyRef, ElementRef, viewChild, computed, effect, inject, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ReceiptPrinter } from '../ticket/bill-settle';
import { REPRINT_MESSAGE, reprintSessionBill } from '../ticket/floor-reprint';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { OpenResult, SCOPED_OPEN_READY, WaiterSessionOpening } from '../waiter/waiter-session-opening';
import { WAITER_WORKSPACE_READY, WAITER_WORKSPACE_ACCESS } from '../../core/auth/waiter-workspace.guard';
import { WaiterOrderPreview } from '../waiter/waiter-order-preview';
import { sameOccupiedSnapshot, WaiterSessionRetrieval } from '../waiter/waiter-session-retrieval';
import { OrderPage } from '../../core/models/order.models';
import { WaiterFloorComponent } from '../waiter/waiter-floor.component';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { DiningCustomer, FloorWaiter, LiveTable, GroupAction, LiveTableAction, LiveTablesService } from '../../core/tenant/live-tables.service';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { firstValueFrom, forkJoin } from 'rxjs';
import { CurrencyPipe } from '@angular/common';
import { OrdersService } from '../../core/tenant/orders.service';
import { SessionOrderSummary } from '../../core/models/order.models';
import { WaiterSessionSummaryComponent } from '../waiter/waiter-session-summary.component';
import { QuickBillComponent, QuickBillOrder } from '../ticket/quick-bill.component';
import { BillViewTable, TableBillViewComponent } from './table-bill-view.component';
import { uniqueSessions, aggregateSummaries, tileState, kitchenProgress, TILE_LABEL, elapsedLabel } from './session-summary';
import { canChange, canGroupChange, sessionMembers, groupCapacity } from './live-table-actions';
@Component({
 selector:'app-live-tables', standalone:true, imports:[QuickBillComponent,TableBillViewComponent,OperationsHeaderComponent,FloorIconComponent,TableCardComponent,RouterLink,PageStateComponent,CurrencyPipe,DiningCustomerComponent,WaiterFloorComponent,WaiterSessionSummaryComponent,SendQueueFloorComponent],
 providers:[LiveTablesRealtimeService,WaiterSessionOpening,WaiterSessionRetrieval],
 templateUrl:'./live-tables.component.html', changeDetection: ChangeDetectionStrategy.Eager, styleUrls:['../../shared/ui/floor.css','./floor-summary.css','./live-tables.component.css']
})
export class LiveTablesComponent {
 private readonly route=inject(ActivatedRoute,{optional:true});
 readonly waiterPresentation=this.route?.snapshot?.data?.['waiter']===true;
 private requestedSession=this.route?.snapshot?.queryParamMap?.get('session');
 private readonly tenant=inject(TenantService);
 private readonly auth=inject(AuthService);
 readonly outlets=inject(OutletSelectionService);
 private readonly api=inject(LiveTablesService);
 readonly realtime=inject(LiveTablesRealtimeService);
 private readonly pendingRefresh=signal(false);
 private readonly pendingSummary=signal(false);
 private readonly summaryRevision=signal(0);
 private readonly tableDrawer = viewChild<ElementRef<HTMLDialogElement>>('tableDrawer');
 readonly permissions = inject(PermissionService);
 readonly scope=computed(()=>{
   const t=this.tenant.activeTenant(), o=this.outlets.selected(), u=this.auth.user()?.id;
   const accessRevision=this.tenant.accessRevision?.()??0,selectionRevision=this.outlets.selectionRevision?.()??0;
   return t && this.permissions.hasPermission('tables:read') && o?.isActive && o.tenantId===t.tenantId && u
     ? {tenant:t.tenantId,outlet:o.id,user:u,name:o.name,accessRevision,selectionRevision} : null;
 });
 private readonly result=signal<{key:string;rows:LiveTable[];error:string;loading:boolean}|null>(null);
 private readonly refreshCount=signal(0);
 private key(s: NonNullable<ReturnType<typeof this.scope>>) { return JSON.stringify([s.tenant,s.outlet,s.user,s.accessRevision,s.selectionRevision]); }
 readonly waiterScopeKey=computed(()=>{const s=this.scope();return s?this.key(s):'';});
 readonly current=computed(()=>{const s=this.scope(), r=this.result();return s && r?.key===this.key(s)?r:null;});
 readonly rows=computed(()=>this.current()?.rows ?? []);
 private readonly ordersApi=inject(OrdersService);
 private readonly summaryResult=signal<{floor:NonNullable<ReturnType<LiveTablesComponent['current']>>;scope:NonNullable<ReturnType<LiveTablesComponent['scope']>>;rows:SessionOrderSummary[];state:'loading'|'ready'|'unavailable'}|null>(null);
 readonly sessionIds=computed(()=>uniqueSessions(this.rows()));
 /** Occupied table tiles, including each table in a merged group. */
 readonly occupiedTableCount=computed(()=>this.rows().filter(t=>t.status==='occupied').length);
 readonly summaries=computed(()=>{const r=this.summaryResult();return r&&r.floor===this.current()&&r.scope===this.scope()?r:null;});
 readonly tileState=tileState;
 private readonly clock=signal(Date.now());
 private readonly clockTimer=setInterval(()=>this.clock.set(Date.now()),30000);
 readonly elapsed=(row:SessionOrderSummary)=>elapsedLabel(row.openedAt,this.clock());
 /** Counts for the status summary, over the chosen area (all areas by default). */
 readonly legend=computed(()=>{
  const counts={all:0,occupied:0,available:0,running:0,not_sent:0,food_ready:0,served:0,bill_printed:0};
  for(const t of this.areaRows()){
   counts.all++;
   if(t.status==='occupied')counts.occupied++;
   counts[this.stateOf(t)]++;
  }
  return counts;
 });
 readonly stateOf=(t:LiveTable):CardState=>cardState(t,this.summaryOf(t));
 readonly summaryOf=(t:LiveTable)=>t.sessionId?this.summaryMap().get(t.sessionId):undefined;
 readonly stateLabel=STATE_LABEL;
 readonly summaryItems=[{view:'all',icon:'table',label:'Total tables'},{view:'available',icon:'available',label:'Available'},{view:'occupied',icon:'occupied',label:'Occupied'}] as const;
 /** The statuses inside "Occupied". "Not sent" appears only when there is one to act on. */
 readonly orderStates:CardState[]=['running','not_sent','food_ready','served','bill_printed'];
 showState(key:CardState){return key!=='not_sent'||!!this.legend().not_sent||this.status()===key;}
 show(view:FloorView){this.status.set(this.status()===view?'all':view);this.select(null);}
 showArea(id:string){this.area.set(id);this.select(null);}
 readonly progress = (row:SessionOrderSummary) => {
   const parts = [];
   if (row.draftCount && row.confirmedCount && tileState(row)!=='not_sent') parts.push('Not sent');
   if (!row.billIssued && (row.missingTicket || (row.sentCount ?? 0)>1 && row.servedCount!==row.sentCount))
     parts.push(kitchenProgress(row.sentCount,row.foodReadyCount,row.servedCount,row.missingTicket));
   return parts.join(' · ');
 };
 readonly showDue = (row:SessionOrderSummary) => row.balanceDue!=null && this.permissions.hasPermission('billing:read');
 tileLabel=(row:SessionOrderSummary)=>row.paymentPending?'Payment pending':row.partiallyPaid?'Partially paid':TILE_LABEL[tileState(row)];
 readonly summaryMap=computed(()=>new Map((this.summaries()?.state==='ready'?this.summaries()?.rows??[]:[]).map(r=>[r.sessionId,r])));
 readonly orderTotals=computed(()=>this.summaries()?.state==='ready'?aggregateSummaries(this.sessionIds(),this.summaries()!.rows):null);
 readonly area=signal('');
 readonly status=signal<FloorView>('all');
 readonly selectedId=signal<string|null>(null);
 readonly selected=computed(()=>this.rows().find(t=>t.tableId===this.selectedId()) ?? null);
 readonly areas=computed(()=>Array.from(new Map(this.rows().map(t=>[t.areaId,t.areaName])).entries()).map(([id,name])=>{
   const tables=this.rows().filter(t=>t.areaId===id);
   return {id,name,total:tables.length,available:tables.filter(t=>t.status==='available').length};
 }));
 readonly query=signal('');
 readonly areaRows=computed(()=>this.rows().filter(t=>!this.area()||t.areaId===this.area()));
 readonly groups=computed(()=>this.areas().filter(a=>!this.area()||a.id===this.area()).map(a=>({...a,tables:this.rows().filter(t=>t.areaId===a.id&&matchesTable(t,this.query())&&matchesView(this.status(),t,this.summaryOf(t)))})).filter(a=>a.tables.length));
 readonly busy=signal(false);
 private readonly scopedOpening=inject(WaiterSessionOpening);
 // Reserved customer-read permission is not active; keep lookup dark until activation review.
 readonly waiterCustomerLookupReady=false;
 readonly waiterOpening=this.scopedOpening.busy;
 readonly waiterRecovery=computed(()=>{
   const r=this.scopedOpening.recovery();
   return SCOPED_OPEN_READY && this.waiterPresentation && r?.scopeKey===this.waiterScopeKey()?r:null;
 });
 async recoverWaiterOpening(){
   const key=this.waiterScopeKey();
   if(!SCOPED_OPEN_READY||!this.waiterRecovery()||this.destroyed||this.busy()||this.waiterOpening()||this.waiterRetrieving()||!key)return;
   const result=await this.scopedOpening.recover(()=>this.destroyed?'':this.waiterScopeKey());
   this.applyOpeningResult(result,key);
 }
 private applyOpeningResult(result:OpenResult,key:string){
   if(this.destroyed || this.waiterScopeKey()!==key || result.outcome==='obsolete' || result.outcome==='busy' || result.outcome==='disabled')return;
   const message=result.outcome==='confirmed'?'Table opening verified. Refreshing the floor.':
     result.outcome==='denied'?'Table opening is not authorized. Review the floor; an earlier attempt may have committed.':
     result.outcome==='invalid'?'Customer or table details are invalid.':
     result.outcome==='recoverable'?'Opening outcome is unresolved. Use Recover opening before opening another table.':
     'Table could not be verified. Review the refreshed floor before selecting again.';
   this.feedback.set({key,message,error:result.outcome!=='confirmed'});
   this.refreshCount.update(n=>n+1);
 }
 private readonly sessionRetrieval=inject(WaiterSessionRetrieval);
 private readonly router=inject(Router);
 readonly waiterRetrieving=this.sessionRetrieval.busy;
 readonly waiterCanReadSession=computed(()=>this.permissions.hasAllPermissions(['tables:read','menu:read','orders:read']));
 private readonly waiterRevision=signal(0);
 private readonly waiterReviewSelection=signal<{scopeKey:string;tableId:string;sessionId:string;version:number;offset?:number}|null>(null);
 private readonly waiterRefreshPending=signal(false);
 private readonly retrieved=signal<{revision:number;key:string;table:LiveTable;page:OrderPage;customer?:DiningCustomer|null;previews?:WaiterOrderPreview[]}|null>(null);
 readonly waiterSession=computed(()=>{
   const r=this.retrieved(),floor=this.current();
   if(!r||(r.previews&&!this.permissions.hasPermission('kot:read'))||r.revision!==this.waiterRevision()||!floor||floor.loading||floor.error||!this.waiterCanReadSession()||r.key!==this.waiterScopeKey())return null;
   const table=floor.rows.find(t=>t.tableId===r.table.tableId);
   return table&&sameOccupiedSnapshot(r.table,table)?r:null;
 });
 readonly waiterActiveSummary=computed(()=>{
   const r=this.waiterSession(),summary=this.summaries();
   if(!r||!this.permissions.hasPermission('orders:read')||summary?.state!=='ready')return null;
   return this.summaryMap().get(r.table.sessionId!)??null;
 });
 readonly waiterSummaryState=computed(()=>'ready'===this.summaries()?.state&&this.waiterActiveSummary()?'ready' as const:this.summaries()?.state==='loading'?'loading' as const:'unavailable' as const);
 readonly waiterLinkedTables=computed(()=>{
   const r=this.waiterSession();
   return r?this.rows().filter(t=>t.status==='occupied'&&t.sessionId===r.table.sessionId):[];
 });
 readonly waiterWorkspaceReady=WAITER_WORKSPACE_READY;
 readonly waiterUpdating=computed(()=>this.waiterReviewSelection()!==null&&(this.waiterRefreshPending()||this.waiterRetrieving()));
 closeWaiterSession(){this.waiterRevision.update(n=>n+1);this.waiterReviewSelection.set(null);this.waiterRefreshPending.set(false);this.retrieved.set(null);}
 private invalidateWaiterReview(){
   if(!this.waiterPresentation)return;
   this.waiterRevision.update(n=>n+1);this.retrieved.set(null);
   if(this.waiterReviewSelection()){
     this.waiterReviewSelection.update(r=>r?{...r,offset:0}:null);
     this.waiterRefreshPending.set(true);
   }
 }
 private queueWaiterRefresh(){
   if(!this.waiterPresentation)return;
   this.invalidateWaiterReview();
   this.summaryResult.set(null);this.summaryRevision.update(n=>n+1);
 }
 async retrieveWaiterSession(request:{scopeKey:string;tableId:string;sessionId:string;version:number;offset?:number}){
   const scope=this.scope(),floor=this.current();
   if(!this.waiterPresentation||!scope||!floor||floor.loading||floor.error||this.destroyed||this.waiterOpening()||this.waiterRetrieving()||
      !this.waiterCanReadSession()||request.scopeKey!==this.key(scope))return;
   const row=floor.rows.find(t=>t.tableId===request.tableId&&t.sessionId===request.sessionId&&t.version===request.version&&t.status==='occupied');
   if(!row)return;
   this.retrieved.set(null);this.feedback.set(null);
   this.waiterReviewSelection.set({...request});this.waiterRefreshPending.set(false);
   const revision=this.waiterRevision();
   const includeDetails=WAITER_WORKSPACE_READY&&this.permissions.hasPermission('kot:read');
   const key=this.key(scope);
   const result=await this.sessionRetrieval.retrieve({...request,includeCustomer:this.waiterCustomerLookupReady,includeDetails,reverifyOrders:true,scope:{tenantId:scope.tenant,outletId:scope.outlet}},
      ()=>this.destroyed||revision!==this.waiterRevision()||!this.waiterCanReadSession()||(includeDetails&&!this.permissions.hasPermission('kot:read'))?'':this.waiterScopeKey());
   if(this.destroyed||revision!==this.waiterRevision()||this.waiterScopeKey()!==key||!this.waiterCanReadSession()||result.outcome==='obsolete'||result.outcome==='busy')return;
   if(result.outcome==='ready'){
     this.retrieved.set({revision,key,table:result.table,page:result.page,customer:result.customer,previews:result.previews});
     if(!this.waiterSession()){this.closeWaiterSession();this.refreshCount.update(n=>n+1);}
   }else{
     this.closeWaiterSession();
     this.feedback.set({key,error:true,message:result.outcome==='denied'?'Table access is not authorized.':'Table could not be verified. Refresh the floor and select again.'});
     this.refreshCount.update(n=>n+1);
   }
 }
 async changeWaiterOrderPage(direction:-1|1){
   const r=this.waiterSession(),selection=this.waiterReviewSelection();
   if(!r||!selection||this.waiterRetrieving()||this.waiterRefreshPending())return;
   const offset=r.page.offset+direction*50;
   if(offset<0||!Number.isSafeInteger(offset)||(direction===1&&!r.page.hasMore))return;
   await this.retrieveWaiterSession({...selection,offset});
 }
 async openExistingWaiterSession(){
   const r=this.waiterSession(),scope=this.scope();
   if(!WAITER_WORKSPACE_READY||!r||!scope||!this.permissions.hasAllPermissions(WAITER_WORKSPACE_ACCESS))return;
   await this.router.navigate(['/waiter/session',r.table.sessionId],{queryParams:{outlet:scope.outlet}});
 }
 async openWaiterSession(request:{scopeKey:string;tableId:string;version:number;guests:number;customer:DiningCustomer}) {
   const scope=this.scope(),floor=this.current();
   if(!SCOPED_OPEN_READY || !this.waiterCustomerLookupReady || !this.waiterPresentation || this.destroyed || this.busy() || this.waiterOpening() || this.waiterRetrieving() || this.waiterRecovery() ||
      !scope || !floor || floor.loading || floor.error || request.scopeKey!==this.key(scope) ||
      !this.permissions.hasPermission('tables:read')) return;
   const table=floor.rows.find(t=>t.tableId===request.tableId && t.version===request.version);
   if(!table)return;
   const key=this.key(scope);
   const result=await this.scopedOpening.open({scope:{tenantId:scope.tenant,outletId:scope.outlet},scopeKey:key,table,guests:request.guests,customer:request.customer},
      ()=>this.destroyed?'':this.waiterScopeKey());
   this.applyOpeningResult(result,key);
 }
 readonly guests=signal(1);
 readonly waiterMemberId=signal('');
 readonly waiters=signal<FloorWaiter[]>([]);
 private async loadWaiters(){
   const s=this.scope();
   if(!s){this.waiters.set([]);return;}
   try{this.waiters.set(await firstValueFrom(this.api.listWaiters(s.tenant,s.outlet)));}
   catch{this.waiters.set([]);}
 }
 readonly customer = signal<DiningCustomer | null>(null);
 readonly customerScope = computed(() => {
   const scope = this.scope();
   return scope ? { tenantId: scope.tenant, outletId: scope.outlet } : null;
 });
 readonly confirming=signal(false);
 private readonly feedback=signal<{key:string;message:string;error:boolean}|null>(null);
 private readonly http=inject(HttpClient);
 private readonly printer=inject(ReceiptPrinter);
 /** The table whose bill is being reprinted from the floor. */
 readonly reprinting=signal<string|null>(null);
 /** Cashiers and owners: a "Bill printed" tile opens straight on the cash panel, and offers Reprint. */
 readonly canCollect=computed(()=>this.permissions.hasAllPermissions(['billing:read','billing:checkout']));
 /** Prints the table's bill again without leaving the floor. The print window opens in the tap so the browser allows it. */
 async reprint(t:LiveTable){
   const s=this.scope();
   if(!s||!t.sessionId||this.reprinting())return;
   const target=this.printer.open(), key=this.key(s);
   this.reprinting.set(t.tableId);
   const outcome=await reprintSessionBill(this.http,this.printer,target,{tenantId:s.tenant,outletId:s.outlet},t.sessionId);
   this.reprinting.set(null);
   this.feedback.set({key,message:REPRINT_MESSAGE[outcome],error:outcome!=='printed'});
 }
 /** The table whose bill is open beside the floor. Kept as it was opened, so a settled bill stays on show after the table frees. */
 private readonly billOpen=signal<{key:string;table:BillViewTable}|null>(null);
 readonly billTable=computed(()=>{const s=this.scope(),b=this.billOpen();return s&&b?.key===this.key(s)?b.table:null;});
 readonly billScope=computed(()=>{const s=this.scope();return s?{tenantId:s.tenant,outletId:s.outlet,userId:s.user}:null;});
 viewBill(t:LiveTable){
   const s=this.scope();
   if(!s||!t.sessionId)return;
   if(this.billTable()?.sessionId===t.sessionId){this.closeBill();return;}
   this.billOpen.set({key:this.key(s),table:{tableId:t.tableId,sessionId:t.sessionId,label:t.label,areaName:t.areaName,guestCount:t.guestCount,waiterName:t.waiterName}});
 }
 /** The table whose bill is about to be printed, in a window over the floor. */
 private readonly printOpen=signal<{key:string;order:QuickBillOrder}|null>(null);
 readonly printOrder=computed(()=>{const s=this.scope(),p=this.printOpen();return s&&p?.key===this.key(s)?p.order:null;});
 /** Print is offered once something was sent to the kitchen; an issued bill has Reprint instead. */
 canPrint(row:SessionOrderSummary|undefined){return !!row&&this.canCollect()&&['running','food_ready','served'].includes(tileState(row));}
 /** One-tap settle on a "Bill printed" tile, for staff who may take the payment and close the bill. */
 readonly canSettle=computed(()=>this.permissions.hasAllPermissions(['billing:read','billing:checkout','payments:collect','billing:settle']));
 openPrint(t:LiveTable,settle=false){
   const s=this.scope();
   if(!s||!t.sessionId)return;
   // Only one bill screen at a time, so F7 always means the one on top.
   this.billOpen.set(null);
   this.printOpen.set({key:this.key(s),order:{sessionId:t.sessionId,label:`Table ${t.label}`,tableId:t.tableId,type:'dine-in',settle}});
 }
 closePrint(){this.printOpen.set(null);this.refreshCount.update(n=>n+1);}
 billPrinted(order:QuickBillOrder){this.billDone(`${order.label}: bill sent to the printer.`);}
 billPaid(order:QuickBillOrder){this.billDone(`${order.label}: bill settled.`);}
 private billDone(message:string){
   const s=this.scope();
   if(s)this.feedback.set({key:this.key(s),message,error:false});
   this.closePrint();
 }
 closeBill(){this.billOpen.set(null);this.refreshCount.update(n=>n+1);}
 floorChanged(){this.refreshCount.update(n=>n+1);}
 readonly notice=computed(()=>{const s=this.scope(), f=this.feedback();return s && f?.key===this.key(s)?f:null;});
 private destroyed=false;
 private readonly destroyRef=inject(DestroyRef);
 readonly canChange=canChange;
 readonly groupAction=signal<GroupAction|null>(null);
 readonly destinationId=signal('');
 readonly members=computed(()=>{const t=this.selected();return t?sessionMembers(this.rows(),t):[];});
 readonly capacity=computed(()=>{const t=this.selected();return t?groupCapacity(this.rows(),t):0;});
 readonly destinations=computed(()=>{const t=this.selected(),a=this.groupAction();return t&&a&&a!=='release'?this.rows().filter(d=>canGroupChange(this.rows(),t,a,d)):[];});
 readonly destination=computed(()=>this.destinations().find(t=>t.tableId===this.destinationId()));
 readonly groupAllowed=computed(()=>{const t=this.selected(),a=this.groupAction();return !!t&&!!a&&canGroupChange(this.rows(),t,a,this.destination());});
 readonly canRelease=computed(()=>{const t=this.selected();return !!t&&canGroupChange(this.rows(),t,'release');});
 linkedCount(t:LiveTable){return sessionMembers(this.rows(),t).length;}
 resetGroup(){this.groupAction.set(null);this.destinationId.set('');}
 beginGroup(action:GroupAction){if(!this.permissions.hasPermission('tables:manage') || this.busy())return;this.confirming.set(false);this.destinationId.set('');this.groupAction.set(action);}
 async submitGroup(){
   const s=this.scope(),t=this.selected(),a=this.groupAction(),d=this.destination();
   if(!this.permissions.hasPermission('tables:manage')||!s||!t||!a||!this.groupAllowed()||this.busy()||this.current()?.loading||this.current()?.error)return;
   await this.mutate(()=>firstValueFrom(this.api.groupChange(s.tenant,s.outlet,t,a,d)),this.key(s));
 }
 select(id:string|null){if(this.busy())return;this.resetGroup();this.selectedId.set(id);this.customer.set(null);this.guests.set(1);this.waiterMemberId.set('');this.confirming.set(false);if(id)void this.loadWaiters();}
 closeDrawer(event?: Event): void {
   event?.preventDefault();
   if (this.busy()) return;
   this.tableDrawer()?.nativeElement.close();
   this.select(null);
 }
 async change(action:LiveTableAction){
   if (!this.permissions.hasPermission('tables:manage')) return;
   const s=this.scope(), t=this.selected();
   if(!s||!t||this.busy()||this.current()?.loading||this.current()?.error||!canChange(t,action,this.guests())||(action==='close'&&!this.confirming()))return;
   const actorId = this.auth.user()?.id;
   if (action === 'open' && t.orderSeatingEnabled && actorId && this.permissions.hasAllPermissions(POS_ACCESS)) {
     await this.mutate(async () => {
       const sessionId = await this.api.seatForOrder({ tenantId: s.tenant, outletId: s.outlet }, actorId, t, this.guests(), this.customer());
       if (!this.destroyed && this.scope() === s) {
         await this.router.navigate(['/ticket/session', sessionId], { queryParams: { outlet: s.outlet } });
       }
     }, this.key(s));
     return;
   }
   await this.mutate(()=>firstValueFrom(this.api.change(s.tenant,s.outlet,t.tableId,action,t.version,this.guests(),this.customer(),this.waiterMemberId()||null)),this.key(s));
 }
 private async mutate(request:()=>Promise<void>,key:string){
   this.busy.set(true);this.feedback.set(null);this.confirming.set(false);
   let message='Table updated successfully.',error=false;
   try{await request();}
   catch(e:unknown){
     error=true;
     const info = extractApiErrorInfo(e);
     message = e instanceof HttpErrorResponse
       ? info.message
       : 'Operation could not be confirmed. Review the refreshed floor before retrying.';
   }
   finally{
     if(!this.destroyed){
       this.busy.set(false);
       const now=this.scope();
       if(now && this.key(now)===key){
         this.feedback.set({key,message,error});
         this.resetGroup();
         this.refreshCount.update(n=>n+1);
       }
     }
   }
 }
 constructor(){
   effect(() => {
     const dialog = this.tableDrawer()?.nativeElement;
     if (dialog?.isConnected && !dialog.open) dialog.showModal();
   });
   effect(onCleanup=>{
     const scope=this.scope(),floor=this.current(),revision=this.summaryRevision();
     if(!scope||!floor||floor.loading||floor.error){this.summaryResult.set(null);return;}
     const ids=uniqueSessions(floor.rows);
     if(!ids.length){this.summaryResult.set({scope,floor,rows:[],state:'ready'});return;}
     if(!this.permissions.hasPermission('orders:read')) {this.summaryResult.set(null);return;}
     if(untracked(()=>this.summaries()?.state)!=='ready')
       this.summaryResult.set({scope,floor,rows:[],state:'loading'});
     const requests=[];
     for(let i=0;i<ids.length;i+=100)requests.push(this.ordersApi.sessionSummaries({tenantId:scope.tenant,outletId:scope.outlet},ids.slice(i,i+100)));
     const live=()=>!this.destroyed&&this.scope()===scope&&this.current()===floor&&this.summaryRevision()===revision;
     const sub=forkJoin(requests).subscribe({
       next:batches=>{if(live()){const rows=batches.flat();this.summaryResult.set({scope,floor,rows,state:aggregateSummaries(ids,rows)?'ready':'unavailable'});}},
       error:()=>{if(live())this.summaryResult.set({scope,floor,rows:[],state:'unavailable'});}
     });
     onCleanup(()=>sub.unsubscribe());
   });
   const release=this.outlets.registerBlocker(()=>this.busy()||this.waiterOpening()||this.waiterRetrieving());
   this.destroyRef.onDestroy(()=>{this.destroyed=true;clearInterval(this.clockTimer);release();});
   effect(()=>{this.scope();untracked(()=>{this.feedback.set(null);this.closeWaiterSession();this.scopedOpening.discardOutside(this.waiterScopeKey());this.clearFilters();});});
   effect(onCleanup=>{
     const s=this.scope();
     if(!s)return;
     const updateSummary=()=>{
       if(this.destroyed||this.scope()!==s)return;
       if(this.waiterPresentation)this.queueWaiterRefresh();
       else this.pendingSummary.set(true);
     };
     const stop=this.realtime.connect(s.tenant,s.outlet,s.user,()=>{
       if(!this.destroyed&&this.scope()===s){this.queueWaiterRefresh();this.pendingRefresh.set(true);}
     },updateSummary,updateSummary,updateSummary);
     onCleanup(()=>{stop();this.pendingRefresh.set(false);this.pendingSummary.set(false);});
   });
   effect(()=>{
     if(!this.waiterPresentation)return;
     const state=this.realtime.state();
     if(state!=='subscribed')untracked(()=>this.queueWaiterRefresh());
   });
   effect(()=>{
     if(!this.waiterPresentation)return;
     const allowed=this.waiterCanReadSession();
     const detailsAllowed=this.permissions.hasPermission('kot:read');
     if(!allowed||!detailsAllowed)untracked(()=>this.closeWaiterSession());
   });
   effect(()=>{
     if(!this.waiterPresentation||!this.waiterRefreshPending()||this.waiterRetrieving()||this.waiterOpening()||this.busy()||this.pendingRefresh())return;
     const request=this.waiterReviewSelection(),floor=this.current();
     if(!request||!floor||floor.loading)return;
     if(floor.error){untracked(()=>this.closeWaiterSession());return;}
     untracked(()=>{
       if(!this.waiterCanReadSession()||request.scopeKey!==this.waiterScopeKey()||
         !floor.rows.some(t=>t.tableId===request.tableId&&t.sessionId===request.sessionId&&t.version===request.version&&t.status==='occupied')){
         this.closeWaiterSession();return;
       }
       void this.retrieveWaiterSession(request);
     });
   });
   effect(()=>{
     const floor=this.current(),summary=this.summaries();
     if(!this.pendingSummary()||!this.scope()||this.busy()||this.pendingRefresh()||!floor||floor.loading||floor.error||!summary||summary.state==='loading')return;
     untracked(()=>{this.pendingSummary.set(false);this.summaryRevision.update(n=>n+1);});
   });
   effect(()=>{
     if(!this.pendingRefresh()||this.busy()||this.waiterOpening()||this.waiterRetrieving()||this.selectedId()||!this.scope()||this.current()?.loading||!this.current())return;
     untracked(()=>{
       this.pendingRefresh.set(false);
       this.refreshCount.update(n=>n+1);
     });
   });
   effect((onCleanup)=>{const s=this.scope(); this.refreshCount();
     if(!s){this.result.set(null);return;}
     const key=this.key(s);
     const previous = untracked(this.current);
     this.result.set({key,rows:previous?.rows ?? [],error:'',loading:true});
     const sub=this.api.get(s.tenant,s.outlet).subscribe({
       next:rows=>{if(this.scope()===s){this.result.set({key,rows,error:'',loading:false});
         if(this.requestedSession && !this.waiterPresentation){
           const session=this.requestedSession;
           this.requestedSession=null;
           const table=rows.find(t=>t.status==='occupied' && t.sessionId===session);
           if(table && s.outlet===this.route?.snapshot.queryParamMap.get('outlet')) this.select(table.tableId);
           else this.feedback.set({key,message:'This table is no longer open in the selected outlet. Check the floor before continuing.',error:true});
         }
         if(!rows.some(t=>t.tableId===this.selectedId()))this.selectedId.set(null);if(this.area()&&!rows.some(t=>t.areaId===this.area()))this.area.set('');}},
       error:(e:unknown)=>{if(this.scope()===s)this.result.set({key,rows:[],error:extractApiErrorMessage(e),loading:false});}
     });
     onCleanup(()=>sub.unsubscribe());
   });
 }
 refresh(){if(this.busy()||this.waiterOpening()||this.waiterRetrieving())return;this.closeWaiterSession();this.feedback.set(null);this.selectedId.set(null);this.refreshCount.update(n=>n+1);}
 clearFilters(){this.query.set('');this.customer.set(null);this.resetGroup();this.confirming.set(false);this.guests.set(1);this.area.set('');this.status.set('all');this.selectedId.set(null);}
}
