import { Component, computed, effect, inject, signal, DestroyRef, untracked, ChangeDetectionStrategy } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { AuthService } from '../../core/auth/auth.service';
import { MenuItem } from './models/menu.models';
import { OutletPricingService, PricingKind, PricingConfig, parseOverride } from './outlet-pricing.service';
@Component({standalone:true,imports:[RouterLink,CurrencyPipe],templateUrl:'./outlet-pricing.component.html',changeDetection: ChangeDetectionStrategy.Eager,
styleUrl:'./outlet-pricing.component.css'})
export class OutletPricingComponent {
  private tenant=inject(TenantService);private auth=inject(AuthService);readonly outlets=inject(OutletSelectionService);
  private http=inject(HttpClient);private api=inject(OutletPricingService);
  readonly scope=computed(()=>{const t=this.tenant.activeTenant(),o=this.outlets.selected(),u=this.auth.user()?.id;return t?.role.toLowerCase()==='owner'&&o?.isActive&&o.tenantId===this.tenant.activeTenantId()&&u?{tenantId:o.tenantId,outletId:o.id,user:u}:null;});
  readonly catalog=signal<{scope:NonNullable<ReturnType<OutletPricingComponent['scope']>>;items:MenuItem[]}|null>(null);
  readonly items=computed(()=>{const c=this.catalog();return c&&c.scope===this.scope()?c.items:[];});
  readonly dishId=signal('');readonly dish=computed(()=>this.items().find(i=>i.id===this.dishId()));
  readonly selected=signal<{kind:PricingKind;id:string;name:string}|null>(null);
  readonly config=signal<PricingConfig|null>(null);readonly price=signal('');readonly available=signal(true);
  readonly busy=signal(false);readonly loading=signal(false);readonly error=signal('');readonly message=signal('');
  readonly valid=computed(()=>parseOverride(this.price())!==undefined);
  private seq=0;private dead=false;
  constructor(){
    const unblock=this.outlets.registerBlocker(()=>this.busy());
    inject(DestroyRef).onDestroy(()=>{this.dead=true;this.seq++;unblock();});
    effect(()=>{const s=this.scope();untracked(()=>{this.seq++;this.catalog.set(null);this.dishId.set('');this.selected.set(null);this.config.set(null);this.error.set('');this.message.set('');this.loading.set(false);if(s)void this.load();});});
  }
  private fail(e: unknown): void {
    const info = extractApiErrorInfo(e);
    this.error.set(
      e instanceof HttpErrorResponse
        ? info.message
        : 'Request failed. Reload before making another change.'
    );
  }
  async load(){const s=this.scope();if(!s||this.busy())return;const n=++this.seq;this.loading.set(true);this.catalog.set(null);this.selected.set(null);this.config.set(null);this.error.set('');this.message.set('');
    try{const rows=await firstValueFrom(this.http.get<MenuItem[]>(environment.apiBaseUrl+'/tenants/current/menu/items',{headers:{'X-Tenant-Id':s.tenantId,'X-Outlet-Id':s.outletId}}));if(this.live(s,n))this.catalog.set({scope:s,items:rows.filter(i=>i.tenantId===s.tenantId&&!i.archivedAt)});}
    catch(e){if(this.live(s,n))this.fail(e);}finally{if(this.live(s,n))this.loading.set(false);}
  }
  private live(s:ReturnType<typeof this.scope>,n:number){return !this.dead&&this.scope()===s&&this.seq===n;}
  chooseDish(id:string){if(this.busy())return;this.seq++;this.loading.set(false);this.dishId.set(id);this.selected.set(null);this.config.set(null);this.error.set('');this.message.set('');}
  async choose(kind:PricingKind,id:string,name:string){const s=this.scope(),d=this.dish();if(!s||!d||this.busy())return;
    if(!(kind==='variants'?d.variants.some(v=>v.id===id&&v.tenantId===s.tenantId&&v.menuItemId===d.id):d.modifierGroups.some(g=>g.tenantId===s.tenantId&&g.menuItemId===d.id&&g.options.some(o=>o.id===id&&o.tenantId===s.tenantId&&o.modifierGroupId===g.id))))return;
    const n=++this.seq;this.selected.set({kind,id,name});this.config.set(null);this.loading.set(true);this.error.set('');this.message.set('');
    try{const c=await firstValueFrom(this.api.get(s,kind,id));if(this.live(s,n))this.accept(c,kind,id);}
    catch(e){if(this.live(s,n))this.fail(e);}finally{if(this.live(s,n))this.loading.set(false);}
  }
  private accept(c:PricingConfig,k:PricingKind,id:string){if((k==='variants'?c.variantId:c.modifierOptionId)!==id)throw Error('Mismatched response');this.config.set(c);this.price.set(c.priceOverride===null?'':String(c.priceOverride));this.available.set(c.outletAvailable??true);}
  async write(reset=false){const s=this.scope(),v=this.selected(),price=parseOverride(this.price());if(!s||!v||!this.config()||this.busy()||this.loading()||(!reset&&price===undefined))return;
    const n=++this.seq;this.busy.set(true);this.error.set('');this.message.set('');
    try{const c=await firstValueFrom(reset?this.api.reset(s,v.kind,v.id):this.api.save(s,v.kind,v.id,price??null,this.available()));if(this.live(s,n)){this.accept(c,v.kind,v.id);this.message.set(reset?'Master configuration restored.':'Outlet configuration saved.');}}
    catch(e){if(this.live(s,n)){this.config.set(null);this.fail(e);}}finally{this.busy.set(false);}
  }
}
