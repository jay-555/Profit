import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { CreateEmployeeInvitation, EmployeeInvitation, EmployeeInvitationsService, InvitationOptions } from '../../core/tenant/employee-invitations.service';

@Component({
 selector:'app-employee-invitations',standalone:true,imports:[FormsModule,DatePipe],
 template: `
 <section class="book-card" aria-labelledby="employee-invites-heading">
   <div class="book-bar"><div><h2 id="employee-invites-heading">Employee registration</h2>
   <p class="book-note">Invite a new employee or an existing account. Access starts only after verified acceptance.</p></div>
   <button type="button" class="book-primary" [disabled]="!options()?.intentEnabled || busy() || opened()" (click)="open()">+ Add employee</button></div>
   @if (loading()) {<p role="status">Loading invitation settings…</p>}
   @if (error()) {<p role="alert" class="desk-alert is-error">{{error()}}</p>}
   @if (notice()) {<p role="status" class="desk-alert is-info">{{notice()}}</p>}
   @if (!loading() && !options()?.intentEnabled) {<p class="book-note">Employee invitations are not enabled. You can still add existing registered accounts below.</p>
     <button type="button" [disabled]="busy()" (click)="refresh()">Refresh invitation settings</button>}
   @if (opened() && options()?.intentEnabled) {
     <form #employeeForm="ngForm" (ngSubmit)="save()" class="employee-form" aria-label="Add employee">
       <label>Full name <input class="desk-input" name="fullName" required maxlength="120" [(ngModel)]="name" [disabled]="busy() || !!attempt()"/></label>
       <label>Email address <input class="desk-input" name="email" type="email" email required maxlength="254" [(ngModel)]="email" [disabled]="busy() || !!attempt()"/></label>
       <label>Mobile number (optional) <input class="desk-input" name="mobile" type="tel" placeholder="+919876543210" maxlength="16" [(ngModel)]="mobile" [disabled]="busy() || !!attempt()"/></label>
       <label>Employee role <select class="desk-input" name="role" required [(ngModel)]="role" [disabled]="busy() || !!attempt()"><option value="">Choose a role</option>
       @for(r of options()?.roles ?? [];track r.id){<option [value]="r.id">{{r.label}}</option>}</select></label>
       @if(owner()){
         <fieldset><legend>Assign outlets</legend>
         @for(o of outlets();track o.id){<label class="employee-check"><input type="checkbox" [checked]="selected().includes(o.id)" [disabled]="busy() || !!attempt()" (change)="toggle(o.id,$any($event.target).checked)"/>{{o.name}}</label>}
         @if(!outlets().length){<p>No available outlets.</p>}
         </fieldset>
       }
       @if(!selected().length){<p class="book-note">No outlet access will be assigned. An owner can assign outlets later.</p>}
       @if(attempt()){<p role="status">The previous request may have been saved. Retry the same request to avoid duplicates.</p>}
       <div class="book-actions"><button type="submit" class="book-primary" [disabled]="busy() || (!attempt() && !employeeForm.valid)">{{attempt()?'Retry same invitation':'Create invitation'}}</button>
       <button type="button" [disabled]="busy() || !!attempt()" (click)="close()">Cancel</button></div>
     </form>
   }
   @if(options()?.intentEnabled){
     <div class="book-bar"><h3>Invitations</h3><button type="button" [disabled]="busy() || loading()" (click)="refresh()">Refresh invitations</button></div>
     <label>Search invitations <input class="desk-input" [ngModel]="search()" (ngModelChange)="search.set($event)" placeholder="Name, email or role"/></label>
     <label>Invitation status <select class="desk-input" [ngModel]="filter()" (ngModelChange)="filter.set($event)"><option value="all">All</option>@for(s of statuses;track s){<option [value]="s">{{s}}</option>}</select></label>
     <p class="book-note">Showing page {{offset()/50+1}}. Delivery {{options()?.deliveryEnabled?'enabled':'not enabled'}}.</p>
     <div class="employee-list">
       @for(i of visible();track i.id){
         <article class="employee-invite"><div><strong>{{i.fullName || i.email}}</strong><p>{{i.email}}</p><p>{{i.role}} · {{i.state}} · Delivery: {{i.deliveryState}}</p><p class="book-note">Expires {{i.expiresAt | date:'medium'}}</p></div>
         @if(i.state==='pending' && i.deliveryState==='pending' && options()?.deliveryEnabled){<button type="button" [disabled]="busy() || loading()" (click)="send(i)">Send invitation</button>}
         @if(i.deliveryState==='uncertain' || i.deliveryState==='sending' || i.deliveryState==='failed'){<p class="book-note">Delivery needs reconciliation. Do not send another invitation.</p>}
         <div class="book-actions">
           @if(i.state==='pending'||i.state==='provisioning'||i.state==='invited'){
             <button type="button" [disabled]="busy()||loading()" (click)="change(i,'cancel')">Cancel invitation</button>
             @if(expired(i)){<button type="button" [disabled]="busy()||loading()" (click)="change(i,'expire')">Mark expired</button>}
             @if(i.state==='provisioning' && i.deliveryState==='sending'){<button type="button" [disabled]="busy()||loading()" (click)="change(i,'reconcile')">Reconcile stalled delivery</button>}
             @if(i.state==='provisioning' && i.deliveryState==='failed' && !expired(i)){<button type="button" [disabled]="busy()||loading()" (click)="change(i,'retry')">Prepare retry</button>}
           }
           @if(i.state==='expired'||i.state==='cancelled'){
             <button type="button" [disabled]="busy()||loading()||opened()" (click)="replace(i)">Prepare replacement</button>
           }
           <button type="button" [disabled]="busy()||loading()" (click)="history(i)">Invitation history</button>
         </div>
         @if(historyId()===i.id){<div class="book-note" aria-label="Invitation history">
           @for(event of events();track event.id){<p>{{event.action}} · {{event.createdAt | date:'medium'}}</p>}@empty{<p>No history available.</p>}
         </div>}
         </article>
       }@empty{<p>No matching invitations on this page.</p>}
     </div>
     <div class="book-actions"><button type="button" [disabled]="busy() || loading() || offset()===0" (click)="page(-1)">Previous invitations</button><button type="button" [disabled]="busy() || loading() || invitations().length!==50" (click)="page(1)">Next invitations</button></div>
   }
 </section>`,
 styles:[`
 .employee-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem;margin:1rem 0}
 .employee-form label,.employee-form fieldset{min-width:0}
 .employee-form input,.employee-form select{width:100%;box-sizing:border-box;min-height:44px}
 .employee-form fieldset,.employee-form .book-actions,.employee-form p{grid-column:1/-1}
 .employee-form .employee-check{display:flex;align-items:center;gap:.5rem;min-height:44px}
 .employee-form .employee-check input{width:auto;min-height:auto}
 .employee-list{display:grid;gap:.5rem;margin-top:1rem}
 .employee-invite{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:.75rem;border:1px solid var(--desk-border,#ded9cf);padding:.75rem;border-radius:.5rem;overflow-wrap:anywhere}
 .employee-invite p{margin:.25rem 0}
 button{min-height:44px}
 @media(max-width:767px){.employee-form{grid-template-columns:minmax(0,1fr)}.employee-invite{align-items:flex-start}}
 `]
})
export class EmployeeInvitationsComponent {
 private readonly api=inject(EmployeeInvitationsService);private readonly members=inject(TenantMembersService);
 private readonly tenant=inject(TenantService);private readonly auth=inject(AuthService);private readonly permissions=inject(PermissionService);
 readonly owner=computed(()=>this.permissions.hasRole(['owner']));
 private readonly scope=computed(()=>{const t=this.tenant.activeTenantId(),u=this.auth.user()?.id;return t&&u&&this.permissions.hasPermission('members:manage')?t+':'+u+':'+this.owner():null;});
 private generation=0;
 readonly historyId=signal<string|null>(null);readonly events=signal<{id:number;action:string;createdAt:string}[]>([]);
 expired(i:EmployeeInvitation){return Date.parse(i.expiresAt)<=Date.now();}
 readonly options=signal<InvitationOptions|null>(null);readonly invitations=signal<EmployeeInvitation[]>([]);
 readonly outlets=signal<{id:string;name:string}[]>([]);readonly selected=signal<string[]>([]);
 readonly opened=signal(false);readonly loading=signal(false);readonly busy=signal(false);readonly error=signal('');readonly notice=signal('');
 readonly attempt=signal<CreateEmployeeInvitation|null>(null);readonly search=signal('');readonly filter=signal('all');readonly offset=signal(0);
 readonly statuses=['pending','provisioning','invited','accepted','expired','cancelled'];
 readonly visible=computed(()=>this.invitations().filter(i=>(this.filter()==='all'||i.state===this.filter())&&[i.email,i.fullName||'',i.role].join(' ').toLowerCase().includes(this.search().trim().toLowerCase())));
 name='';email='';mobile='';role='';
 constructor(){effect(()=>{const scope=this.scope();untracked(()=>{this.generation++;this.options.set(null);this.invitations.set([]);this.outlets.set([]);this.busy.set(false);this.loading.set(false);this.error.set('');this.notice.set('');this.offset.set(0);this.historyId.set(null);this.events.set([]);this.resetForm();if(scope)void this.refresh();});});inject(DestroyRef).onDestroy(()=>this.generation++);}
 private current(g:number,s:string|null){return g===this.generation&&s!==null&&s===this.scope();}
 private resetForm(){this.opened.set(false);this.attempt.set(null);this.selected.set([]);this.name=this.email=this.mobile=this.role='';}
 close(){if(!this.busy()&&!this.attempt())this.resetForm();}
 async refresh(){const s=this.scope();if(!s||this.busy()||this.loading())return;const g=this.generation;this.loading.set(true);this.error.set('');
   try{const opts=await this.api.options();if(!this.current(g,s))return;this.options.set(opts);
     if(!opts.intentEnabled){this.invitations.set([]);return;}
     const rows=await this.api.list(this.offset());if(this.current(g,s))this.invitations.set(rows);
   }catch(e){if(this.current(g,s)){this.error.set(extractApiErrorInfo(e).message);this.options.set(null);this.invitations.set([]);}}
   finally{if(this.current(g,s))this.loading.set(false);}
 }
 async open(){if(!this.options()?.intentEnabled||this.busy()||!this.scope())return;const s=this.scope(),g=this.generation;this.error.set('');this.notice.set('');this.resetForm();
   if(this.owner()){this.busy.set(true);try{const o=await this.members.availableOutlets();if(!this.current(g,s))return;this.outlets.set(o);}catch(e){if(this.current(g,s))this.error.set(extractApiErrorInfo(e).message);return;}finally{if(this.current(g,s))this.busy.set(false);}}
   if(this.current(g,s))this.opened.set(true);
 }
 toggle(id:string,checked:boolean){if(!this.owner()||this.busy()||this.attempt()||!this.outlets().some(o=>o.id===id))return;this.selected.update(v=>checked?[...new Set([...v,id])]:v.filter(x=>x!==id));}
 async save(){const s=this.scope(),g=this.generation;if(!s||this.busy()||!this.opened()||!this.options()?.intentEnabled)return;
   let body=this.attempt();if(!body){if(!this.name.trim()||!this.email.trim()||!this.options()?.roles.some(r=>r.id===this.role))return;
     body={fullName:this.name.trim(),email:this.email.trim(),mobileNumber:this.mobile.trim()||null,roleId:this.role,outletIds:this.owner()?[...this.selected()]:[],operationId:crypto.randomUUID()};this.attempt.set(body);}
   this.busy.set(true);this.error.set('');
   try{const result=await this.api.create(body);if(!this.current(g,s))return;this.resetForm();this.offset.set(0);this.notice.set('Invitation recorded. No email has been sent.');this.invitations.update(rows=>[result,...rows.filter(x=>x.id!==result.id)].slice(0,50));}
   catch(e){if(this.current(g,s)){const info=extractApiErrorInfo(e);this.error.set(info.message);if(info.status>=400&&info.status<500)this.attempt.set(null);}}
   finally{if(this.current(g,s))this.busy.set(false);}
 }
 async replace(i:EmployeeInvitation){const s=this.scope(),g=this.generation;if(!s||this.opened()||this.busy()||!['expired','cancelled'].includes(i.state))return;
   await this.open();if(!this.current(g,s)||!this.opened())return;
   this.name=i.fullName??'';this.email=i.email;this.role=this.options()?.roles.find(r=>r.key===i.role)?.id??'';
   this.notice.set('Review replacement details and select current outlets. A new invitation will be created; the old link stays closed.');
 }
 async send(i:EmployeeInvitation){const s=this.scope(),g=this.generation;if(!s||this.busy()||!this.options()?.deliveryEnabled||i.state!=='pending'||i.deliveryState!=='pending')return;
   this.busy.set(true);this.error.set('');this.notice.set('');
   // Remove the send action until a server refresh confirms status.
   this.invitations.update(rows=>rows.map(x=>x.id===i.id?{...x,deliveryState:'sending'}:x));
   try{const result=await this.api.send(i.id,i.version);if(this.current(g,s)){this.invitations.update(rows=>rows.map(x=>x.id===result.id?result:x));this.notice.set('Delivery status updated. Membership remains pending until acceptance.');}}
   catch(e){if(this.current(g,s))this.error.set(extractApiErrorInfo(e).message+' Refresh to reconcile delivery status.');}
   finally{if(this.current(g,s))this.busy.set(false);}
 }
 async change(i:EmployeeInvitation,action:'cancel'|'expire'|'reconcile'|'retry'){
   const s=this.scope(),g=this.generation;if(!s||this.busy()||this.loading()||!this.options()?.intentEnabled)return;
   if(!window.confirm(action==='cancel'?'Cancel this invitation? The employee will not be able to accept it.':action==='retry'?'Prepare a retry of a definite failed delivery? No email is sent yet.':'Update invitation status?'))return;
   this.busy.set(true);this.error.set('');this.notice.set('');this.historyId.set(null);this.events.set([]);
   try{const result=await this.api.change(i.id,i.version,action);if(this.current(g,s)){this.invitations.update(rows=>rows.map(x=>x.id===result.id?result:x));this.notice.set('Invitation status updated.');}}
   catch(e){if(this.current(g,s))this.error.set(extractApiErrorInfo(e).message+' Refresh before retrying.');}
   finally{if(this.current(g,s))this.busy.set(false);}
 }
 async history(i:EmployeeInvitation){const s=this.scope(),g=this.generation;if(!s||this.busy()||this.loading())return;
   this.busy.set(true);this.error.set('');this.historyId.set(null);this.events.set([]);
   try{const rows=await this.api.history(i.id);if(this.current(g,s)){this.events.set(rows);this.historyId.set(i.id);}}
   catch(e){if(this.current(g,s))this.error.set(extractApiErrorInfo(e).message);}
   finally{if(this.current(g,s))this.busy.set(false);}
 }
 page(delta:number){if(this.busy()||this.loading())return;this.offset.update(x=>Math.max(0,x+delta*50));void this.refresh();}
}
