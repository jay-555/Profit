import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, DestroyRef } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { LiveTablesService, LiveTable, DiningCustomer, DiningCustomerScope } from '../../core/tenant/live-tables.service';
import { DiningCustomerComponent } from '../live-tables/dining-customer.component';
import { CurrencyPipe } from '@angular/common';
import { PermissionService } from '../../core/auth/permission.service';
import { POS_ACCESS } from '../../core/auth/desk-access';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { DEMO_MENU, DemoItem, DemoLine, addDemoLine } from './pos-demo.data';

@Component({selector:'app-pos',standalone:true,imports:[CurrencyPipe,RouterLink,DiningCustomerComponent],templateUrl:'./pos.component.html',styleUrl:'./pos.component.css',changeDetection:ChangeDetectionStrategy.Eager})
export class PosComponent {
 readonly outlets=inject(OutletSelectionService);
 private readonly tenant=inject(TenantService);
 private readonly auth=inject(AuthService);
 private readonly permissions=inject(PermissionService);
 readonly allowed=computed(()=>this.permissions.hasAllPermissions(POS_ACCESS));
 readonly scope=computed(()=>{
   const outlet=this.outlets.selected(), tenant=this.tenant.activeTenantId(), user=this.auth.user()?.id;
   return this.allowed()&&outlet?.isActive&&outlet.tenantId===tenant&&user?JSON.stringify([tenant,outlet.id,user]):null;
 });
 private readonly api=inject(LiveTablesService);
 readonly diningScope=computed<DiningCustomerScope|null>(()=>{const o=this.outlets.selected();const t=this.tenant.activeTenantId();return this.scope()&&o&&t?{tenantId:t,outletId:o.id}:null;});
 readonly canOpen=computed(()=>this.permissions.hasPermission('tables:manage'));
 readonly canCustomer=computed(()=>this.permissions.hasAllPermissions(['guests:read','guests:manage']));
 private readonly floorState=signal<{scope:string;rows:LiveTable[];loading:boolean;error:string}|null>(null);
 readonly floor=computed(()=>{const f=this.floorState();return f?.scope===this.scope()?f:null;});
 readonly rows=computed(()=>this.floor()?.rows??[]);
 readonly selectedTable=computed(()=>this.rows().find(t=>t.tableId===this.table())??null);
 readonly session=computed(()=>{const t=this.selectedTable();return t?.status==='occupied'?t.sessionId:null;});
 readonly guests=signal(1);
 readonly customer=signal<DiningCustomer|null>(null);
 readonly opening=signal(false);
 readonly diningNotice=signal('');
 private generation=0;
 private destroyed=false;
 readonly category=signal('All items');
 readonly search=signal('');
 readonly diet=signal('all');
 readonly table=signal('');
 readonly cart=signal<DemoLine[]>([]);
 readonly custom=signal<DemoItem|null>(null);
 readonly variant=signal(0);
 readonly extras=signal<string[]>([]);
 readonly status=signal('');
 readonly held=signal(false);
 readonly cartOpen=signal(false);
 readonly categories=['All items',...new Set(DEMO_MENU.map(i=>i.category))];
 readonly visible=computed(()=>DEMO_MENU.filter(i=>(this.category()==='All items'||i.category===this.category())&&i.name.toLowerCase().includes(this.search().trim().toLowerCase())&&(this.diet()==='all'||i.veg===(this.diet()==='veg'))));
 readonly count=computed(()=>this.cart().reduce((s,l)=>s+l.quantity,0));
 readonly subtotal=computed(()=>this.cart().reduce((s,l)=>s+l.quantity*l.unit,0));
 readonly editable=computed(()=>!!this.scope()&&!!this.session()&&!this.held()&&!this.opening()&&!this.floor()?.loading&&!this.floor()?.error);
 constructor(){
   effect(()=>{this.scope();untracked(()=>{this.reset();this.floorState.set(null);this.diningNotice.set('');void this.refreshFloor();});});
   const release=this.outlets.registerBlocker(()=>this.opening());
   inject(DestroyRef).onDestroy(()=>{this.destroyed=true;this.generation++;release();});
 }
 reset(){if(this.opening())return;this.customer.set(null);this.guests.set(1);this.table.set('');this.cart.set([]);this.custom.set(null);this.held.set(false);this.cartOpen.set(false);this.status.set('');this.category.set('All items');this.search.set('');this.diet.set('all');}
 selectTable(value:string){if(!this.scope()||this.cart().length||this.held()||this.opening()||this.floor()?.loading||this.floor()?.error)return;if(value&&!this.rows().some(t=>t.tableId===value&&t.status!=='cleaning'))return;this.table.set(value);this.guests.set(1);this.customer.set(null);this.status.set('');this.diningNotice.set('');}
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
   if(!ctx||!scope||!t||t.status!=='available'||t.sessionId||!this.canOpen()||this.opening()||this.floor()?.loading||this.floor()?.error||!Number.isInteger(guests)||guests<1||guests>t.seats)return;
   this.opening.set(true);this.diningNotice.set('');
   try{await firstValueFrom(this.api.change(ctx.tenantId,ctx.outletId,t.tableId,'open',t.version,guests,this.canCustomer()?this.customer():null));if(this.scope()===scope&&!this.destroyed)this.diningNotice.set('Dining session opened. Refreshing table state.');}
   catch{if(this.scope()===scope&&!this.destroyed)this.diningNotice.set('Session opening could not be confirmed. Review refreshed table state before retrying.');}
   finally{this.opening.set(false);if(this.scope()===scope&&!this.destroyed){this.customer.set(null);await this.refreshFloor();}else if(!this.destroyed){this.reset();void this.refreshFloor();}}
 }
 add(item:DemoItem){if(!this.editable()||item.unavailable)return;if(item.variants||item.extras){this.custom.set(item);this.variant.set(0);this.extras.set([]);}else this.cart.update(lines=>addDemoLine(lines,item));}
 toggleExtra(name:string,checked:boolean){this.extras.update(values=>checked?[...new Set([...values,name])]:values.filter(v=>v!==name));}
 applyCustom(){const item=this.custom();if(!item||!this.editable())return;this.cart.update(lines=>addDemoLine(lines,item,this.variant(),this.extras()));this.custom.set(null);}
 quantity(key:string,delta:number){if(!this.editable())return;this.cart.update(lines=>lines.map(l=>l.key===key?{...l,quantity:Math.min(99,l.quantity+delta)}:l).filter(l=>l.quantity>0));}
 note(key:string,value:string){if(this.editable())this.cart.update(lines=>lines.map(l=>l.key===key?{...l,notes:value.slice(0,500)}:l));}
 hold(){if(!this.editable()||!this.count())return;this.held.set(true);this.status.set('Sample order held in memory only.');}
 resume(){if(!this.scope()||!this.held())return;this.held.set(false);this.status.set('Sample order resumed.');}
 simulateKitchen(){if(!this.editable()||!this.count())return;this.status.set('Demo only: kitchen action simulated. No KOT was sent.');}
}
