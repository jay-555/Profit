import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { FloorFilterComponent, matchesTable } from '../../shared/ui/floor-filter.component';
import type { FloorStatus } from '../../shared/ui/floor-filter.component';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, DestroyRef } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { LiveTablesService, LiveTable, DiningCustomer, DiningCustomerScope } from '../../core/tenant/live-tables.service';
import { DiningCustomerComponent } from '../live-tables/dining-customer.component';
import { PermissionService } from '../../core/auth/permission.service';
import { POS_ACCESS } from '../../core/auth/desk-access';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';

@Component({selector:'app-pos',standalone:true,providers:[LiveTablesRealtimeService],imports:[OperationsHeaderComponent,FloorFilterComponent,PageStateComponent,RouterLink,DiningCustomerComponent],templateUrl:'./pos.component.html',styleUrls:['../../shared/ui/floor.css','./pos.component.css'],changeDetection:ChangeDetectionStrategy.Eager})
export class PosComponent {
 private readonly router = inject(Router);
 enterTable(table: LiveTable) {
   this.selectTable(table.tableId);
   if (this.selectedTable() === table && table.status === 'occupied') this.enterTerminal();
 }
 private enterTerminal() {
   const session = this.session(), outlet = this.diningScope()?.outletId;
   if (session && outlet && !this.floor()?.loading && !this.floor()?.error)
     void this.router.navigate(['/pos/session', session], { queryParams: { outlet } });
 }
 readonly outlets=inject(OutletSelectionService);
 private readonly tenant=inject(TenantService);
 private readonly auth=inject(AuthService);
 private readonly permissions=inject(PermissionService);
 readonly allowed=computed(()=>this.permissions.hasAllPermissions(POS_ACCESS));
 readonly scope=computed(()=>{
   const outlet=this.outlets.selected(), tenant=this.tenant.activeTenantId(), user=this.auth.user()?.id;
   return this.allowed()&&outlet?.isActive&&outlet.tenantId===tenant&&user?JSON.stringify([tenant,outlet.id,user,this.tenant.accessRevision?.(),this.outlets.selectionRevision?.()]):null;
 });
 private readonly api=inject(LiveTablesService);
 readonly diningScope=computed<DiningCustomerScope|null>(()=>{const o=this.outlets.selected();const t=this.tenant.activeTenantId();return this.scope()&&o&&t?{tenantId:t,outletId:o.id}:null;});
 readonly canOpen=computed(()=>this.permissions.hasPermission('tables:manage'));
 readonly canCustomer=computed(()=>this.permissions.hasAllPermissions(['guests:read','guests:manage']));
 private readonly floorState=signal<{scope:string;rows:LiveTable[];loading:boolean;error:string}|null>(null);
 readonly floor=computed(()=>{const f=this.floorState();return f?.scope===this.scope()?f:null;});
 readonly rows=computed(()=>this.floor()?.rows??[]);
 readonly status = signal<FloorStatus>('all');
 readonly query = signal('');
 readonly area = signal('');
 readonly areas = computed(() => [...new Set(this.rows().map(t => t.areaName))].sort());
 readonly visibleTables = computed(() => this.rows().filter(table =>
   (!this.area() || table.areaName === this.area()) && (this.status() === 'all' || table.status === this.status()) && matchesTable(table, this.query())
 ));
 clearFilters() {
   this.status.set('all');
   this.query.set('');
   this.area.set('');
 }
 readonly selectedTable=computed(()=>this.rows().find(t=>t.tableId===this.table())??null);
 readonly session=computed(()=>{const t=this.selectedTable();return t?.status==='occupied'?t.sessionId:null;});
 readonly guests=signal(1);
 readonly customer=signal<DiningCustomer|null>(null);
 readonly opening=signal(false);
 readonly diningNotice=signal('');
 private generation=0;
 private destroyed=false;
 readonly table=signal('');
 private readonly realtime=inject(LiveTablesRealtimeService);
 private readonly pendingFloor=signal(false);
 constructor(){
   effect(cleanup=>{
     const scope=this.scope(), ctx=this.diningScope(), user=this.auth.user()?.id;
     this.pendingFloor.set(false);
     if(!scope || !ctx || !user)return;
     cleanup(this.realtime.connect(ctx.tenantId,ctx.outletId,user,()=>{
       if(this.scope()===scope)this.pendingFloor.set(true);
     }));
   });
   effect(()=>{
     if(this.pendingFloor() && !this.opening() && !this.floor()?.loading && !this.table()){
       this.pendingFloor.set(false);
       untracked(()=>void this.refreshFloor());
     }
   });
   effect(()=>{this.scope();untracked(()=>{this.clearFilters();this.reset();this.floorState.set(null);this.diningNotice.set('');void this.refreshFloor();});});
   const release=this.outlets.registerBlocker(()=>this.opening());
   inject(DestroyRef).onDestroy(()=>{this.destroyed=true;this.generation++;release();});
 }
 reset(){if(this.opening())return;this.customer.set(null);this.guests.set(1);this.table.set('');this.diningNotice.set('');}
 selectTable(value:string){if(!this.scope()||this.opening()||this.floor()?.loading||this.floor()?.error)return;if(value&&!this.rows().some(t=>t.tableId===value&&t.status!=='cleaning'))return;this.table.set(value);this.guests.set(1);this.customer.set(null);this.diningNotice.set('');}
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
     if (this.table() && (!after || after.status === 'cleaning' ||
         (before?.sessionId && before.sessionId !== after.sessionId))) {
       this.reset();
       this.diningNotice.set('The table changed. Select a table again to continue.');
     }
     this.floorState.set({scope,rows,loading:false,error:''});
   }catch{if(!this.destroyed&&seq===this.generation&&this.scope()===scope){
     this.reset();
     this.floorState.set({scope,rows:[],loading:false,error:'Refresh the floor before continuing.'});
   }}
 }
 async openSession(){
   const ctx=this.diningScope(),scope=this.scope(),t=this.selectedTable(),guests=this.guests();
   if(!ctx||!scope||!t||t.status!=='available'||t.sessionId||!this.canOpen()||this.opening()||this.floor()?.loading||this.floor()?.error||!Number.isInteger(guests)||guests<1||guests>t.seats)return;
   let opened=false;
   this.opening.set(true);this.diningNotice.set('');
   try{await firstValueFrom(this.api.change(ctx.tenantId,ctx.outletId,t.tableId,'open',t.version,guests,this.canCustomer()?this.customer():null));opened=true;if(this.scope()===scope&&!this.destroyed)this.diningNotice.set('Dining session opened. Refreshing table state.');}
   catch{if(this.scope()===scope&&!this.destroyed)this.diningNotice.set('Session opening could not be confirmed. Review refreshed table state before retrying.');}
   finally{this.opening.set(false);if(this.scope()===scope&&!this.destroyed){this.customer.set(null);await this.refreshFloor();if(opened&&!this.destroyed&&scope===this.scope()&&this.table()===t.tableId)this.enterTerminal();}else if(!this.destroyed){this.reset();void this.refreshFloor();}}
 }

}
