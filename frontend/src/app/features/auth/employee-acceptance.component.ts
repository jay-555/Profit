import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { extractApiErrorMessage, SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';
import { environment } from '../../../environments/environment';
import { deskLandingPath } from '../../core/auth/desk-access';
interface Review {id:string;restaurant:string;role:string;state:string;version:number;expiresAt:string;passwordSetupRequired:boolean;}
@Component({
 selector:'app-employee-acceptance',standalone:true,imports:[FormsModule,RouterLink],
 template:`
 <div class="auth-shell"><div class="card">
 <h1>Join your team</h1>
 @if(error()){<p role="alert" class="alert-error">{{error()}}</p>}
 @if(busy()){<p role="status">Please wait…</p>}
 @if(ready() && !auth.isAuthenticated() && valid){
   <p>Sign in with the email address that received the invitation.</p>
   <form (ngSubmit)="login()" #signIn="ngForm">
   <div class="form-field"><label for="employee-email">Email</label><input id="employee-email" name="email" type="email" email required [(ngModel)]="email" autocomplete="email"/></div>
   <div class="form-field"><label for="employee-password">Password</label><input id="employee-password" name="password" type="password" required [(ngModel)]="password" autocomplete="current-password"/></div>
   <button class="btn btn-primary" [disabled]="busy()||!signIn.valid">Sign in to review invitation</button>
   </form>
   <p>Never set a password or forgot it? <a routerLink="/forgot-password">Recover your account</a>, then reopen this invitation link.</p>
 } @else if(ready() && auth.isAuthenticated() && valid){
   <p>Signed in as {{auth.user()?.email}}</p>
   <button type="button" [disabled]="busy()" (click)="switchAccount()">Use another account</button>
   @if(review();as i){
     <h2>{{i.restaurant}}</h2><p>Role: {{i.role}}</p>
     @if(i.state==='accepted'){<p>Invitation already accepted.</p><button type="button" [disabled]="busy()" (click)="accept()">Continue to restaurant</button>}
     @else if(i.passwordSetupRequired){
       <p>Choose a personal password with at least 8 characters. Use it with your email next time.</p>
       <form #setup="ngForm" (ngSubmit)="setPassword()">
       <div class="form-field"><label for="new-password">Choose password</label><input id="new-password" name="newPassword" type="password" required minlength="8" [(ngModel)]="newPassword" autocomplete="new-password"/></div>
       <div class="form-field"><label for="confirm-password">Confirm password</label><input id="confirm-password" name="confirmPassword" type="password" required [(ngModel)]="confirm" autocomplete="new-password"/></div>
       @if (confirm && newPassword !== confirm) { <p role="alert" class="alert-error">The passwords don’t match. Re-enter the second password.</p> }
       <button class="btn btn-primary" [disabled]="busy()||!setup.valid||newPassword!==confirm">Set password</button>
       </form>
     } @else {<button class="btn btn-primary" type="button" [disabled]="busy()" (click)="accept()">Accept invitation</button>}
   } @else {<button type="button" [disabled]="busy()" (click)="load()">Review invitation</button>}
 }
 </div></div>`
})
export class EmployeeAcceptanceComponent {
 readonly auth=inject(AuthService);private readonly tenant=inject(TenantService);
 private readonly http=inject(HttpClient);private readonly router=inject(Router);private readonly route=inject(ActivatedRoute);
 readonly id=this.route.snapshot.queryParamMap.get('invitationId')??'';
 readonly valid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(this.id);
 private readonly url=environment.apiBaseUrl+'/staff/invitations/'+this.id;
 readonly ready=signal(false);readonly busy=signal(false);readonly error=signal('');private readonly reviewed=signal<{userId:string;value:Review}|null>(null);
 readonly review=computed(()=>{const entry=this.reviewed();return entry&&entry.userId===this.auth.user()?.id?entry.value:null;});
 email='';password='';newPassword='';confirm='';private destroyed=false;
 constructor(){inject(DestroyRef).onDestroy(()=>{this.destroyed=true;this.password=this.newPassword=this.confirm='';});void this.initialize();}
 private async initialize(){try{await this.auth.initialize();if(this.destroyed)return;this.ready.set(true);
   if(!this.valid){this.error.set('Invalid invitation link. Ask your restaurant for a new invitation.');return;}
   // Supabase consumes callback credentials during initialization; keep only the invitation UUID.
   window.history.replaceState(null,'',window.location.pathname+'?invitationId='+encodeURIComponent(this.id));
   if(this.auth.isAuthenticated())await this.load();
 }catch(e){if(!this.destroyed)this.error.set(extractApiErrorMessage(e));}}
 private same(user:string|undefined){return !this.destroyed&&!!user&&this.auth.user()?.id===user;}
 async load(){if(!this.valid||this.busy()||!this.auth.isAuthenticated())return;const user=this.auth.user()?.id;
   this.busy.set(true);this.reviewed.set(null);this.error.set('');
   try{const value=await firstValueFrom(this.http.get<Review>(this.url,{context:new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT,true)}));
     if(user&&this.same(user))this.reviewed.set({userId:user,value});
   }catch(e){if(this.same(user))this.error.set(extractApiErrorMessage(e));}
   finally{if(!this.destroyed)this.busy.set(false);}
 }
 async login(){if(this.busy()||!this.valid)return;this.busy.set(true);this.error.set('');
   try{const result=await this.auth.login({email:this.email.trim(),password:this.password});if(!result.success)throw Error(result.error||'Sign in failed.');}
   catch(e){if(!this.destroyed)this.error.set(extractApiErrorMessage(e));}
   finally{this.password='';if(!this.destroyed)this.busy.set(false);}
   if(!this.destroyed&&this.auth.isAuthenticated())await this.load();
 }
 async switchAccount(){if(this.busy())return;this.reviewed.set(null);this.error.set('');this.newPassword=this.confirm='';await this.auth.logout('/staff/accept-invitation?invitationId='+encodeURIComponent(this.id));}
 async setPassword(){const i=this.review(),user=this.auth.user()?.id;if(this.busy()||!i?.passwordSetupRequired||!user||this.newPassword.length<8||this.newPassword!==this.confirm)return;
   this.busy.set(true);this.error.set('');
   try{const result=await this.auth.updatePassword(this.newPassword);if(!result.success)throw Error(result.error||'Password setup failed.');}
   catch(e){if(this.same(user))this.error.set(extractApiErrorMessage(e));return;}
   finally{this.newPassword=this.confirm='';if(!this.destroyed)this.busy.set(false);}
   if(this.same(user))await this.load();
 }
 async accept(){const i=this.review(),user=this.auth.user()?.id;if(this.busy()||!i||!user||(i.passwordSetupRequired&&i.state!=='accepted'))return;
   this.busy.set(true);this.error.set('');
   try{const result=await firstValueFrom(this.http.post<{tenantId:string;memberId:string}>(this.url+'/accept',{version:i.version},{context:new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT,true)}));
     if(!this.same(user))return;const tenants=await this.tenant.loadUserTenants();
     if(!this.same(user))return;const selected=tenants.find(t=>t.tenantId===result.tenantId);
     if(!selected)throw Error('Membership is not available. Refresh or contact your administrator.');
     this.tenant.setActiveTenant(selected);
     await this.router.navigateByUrl(deskLandingPath(selected.role, selected.permissions), {replaceUrl:true});
   }catch(e){if(this.same(user))this.error.set(extractApiErrorMessage(e));}
   finally{if(!this.destroyed)this.busy.set(false);}
 }
}
