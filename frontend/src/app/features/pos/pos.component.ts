import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { PermissionService } from '../../core/auth/permission.service';
import { POS_ACCESS } from '../../core/auth/desk-access';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { DEMO_MENU, DemoItem, DemoLine, addDemoLine } from './pos-demo.data';

@Component({selector:'app-pos',standalone:true,imports:[CurrencyPipe],templateUrl:'./pos.component.html',styleUrl:'./pos.component.css',changeDetection:ChangeDetectionStrategy.Eager})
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
 readonly editable=computed(()=>!!this.scope()&&!!this.table()&&!this.held());
 constructor(){
   effect(()=>{this.scope();untracked(()=>this.reset());});
 }
 reset(){this.table.set('');this.cart.set([]);this.custom.set(null);this.held.set(false);this.cartOpen.set(false);this.status.set('');this.category.set('All items');this.search.set('');this.diet.set('all');}
 selectTable(value:string){if(!this.scope()||this.cart().length||this.held())return;this.table.set(value);this.status.set('');}
 add(item:DemoItem){if(!this.editable()||item.unavailable)return;if(item.variants||item.extras){this.custom.set(item);this.variant.set(0);this.extras.set([]);}else this.cart.update(lines=>addDemoLine(lines,item));}
 toggleExtra(name:string,checked:boolean){this.extras.update(values=>checked?[...new Set([...values,name])]:values.filter(v=>v!==name));}
 applyCustom(){const item=this.custom();if(!item||!this.editable())return;this.cart.update(lines=>addDemoLine(lines,item,this.variant(),this.extras()));this.custom.set(null);}
 quantity(key:string,delta:number){if(!this.editable())return;this.cart.update(lines=>lines.map(l=>l.key===key?{...l,quantity:Math.min(99,l.quantity+delta)}:l).filter(l=>l.quantity>0));}
 note(key:string,value:string){if(this.editable())this.cart.update(lines=>lines.map(l=>l.key===key?{...l,notes:value.slice(0,500)}:l));}
 hold(){if(!this.editable()||!this.count())return;this.held.set(true);this.status.set('Sample order held in memory only.');}
 resume(){if(!this.scope()||!this.held())return;this.held.set(false);this.status.set('Sample order resumed.');}
 simulateKitchen(){if(!this.editable()||!this.count())return;this.status.set('Demo only: kitchen action simulated. No KOT was sent.');}
}
