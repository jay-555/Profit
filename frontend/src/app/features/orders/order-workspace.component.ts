import { CurrencyPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import { environment } from '../../../environments/environment';
import { MenuCategory, MenuItem } from '../../core/models/menu.models';
import { OrderPage } from '../../core/models/order.models';
import { OrdersService } from '../../core/tenant/orders.service';
import { LiveTablesService, LiveTable } from '../../core/tenant/live-tables.service';
import { OrderWorkspaceStore, orderError } from './order-workspace.store';
import { browseMenu } from './order-menu';

@Component({standalone:true,imports:[RouterLink,CurrencyPipe],providers:[OrderWorkspaceStore],
  templateUrl:'./order-workspace.component.html',styleUrl:'./order-workspace.component.css'})
export class OrderWorkspaceComponent {
  readonly store=inject(OrderWorkspaceStore);
  private readonly route=inject(ActivatedRoute);
  private readonly params=toSignal(this.route.paramMap,{initialValue:this.route.snapshot.paramMap});
  private readonly query=toSignal(this.route.queryParamMap,{initialValue:this.route.snapshot.queryParamMap});
  private readonly api=inject(OrdersService);
  private readonly floor=inject(LiveTablesService);
  private readonly http=inject(HttpClient);
  readonly session=computed(()=>this.params().get('sessionId')??'');
  readonly context=computed(()=>{
    const scope=this.store.scope(),session=this.session();
    return scope&&session&&this.query().get('outlet')===scope.outletId?{scope,session}:null;
  });
  private readonly result=signal<{context:NonNullable<ReturnType<typeof this.context>>;menu:ReturnType<typeof browseMenu>;page:OrderPage;tables:LiveTable[]}|null>(null);
  private readonly failure=signal<{context:NonNullable<ReturnType<typeof this.context>>;message:string}|null>(null);
  private readonly reload=signal(0);
  readonly current=computed(()=>{const r=this.result();return r&&r.context===this.context()?r:null;});
  readonly error=computed(()=>{const f=this.failure();return f&&f.context===this.context()?f.message:'';});
  readonly category=signal('');
  readonly search=signal('');
  readonly visible=computed(()=>this.current()?.menu.items.filter(i=>(!this.category()||i.categoryId===this.category())&&i.name.toLowerCase().includes(this.search().trim().toLowerCase()))??[]);
  readonly details=computed(()=>{const d=this.store.details();return this.context()&&d?.order.sessionId===this.session()?d:null;});
  constructor(){
    effect(cleanup=>{
      const ctx=this.context();this.reload();
      untracked(()=>{this.result.set(null);this.failure.set(null);this.category.set('');this.search.set('');});
      if(!ctx)return;
      const headers={'X-Tenant-Id':ctx.scope.tenantId,'X-Outlet-Id':ctx.scope.outletId};
      const base=environment.apiBaseUrl+'/tenants/current/menu';
      const sub=forkJoin({
        categories:this.http.get<MenuCategory[]>(base+'/categories',{headers}),
        items:this.http.get<MenuItem[]>(base+'/items',{headers,params:{outletId:ctx.scope.outletId}}),
        page:this.api.list(ctx.scope,ctx.session),
        floor:this.floor.get(ctx.scope.tenantId,ctx.scope.outletId)
      }).subscribe({next:r=>{
        if(this.context()!==ctx)return;
        const tables=r.floor.filter(t=>t.sessionId===ctx.session&&t.status==='occupied');
        if(!tables.length){this.failure.set({context:ctx,message:'This dining session is no longer active in the selected outlet.'});return;}
        this.result.set({context:ctx,menu:browseMenu(r.categories,r.items,ctx.scope),page:r.page,tables});
      },error:e=>{if(this.context()===ctx)this.failure.set({context:ctx,message:orderError(e)});}});
      cleanup(()=>sub.unsubscribe());
    });
  }
  refresh(){if(!this.store.busy())this.reload.update(n=>n+1);}
  selectOrder(id:string){if(this.current()?.page.orders.some(o=>o.id===id&&o.sessionId===this.session()))void this.store.open(id);}
}
