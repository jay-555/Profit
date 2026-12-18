import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { Observable, firstValueFrom, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { OrderDetails, OrderScope } from '../../core/models/order.models';

export function orderError(error: unknown): string {
  const info = extractApiErrorInfo(error);
  if (info.status === 0) {
    return 'Unable to reach the server. Check your connection and refresh before retrying.';
  }
  if (info.status >= 500 && info.status !== 503) {
    return 'Something went wrong while updating the order. Refresh before retrying.';
  }
  if (error instanceof HttpErrorResponse && info.message) {
    return info.message;
  }
  return 'Request could not be verified. Refresh before retrying.';
}
export function validOrderItem(quantity:number,notes:string|null):boolean {
  return Number.isInteger(quantity)&&quantity>=1&&quantity<=99&&(notes?.length??0)<=500;
}
type Scope=OrderScope & {userId:string; accessKey:string; accessRevision:number; selectionRevision:number};
type State={scope:Scope; id:string; sessionId?:string; details:OrderDetails|null; error:string; loading:boolean; recovery:boolean};
@Injectable()
export class OrderWorkspaceStore implements OnDestroy {
  private readonly api=inject(OrdersService);
  private readonly auth=inject(AuthService);
  private readonly tenant=inject(TenantService);
  private readonly outlets=inject(OutletSelectionService);
  private readonly state=signal<State|null>(null);
  private readonly pending=signal(false);
  private destroyed=false;
  private sequence=0;
  private readonly unblock=this.outlets.registerBlocker(()=>this.pending());
  readonly scope=computed<Scope|null>(()=>{
    const t=this.tenant.activeTenant(),o=this.outlets.selected(),u=this.auth.user();
    const grants=this.tenant.activePermissions?.() ?? t?.permissions ?? [];
    const accessRevision=this.tenant.accessRevision?.()??0,selectionRevision=this.outlets.selectionRevision?.()??0;
    return t&&o?.isActive&&o.tenantId===t.tenantId&&u&&['orders:read','menu:read','tables:read'].every(p=>grants.includes(p as typeof grants[number]))
      ?{tenantId:t.tenantId,outletId:o.id,userId:u.id,accessKey:JSON.stringify([t.role,[...new Set(grants)].sort()]),accessRevision,selectionRevision}:null;
  },{equal:(a,b)=>a===b||!!a&&!!b&&a.tenantId===b.tenantId&&a.outletId===b.outletId&&a.userId===b.userId&&a.accessKey===b.accessKey&&a.accessRevision===b.accessRevision&&a.selectionRevision===b.selectionRevision});
  private readonly current=computed(()=>{const s=this.state();return s&&s.scope===this.scope()?s:null;});
  readonly details=computed(()=>this.current()?.details??null);
  readonly error=computed(()=>this.current()?.error??'');
  readonly loading=computed(()=>this.current()?.loading??false);
  readonly recoveryRequired=computed(()=>this.current()?.recovery??false);
  readonly busy=this.pending.asReadonly();
  readonly editable=computed(()=>this.details()?.order.status==='draft'&&!this.busy()&&!this.loading()&&!this.recoveryRequired());
  private live(scope:Scope,seq:number){return !this.destroyed&&this.scope()===scope&&this.sequence===seq;}
  async open(id:string,sessionId?:string):Promise<void>{
    const scope=this.scope();
    if(!scope||!id||this.pending()||this.destroyed)return;
    const seq=++this.sequence;
    const previous=this.current();
    const retained=previous?.id===id && previous.sessionId===sessionId ? previous.details : null;
    this.state.set({scope,id,sessionId,details:retained,error:'',loading:true,recovery:false});
    try{
      const details=await firstValueFrom(this.api.details(scope,id));
      if(details.order.id!==id||(sessionId!==undefined&&details.order.sessionId!==sessionId))throw new Error('Unexpected order');
      if(this.live(scope,seq))this.state.set({scope,id,sessionId,details,error:'',loading:false,recovery:false});
    }catch(e){if(this.live(scope,seq))this.state.set({scope,id,sessionId,details:null,error:orderError(e),loading:false,recovery:true});}
  }
  async refresh(){const s=this.current();if(s)await this.open(s.id,s.sessionId);}
  // Caller owns a stable UUID across retries, including after ambiguous network failure.
  async create(orderId:string,sessionId:string,requireNoDraft=false):Promise<'rejected'|'unknown'|'verified'>{
    const scope=this.scope();
    if(!this.tenant.activeTenant()?.permissions?.includes('orders:create')||!scope||!orderId||!sessionId||this.pending()||this.loading()||this.destroyed)return 'unknown';
    const seq=++this.sequence;this.pending.set(true);
    this.state.set({scope,id:orderId,sessionId,details:null,error:'',loading:false,recovery:false});
    let acknowledged=false;
    try{
      const header=await firstValueFrom(this.api.create(scope,orderId,sessionId,requireNoDraft));
      if(header.id!==orderId||header.sessionId!==sessionId)throw new Error('Unexpected order');
      acknowledged=true;
      if(!this.live(scope,seq))return 'unknown';
      const details=await firstValueFrom(this.api.details(scope,orderId));
      if(details.order.id!==orderId||details.order.sessionId!==sessionId)throw new Error('Unexpected order');
      if(!this.live(scope,seq))return 'unknown';
      this.state.set({scope,id:orderId,sessionId,details,error:'',loading:false,recovery:false});return 'verified';
    }catch(e){
      if(!this.live(scope,seq))return 'unknown';
      const rejected=requireNoDraft&&!acknowledged&&e instanceof HttpErrorResponse&&e.status===409&&(
        ['draft_exists','dispatch_pending','session_billed'].includes(e.error?.code)||
        e.error?.detail==='A draft already exists. Refresh and review existing orders before starting another cart.');
      this.state.set({scope,id:orderId,sessionId,details:null,error:orderError(e),loading:false,recovery:!rejected});
      return rejected?'rejected':'unknown';
    }
    finally{this.pending.set(false);}
  }
  private async mutate(request:(scope:Scope,d:OrderDetails)=>Observable<OrderDetails>, permission: 'orders:update'|'orders:cancel'='orders:update',expectedStatus?:OrderDetails['order']['status']){
    if(!this.tenant.activeTenant()?.permissions?.includes(permission))return;
    const s=this.current(),d=s?.details;
    if(!s||!d||!this.editable()||!Number.isSafeInteger(d.order.version)||d.order.version<0||this.destroyed)return;
    const seq=++this.sequence;this.pending.set(true);this.state.set({...s,error:''});
    try{
      const details=await firstValueFrom(request(s.scope,d));
      if(details.order.id!==d.order.id||details.order.sessionId!==d.order.sessionId||details.order.version<=d.order.version||(expectedStatus!==undefined&&(details.order.status!==expectedStatus||details.order.version!==d.order.version+1)))throw new Error('Unexpected order version');
      if(this.live(s.scope,seq))this.state.set({...s,details,error:'',recovery:false});
    }catch(e){if(this.live(s.scope,seq))this.state.set({...s,error:orderError(e),recovery:true});}
    finally{this.pending.set(false);}
  }
  add(itemId:string,menuItemId:string,quantity:number,notes:string|null=null,variantId:string|null=null,modifierOptionIds:string[]=[],expectedLineTotal?:number){
    if(!itemId||!menuItemId||!validOrderItem(quantity,notes))return;
    return this.mutate((s,d)=>this.api.add(s,d.order.id,{itemId,menuItemId,quantity,notes,version:d.order.version,variantId,modifierOptionIds,...(expectedLineTotal===undefined?{}:{expectedLineTotal})}));
  }
  customize(itemId:string,quantity:number,notes:string|null,variantId:string|null,modifierOptionIds:string[],expectedLineTotal?:number){
    if(!validOrderItem(quantity,notes)||!this.details()?.items.some(i=>i.id===itemId))return;
    return this.mutate((s,d)=>this.api.customize(s,d.order.id,itemId,{quantity,notes,variantId,modifierOptionIds,version:d.order.version,...(expectedLineTotal===undefined?{}:{expectedLineTotal})}));
  }
  update(itemId:string,quantity:number,notes:string|null){
    if(!validOrderItem(quantity,notes)||!this.details()?.items.some(i=>i.id===itemId))return;
    return this.mutate((s,d)=>this.api.update(s,d.order.id,itemId,{quantity,notes,version:d.order.version}));
  }
  remove(itemId:string){
    if(!this.details()?.items.some(i=>i.id===itemId))return;
    return this.mutate((s,d)=>this.api.remove(s,d.order.id,itemId,d.order.version));
  }
  confirm(expectedSubtotal?:number,customerAcknowledged?:boolean){
    if(!this.details()?.items.length)return;
    return this.mutate((s,d)=>this.api.confirm(s,d.order.id,d.order.version,expectedSubtotal,customerAcknowledged),'orders:update','confirmed');
  }
  cancel(reason:string){
    const text=reason.trim();
    if(!text||text.length>500)return;
    return this.mutate((s,d)=>this.api.cancel(s,d.order.id,d.order.version,text).pipe(
      switchMap(()=>this.scope()===s ? this.api.details(s,d.order.id) : new Observable<OrderDetails>(subscriber=>subscriber.error(new Error('Scope changed'))))), 'orders:cancel');
  }
  ngOnDestroy(){this.destroyed=true;++this.sequence;this.state.set(null);this.unblock();}
}
