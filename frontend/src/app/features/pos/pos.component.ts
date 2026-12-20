import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, DestroyRef } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { LiveTablesService, LiveTable, DiningCustomer, DiningCustomerScope } from '../../core/tenant/live-tables.service';
import { DiningCustomerComponent } from '../live-tables/dining-customer.component';
import { FloorFilterComponent, FloorStatus, matchesTable } from '../../shared/ui/floor-filter.component';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { PermissionService } from '../../core/auth/permission.service';
import { POS_ACCESS } from '../../core/auth/desk-access';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { ActiveBillsComponent } from './active-bills.component';
import { OrdersService } from '../../core/tenant/orders.service';
import { OpenBillMatch } from '../../core/models/order.models';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';

@Component({selector:'app-pos',standalone:true,imports:[RouterLink,DiningCustomerComponent,FloorFilterComponent,PageStateComponent,ActiveBillsComponent],templateUrl:'./pos.component.html',styleUrl:'./pos.component.css',changeDetection:ChangeDetectionStrategy.Eager})
export class PosComponent {
 readonly outlets=inject(OutletSelectionService);
 private readonly tenant=inject(TenantService);
 private readonly auth=inject(AuthService);
 private readonly permissions=inject(PermissionService);
 readonly allowed=computed(()=>this.permissions.hasAllPermissions(POS_ACCESS));
 readonly scope=computed(()=>{
   const outlet=this.outlets.selected(), tenant=this.tenant.activeTenantId(), user=this.auth.user()?.id;
   return this.allowed()&&outlet?.isActive&&outlet.tenantId===tenant&&user?JSON.stringify([tenant,outlet.id,user,this.tenant.accessRevision?.()??0,this.outlets.selectionRevision?.()??0]):null;
 });
 private readonly api=inject(LiveTablesService);
 private readonly orders=inject(OrdersService);
 private readonly router=inject(Router);
 readonly diningScope=computed<DiningCustomerScope|null>(()=>{const o=this.outlets.selected();const t=this.tenant.activeTenantId();return this.scope()&&o&&t?{tenantId:t,outletId:o.id}:null;});
 readonly canOpen=computed(()=>this.permissions.hasPermission('tables:manage'));
 readonly canTakeaway=computed(()=>this.permissions.hasAllPermissions(['orders:create','orders:update','menu:read']));
 readonly canReadBilling=computed(()=>this.permissions.hasPermission('billing:read'));
 readonly canReadCustomer=computed(()=>this.permissions.hasAllPermissions(['tables:read','guests:read']));
 readonly sessionCustomerState=signal<{key:string;state:'loading'|'ready'|'error';customer:DiningCustomer|null}|null>(null);
 private customerReadGeneration=0;
 readonly sessionCustomerKey=computed(()=>{const s=this.scope(),id=this.session();return s&&id&&this.canReadCustomer()?JSON.stringify([s,id]):'';});
 readonly sessionCustomer=computed(()=>{const r=this.sessionCustomerState();return r?.key===this.sessionCustomerKey()?r:null;});
 async refreshSessionCustomer(){
   const key=this.sessionCustomerKey(),ctx=this.diningScope(),id=this.session(),seq=++this.customerReadGeneration;
   this.sessionCustomerState.set(null);
   if(!key||!ctx||!id||this.destroyed)return;
   this.sessionCustomerState.set({key,state:'loading',customer:null});
   try{
     const result=await firstValueFrom(this.api.readSessionCustomer(ctx,id));
     if(this.destroyed||seq!==this.customerReadGeneration||key!==this.sessionCustomerKey())return;
     if(!result||!('customer' in result)||(result.customer!==null&&(!result.customer||typeof result.customer.phone!=='string'||!(result.customer.name===null||typeof result.customer.name==='string'))))throw Error('Invalid customer response');
     this.sessionCustomerState.set({key,state:'ready',customer:result.customer});
   }catch{if(!this.destroyed&&seq===this.customerReadGeneration&&key===this.sessionCustomerKey())this.sessionCustomerState.set({key,state:'error',customer:null});}
 }
 readonly canCustomer=computed(()=>this.permissions.hasAllPermissions(['guests:read','guests:manage']));
 private readonly floorState=signal<{scope:string;rows:LiveTable[];loading:boolean;error:string}|null>(null);
 readonly floor=computed(()=>{const f=this.floorState();return f?.scope===this.scope()?f:null;});
 readonly rows=computed(()=>this.floor()?.rows??[]);
 readonly view=signal<'bills'|'tables'|'seat'>('bills');
 readonly area=signal('');
 readonly status=signal<FloorStatus>('all');
 readonly query=signal('');
 readonly areas=computed(()=>{
   const names=new Map<string,string>();
   for(const table of this.rows()) names.set(table.areaId, table.areaName);
   return [...names].map(([id,name])=>({id,name}));
 });
 readonly areaTables=computed(()=>this.rows().filter(table=>this.matchesArea(table)));
 readonly visibleTables=computed(()=>this.areaTables().filter(table=>
   (this.status()==='all'||table.status===this.status()) && matchesTable(table, this.query())));
 readonly selectedTable=computed(()=>this.rows().find(t=>t.tableId===this.table())??null);
 readonly session=computed(()=>{const t=this.selectedTable();return t?.status==='occupied'?t.sessionId:null;});
 readonly guests=signal(1);
 readonly customer=signal<DiningCustomer|null>(null);
 readonly customerBlocked=signal(false);
 readonly opening=signal(false);
 readonly diningNotice=signal('');
 readonly wizard=signal<'choose'|'dine-in'|'takeaway'>('choose');
 readonly openBill=signal<OpenBillMatch|null>(null);
 readonly wizardNotice=signal('');
 private generation=0;
 private phoneGeneration=0;
 private destroyed=false;
 readonly table=signal('');
 constructor(){
   effect(()=>{this.scope();untracked(()=>{this.view.set('bills');this.reset();this.clearFilters();this.floorState.set(null);this.diningNotice.set('');this.closeWizard();});});
   effect(()=>{const scope=this.scope(),view=this.view(),wizard=this.wizard();if(scope&&(view!=='bills'||wizard==='dine-in'))untracked(()=>void this.refreshFloor());});
   effect(()=>{this.sessionCustomerKey();untracked(()=>void this.refreshSessionCustomer());});
   const release=this.outlets.registerBlocker(()=>this.opening());
   inject(DestroyRef).onDestroy(()=>{this.destroyed=true;this.generation++;this.customerReadGeneration++;this.phoneGeneration++;release();});
 }
 reset(){if(this.opening())return;this.customer.set(null);this.customerBlocked.set(false);this.guests.set(1);this.table.set('');}
 clearFilters(){this.query.set('');this.area.set('');this.status.set('all');}
 showView(view:'bills'|'tables'|'seat'){
   if(this.opening())return;
   this.reset();this.clearFilters();
   this.view.set(view);
 }
 openNewOrder(dialog:HTMLDialogElement){
   if(!this.canOpen()&&!this.canTakeaway())return;
   this.closeWizard();
   dialog.showModal();
 }
 closeWizard(){
   this.wizard.set('choose');
   this.openBill.set(null);
   this.wizardNotice.set('');
   this.reset();
 }
 chooseDineIn(dialog?:HTMLDialogElement){
   if(!this.canOpen())return;
   this.wizard.set('dine-in');
   this.wizardNotice.set('');
   this.table.set('');
   if(dialog&&!dialog.open)dialog.showModal();
 }
 chooseTakeaway(){
   if(!this.canTakeaway())return;
   this.wizard.set('takeaway');
   this.wizardNotice.set('');
   this.table.set('');
 }
 pickWizardTable(tableId:string){
   const row=this.rows().find(t=>t.tableId===tableId);
   if(!row||row.status==='cleaning'||this.opening())return;
   this.table.set(tableId);
   this.guests.set(1);
   this.wizardNotice.set('');
 }
 async addToOccupiedBill(dialog:HTMLDialogElement){
   const table=this.selectedTable(),outlet=this.outlets.selected()?.id;
   if(!table?.sessionId||table.status!=='occupied'||!outlet)return;
   dialog.close();
   this.closeWizard();
   await this.router.navigate(['/pos/session',table.sessionId],{queryParams:{outlet}});
 }
 async addToMatchedBill(dialog:HTMLDialogElement){
   const match=this.openBill(),outlet=this.outlets.selected()?.id;
   if(!match||!outlet)return;
   dialog.close();
   this.closeWizard();
   await this.router.navigate(['/pos/session',match.sessionId],{queryParams:{outlet,order:match.orderId,section:'cart'}});
 }
 async lookupOpenBill(phone:string){
   const ctx=this.diningScope(),normalized=normalizeDiningCustomer(phone,'')?.phone;
   const seq=++this.phoneGeneration;
   this.openBill.set(null);
   if(!ctx||!normalized||!this.canReadCustomer())return;
   try{
     const result=await firstValueFrom(this.orders.openBillByPhone({tenantId:ctx.tenantId,outletId:ctx.outletId},normalized));
     if(this.destroyed||seq!==this.phoneGeneration)return;
     this.openBill.set(result?.match??null);
   }catch{
     if(!this.destroyed&&seq===this.phoneGeneration)this.openBill.set(null);
   }
 }
 async startTakeaway(dialog:HTMLDialogElement){
   const ctx=this.diningScope(),scope=this.scope();
   if(!ctx||!scope||!this.canTakeaway()||this.opening()||(this.canCustomer()&&this.customerBlocked()))return;
   this.opening.set(true);this.wizardNotice.set('');
   try{
     const receipt=await firstValueFrom(this.orders.openTakeaway(
       {tenantId:ctx.tenantId,outletId:ctx.outletId},crypto.randomUUID(),this.canCustomer()?this.customer():null));
     if(this.scope()!==scope||this.destroyed)return;
     if(!receipt?.sessionId||!receipt.pickupToken)throw new Error('Takeaway receipt could not be verified.');
     dialog.close();
     this.closeWizard();
     await this.router.navigate(['/pos/session',receipt.sessionId],{queryParams:{outlet:ctx.outletId}});
   }catch(error){
     if(this.scope()===scope&&!this.destroyed){
       const detail=error instanceof HttpErrorResponse?extractApiErrorInfo(error).message:'';
       this.wizardNotice.set(detail||'Takeaway could not be started. Refresh and retry.');
     }
   }finally{if(!this.destroyed)this.opening.set(false);}
 }
 async seatFromWizard(dialog:HTMLDialogElement){
   await this.openSession();
   if(!this.diningNotice()&&this.view()==='bills'){
     dialog.close();
     this.closeWizard();
   }
 }
 private matchesArea(table:LiveTable){return !this.area()||table.areaId===this.area()||table.areaName===this.area();}
 selectTable(value:string){
   if(!this.scope()||this.opening()||this.floor()?.loading||this.floor()?.error)return;
   const row=this.rows().find(t=>t.tableId===value);
   if(row?.status==='occupied'&&row.sessionId){
     const outlet=this.outlets.selected()?.id;
     if(outlet) void this.router.navigate(['/pos/session',row.sessionId],{queryParams:{outlet}});
     return;
   }
   this.showDetails(value);
 }
 showDetails(value:string){if(!this.scope()||this.opening()||this.floor()?.loading||this.floor()?.error)return;if(value&&!this.rows().some(t=>t.tableId===value&&t.status!=='cleaning'))return;this.table.set(value);this.guests.set(1);this.customer.set(null);this.customerBlocked.set(false);this.diningNotice.set('');}
 async refreshFloor(){
   const scope=this.scope(),ctx=this.diningScope(),seq=++this.generation;
   if(!scope||!ctx||this.destroyed)return;
   const previous=this.floor()?.rows??[];
   this.floorState.set({scope,rows:previous,loading:true,error:''});
   try{
     const rows=await firstValueFrom(this.api.get(ctx.tenantId,ctx.outletId));
     if(this.destroyed||seq!==this.generation||this.scope()!==scope)return;
     if(!Array.isArray(rows))throw Error('Invalid floor');
     const before=previous.find(t=>t.tableId===this.table()),after=rows.find(t=>t.tableId===this.table());
     if(!after||after.status==='cleaning'||(before?.sessionId&&before.sessionId!==after.sessionId)){this.reset();}
     this.floorState.set({scope,rows,loading:false,error:''});
   }catch{if(!this.destroyed&&seq===this.generation&&this.scope()===scope)this.floorState.set({scope,rows:[],loading:false,error:'Unable to load dining tables. Refresh before continuing.'});}
 }
 async openSession(){
   const ctx=this.diningScope(),scope=this.scope(),t=this.selectedTable(),guests=this.guests();
   if(!ctx||!scope||!t||t.status!=='available'||t.sessionId||!this.canOpen()||(this.canCustomer()&&this.customerBlocked())||this.opening()||this.floor()?.loading||this.floor()?.error||!Number.isInteger(guests)||guests<1||guests>t.seats)return;
   this.opening.set(true);this.diningNotice.set('');
   try {
     const customer = this.canCustomer() ? this.customer() : null;
     const actorId = this.auth.user()?.id;
     if (t.orderSeatingEnabled && actorId) {
       const sessionId = await this.api.seatForOrder(ctx, actorId, t, guests, customer);
       if (this.scope() === scope && !this.destroyed) {
         await this.router.navigate(['/pos/session', sessionId], { queryParams: { outlet: ctx.outletId } });
       }
     } else {
       await firstValueFrom(this.api.change(ctx.tenantId,ctx.outletId,t.tableId,'open',t.version,guests,customer));
       if(this.scope()===scope && !this.destroyed && (this.view()==='seat'||this.wizard()==='dine-in')){
         await this.refreshFloor();
         const seated=this.rows().find(row=>row.tableId===t.tableId && row.status==='occupied');
         if(seated?.sessionId && this.scope()===scope && !this.destroyed){
           await this.router.navigate(['/pos/session',seated.sessionId],{queryParams:{outlet:ctx.outletId}});
         }
       }else if(this.scope()===scope&&!this.destroyed){
         this.diningNotice.set('Dining session opened. Refreshing table state.');
       }
     }
   }
   catch(error){
     if(this.scope()===scope&&!this.destroyed){
       const detail=error instanceof HttpErrorResponse?extractApiErrorInfo(error).message:'';
       this.diningNotice.set(detail||'Session opening could not be confirmed. Review refreshed table state before retrying.');
       this.wizardNotice.set(this.diningNotice());
     }
   }
   finally{this.opening.set(false);if(this.scope()===scope&&!this.destroyed){if(!t.orderSeatingEnabled)this.customer.set(null);await this.refreshFloor();}else if(!this.destroyed){this.reset();void this.refreshFloor();}}
 }

}
