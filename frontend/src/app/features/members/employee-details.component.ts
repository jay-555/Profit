import { DatePipe } from '@angular/common';
import { Component, DestroyRef, inject, input, effect, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpContext } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorMessage, SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
interface Details {fullName:string|null;mobileNumber:string|null;updatedAt:string|null;}
@Component({selector:'app-employee-details',standalone:true,imports:[FormsModule,DatePipe],template:`
 @if(opened()){
 <form class="desk-form" (ngSubmit)="save()" aria-label="Employee details">
 <p class="book-note">Restaurant-specific details only. Login email and password are unchanged.</p>
 @if(error()){<p role="alert">{{error()}}</p>}
 @if(loaded()){
 <label>Employee name <input class="desk-input" name="name" maxlength="120" [(ngModel)]="name" [disabled]="busy()"/></label>
 <label>Mobile number <input class="desk-input" name="mobile" type="tel" maxlength="16" [(ngModel)]="mobile" [disabled]="busy()"/></label>
 <button type="submit" [disabled]="busy()">Save employee details</button>
 }
 <button type="button" [disabled]="busy()" (click)="close()">Close details</button>
 </form>
 }@else{<button type="button" (click)="open()">Edit employee details</button>}
 <button type="button" [disabled]="busy()" (click)="history()">Employee history</button>
 @if(historyOpen()){
 <section aria-label="Employee audit history">
 @if(historyError()){<p role="alert">{{historyError()}}</p>}
 @for(event of events();track event.id){<p>{{event.action}} · {{event.createdAt | date:'medium'}}</p>}@empty{<p>No recorded events.</p>}
 </section>}
 @if(notice()){<p role="status">{{notice()}}</p>}
 `})
export class EmployeeDetailsComponent{
 readonly memberId=input.required<string>();private readonly http=inject(HttpClient);private readonly tenant=inject(TenantService);private readonly auth=inject(AuthService);private readonly permissions=inject(PermissionService);
 readonly opened=signal(false);readonly busy=signal(false);readonly loaded=signal(false);readonly error=signal('');readonly notice=signal('');
 readonly historyOpen=signal(false);readonly historyError=signal('');readonly events=signal<{id:number;action:string;createdAt:string}[]>([]);
 name='';mobile='';private updatedAt:string|null=null;private generation=0;
 constructor(){effect(()=>{this.memberId();this.tenant.activeTenantId();this.auth.user()?.id;this.permissions.hasRole(['owner']);untracked(()=>{this.generation++;this.reset();});});inject(DestroyRef).onDestroy(()=>this.generation++);}
 private reset(){this.historyOpen.set(false);this.historyError.set('');this.events.set([]);this.opened.set(false);this.busy.set(false);this.loaded.set(false);this.error.set('');this.notice.set('');this.name=this.mobile='';this.updatedAt=null;}
 private url(){return environment.apiBaseUrl+'/tenants/current/members/'+this.memberId()+'/employee-details';}
 private allowed(){return !!this.tenant.activeTenantId()&&!!this.auth.user()?.id&&this.permissions.hasRole(['owner'])&&this.permissions.hasPermission('members:manage');}
 close(){if(!this.busy())this.reset();}
 async open(){if(!this.allowed()||this.busy())return;const g=this.generation;this.opened.set(true);this.busy.set(true);this.error.set('');this.notice.set('');
 try{const d=await firstValueFrom(this.http.get<Details>(this.url(),{context:new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT,true)}));if(g!==this.generation)return;this.name=d.fullName??'';this.mobile=d.mobileNumber??'';this.updatedAt=d.updatedAt;this.loaded.set(true);}
 catch(e){if(g===this.generation)this.error.set(extractApiErrorMessage(e));}finally{if(g===this.generation)this.busy.set(false);}}
 async history(){if(!this.allowed()||this.busy())return;const g=this.generation;this.busy.set(true);this.historyOpen.set(true);this.historyError.set('');this.events.set([]);
 try{const rows=await firstValueFrom(this.http.get<{id:number;action:string;createdAt:string}[]>(this.url()+'/history',{context:new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT,true)}));if(g===this.generation&&this.allowed())this.events.set(rows);}
 catch(e){if(g===this.generation)this.historyError.set(extractApiErrorMessage(e));}finally{if(g===this.generation)this.busy.set(false);}}
 async save(){if(!this.allowed()||this.busy()||!this.loaded())return;const g=this.generation;this.busy.set(true);this.error.set('');
 try{await firstValueFrom(this.http.put<Details>(this.url(),{fullName:this.name.trim()||null,mobileNumber:this.mobile.trim()||null,expectedUpdatedAt:this.updatedAt}));if(g===this.generation){this.reset();this.notice.set('Employee details saved.');}}
 catch(e){if(g===this.generation)this.error.set(extractApiErrorMessage(e));}finally{if(g===this.generation)this.busy.set(false);}}
}
