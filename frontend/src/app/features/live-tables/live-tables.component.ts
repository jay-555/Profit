import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { LiveTable, LiveTableAction, LiveTableStatus, LiveTablesService } from '../../core/tenant/live-tables.service';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { firstValueFrom } from 'rxjs';
import { canChange } from './live-table-actions';
@Component({
 selector:'app-live-tables', standalone:true, imports:[RouterLink,PageStateComponent],
 templateUrl:'./live-tables.component.html', styleUrl:'./live-tables.component.css'
})
export class LiveTablesComponent {
 private readonly tenant=inject(TenantService);
 private readonly auth=inject(AuthService);
 readonly outlets=inject(OutletSelectionService);
 private readonly api=inject(LiveTablesService);
 readonly scope=computed(()=>{
   const t=this.tenant.activeTenant(), o=this.outlets.selected(), u=this.auth.user()?.id;
   return t?.role==='owner' && o?.isActive && o.tenantId===t.tenantId && u
     ? {tenant:t.tenantId,outlet:o.id,user:u,name:o.name} : null;
 });
 private readonly result=signal<{key:string;rows:LiveTable[];error:string;loading:boolean}|null>(null);
 private readonly refreshCount=signal(0);
 private key(s: NonNullable<ReturnType<typeof this.scope>>) { return JSON.stringify([s.tenant,s.outlet,s.user]); }
 readonly current=computed(()=>{const s=this.scope(), r=this.result();return s && r?.key===this.key(s)?r:null;});
 readonly rows=computed(()=>this.current()?.rows ?? []);
 readonly area=signal('');
 readonly status=signal<LiveTableStatus|'all'>('all');
 readonly selectedId=signal<string|null>(null);
 readonly selected=computed(()=>this.rows().find(t=>t.tableId===this.selectedId()) ?? null);
 readonly areas=computed(()=>Array.from(new Map(this.rows().map(t=>[t.areaId,t.areaName])).entries()).map(([id,name])=>({id,name})));
 readonly groups=computed(()=>this.areas().filter(a=>!this.area()||a.id===this.area()).map(a=>({...a,tables:this.rows().filter(t=>t.areaId===a.id&&(this.status()==='all'||t.status===this.status()))})).filter(a=>a.tables.length));
 readonly counts=computed(()=>({total:this.rows().length,available:this.rows().filter(t=>t.status==='available').length,occupied:this.rows().filter(t=>t.status==='occupied').length,cleaning:this.rows().filter(t=>t.status==='cleaning').length}));
 readonly busy=signal(false);
 readonly guests=signal(1);
 readonly confirming=signal(false);
 private readonly feedback=signal<{key:string;message:string;error:boolean}|null>(null);
 readonly notice=computed(()=>{const s=this.scope(), f=this.feedback();return s && f?.key===this.key(s)?f:null;});
 private destroyed=false;
 private readonly destroyRef=inject(DestroyRef);
 readonly canChange=canChange;
 select(id:string|null){if(this.busy())return;this.selectedId.set(id);this.guests.set(1);this.confirming.set(false);}
 async change(action:LiveTableAction){
   const s=this.scope(), t=this.selected();
   if(!s||!t||this.busy()||this.current()?.loading||this.current()?.error||!canChange(t,action,this.guests())||(action==='close'&&!this.confirming()))return;
   const key=this.key(s);
   this.busy.set(true);this.feedback.set(null);this.confirming.set(false);
   let message='Table updated successfully.',error=false;
   try{await firstValueFrom(this.api.change(s.tenant,s.outlet,t.tableId,action,t.version,this.guests()));}
   catch(e:unknown){error=true;message=e instanceof HttpErrorResponse && e.status===409?'Table changed. Review the refreshed status before retrying.':'Operation could not be confirmed. Review the refreshed floor before retrying.';}
   finally{
     if(!this.destroyed){
       this.busy.set(false);
       const now=this.scope();
       if(now && this.key(now)===key){
         this.feedback.set({key,message,error});
         this.result.set({key,rows:[],error:'',loading:true});
         this.refreshCount.update(n=>n+1);
       }
     }
   }
 }
 constructor(){
   const release=this.outlets.registerBlocker(()=>this.busy());
   this.destroyRef.onDestroy(()=>{this.destroyed=true;release();});
   effect(()=>{this.scope();untracked(()=>{this.feedback.set(null);this.confirming.set(false);this.guests.set(1);});});
   effect((onCleanup)=>{const s=this.scope(); this.refreshCount();
     untracked(()=>this.clearFilters());
     if(!s){this.result.set(null);return;}
     const key=this.key(s);
     this.result.set({key,rows:[],error:'',loading:true});
     const sub=this.api.get(s.tenant,s.outlet).subscribe({
       next:rows=>{if(this.scope() && this.key(this.scope()!)===key)this.result.set({key,rows,error:'',loading:false});},
       error:(e:unknown)=>{if(this.scope() && this.key(this.scope()!)===key)this.result.set({key,rows:[],error:e instanceof HttpErrorResponse && e.status===503?'Live table database is not available yet. Contact your administrator.':'Unable to load the restaurant floor. Please retry.',loading:false});}
     });
     onCleanup(()=>sub.unsubscribe());
   });
 }
 refresh(){if(this.busy())return;this.feedback.set(null);this.selectedId.set(null);this.refreshCount.update(n=>n+1);}
 clearFilters(){this.confirming.set(false);this.guests.set(1);this.area.set('');this.status.set('all');this.selectedId.set(null);}
}
