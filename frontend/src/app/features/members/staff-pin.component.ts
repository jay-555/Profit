import { Component, inject, input, output, OnInit, signal, DestroyRef } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { environment } from '../../../environments/environment';

interface Staff { memberId:string; employeeId:string; name:string; role:string; active:boolean; temporary:boolean; email:string|null }
interface Setup { employeeId:string; setupCode:string }

@Component({
  selector:'app-staff-pin',standalone:true,imports:[FormsModule],
  styles:[`
    :host,form,label {display:grid;gap:.75rem;min-width:0}
    form {grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));align-items:end}
    label {gap:.35rem;font-weight:600}
    article {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;padding:.85rem 0;border-bottom:1px solid var(--border-strong)}
    article div,.setup {display:grid;gap:.4rem;overflow-wrap:anywhere}
    .setup {background:var(--accent-tint);padding:1rem;border-radius:var(--radius-md)}
    code {font-size:1.1rem;user-select:all}
    button {min-height:44px}
  `],
  template:`
    @if(error()){<p role="alert" class="desk-alert is-error">{{error()}}</p>}
    @if(setup();as result){
      <section class="setup" role="status">
        <strong>Share these details privately with {{savedName}}</strong>
        <span>Employee ID <code>{{result.employeeId}}</code></span>
        <span>Setup code <code>{{result.setupCode}}</code></span>
        <span>Valid for 24 hours. Share the temporary PIN separately. Choose Staff PIN → First sign-in on the employee’s browser.</span>
        <div class="book-actions"><button (click)="setup.set(null)">Done and hide code</button></div>
      </section>
    } @else {
      <section class="book-card">
        <h2>{{reset ? 'Reset PIN for '+reset.name+' · '+reset.employeeId : 'Add staff with a PIN'}}</h2>
        <p class="book-note">{{reset ? 'This signs them out and removes their paired browser.' : 'Employee ID is generated automatically. Additional outlets can be assigned in Staff.'}}</p>
        <form #form="ngForm" (ngSubmit)="form.valid && save()">
          @if(!reset){
            <label>Full name<input class="desk-input" name="name" required maxlength="100" [(ngModel)]="name"/></label>
            <label>Email (optional)<input class="desk-input" type="email" email name="email" maxlength="254" [(ngModel)]="email"/></label>
            <label>Role<select class="desk-input" name="role" required [(ngModel)]="role">
              <option value="">Choose a role</option>
              @for(r of roles();track r.id){@if(allowed.includes(r.id)){<option [value]="r.id">{{r.label}}</option>}}
            </select></label>
            <label>Outlet<select class="desk-input" name="outlet" required [(ngModel)]="outlet">
              <option value="">Choose an outlet</option>
              @for(o of outlets();track o.id){<option [value]="o.id">{{o.name}}</option>}
            </select></label>
          }
          <label>Temporary PIN · 6 digits<input class="desk-input" type="password" inputmode="numeric" autocomplete="new-password" required name="pin" pattern="[0-9]{6}" maxlength="6" [(ngModel)]="pin"/></label>
          <button type="submit" class="book-primary" [disabled]="busy() || !form.valid">{{busy()?'Saving…':reset?'Confirm PIN reset':'Create PIN account'}}</button>
          @if(reset){<button type="button" [disabled]="busy()" (click)="edit(null)">Cancel</button>}
        </form>
      </section>
    }
    <section class="book-card"><h2>PIN accounts</h2>
      @for(s of rows();track s.memberId){
        <article><div><strong>{{s.name}} · {{s.employeeId}}</strong>
          <span>{{s.role}} · {{!s.active?'Inactive':s.temporary?'Awaiting first sign-in':'Paired'}} {{s.email}}</span></div>
          <button class="book-primary" [disabled]="!s.active || busy() || !!setup()" (click)="edit(s)">Reset PIN</button>
        </article>
      } @empty {<p class="book-note">Only accounts created with a PIN appear here.</p>}
    </section>
  `
})
export class StaffPinComponent implements OnInit {
  readonly roles=input.required<{id:string;label:string}[]>();
  readonly changed=output<void>();
  readonly allowed=['waiter','manager','cashier','kitchen_staff','accountant'];
  private readonly api=environment.apiBaseUrl+'/staff-pin';
  private readonly http=inject(HttpClient);
  private readonly members=inject(TenantMembersService);
  private readonly destroy=inject(DestroyRef);
  readonly outlets=signal<{id:string;name:string}[]>([]);
  readonly rows=signal<Staff[]>([]);
  readonly busy=signal(false);
  readonly setup=signal<Setup|null>(null);
  readonly error=signal('');
  name='';email='';role='';outlet='';pin='';savedName='';
  reset:Staff|null=null;
  async ngOnInit(){
    try {
      const [outlets,rows]=await Promise.all([this.members.availableOutlets(),firstValueFrom(this.http.get<Staff[]>(this.api))]);
      this.outlets.set(outlets);this.rows.set(rows);
    } catch(e){this.error.set(extractApiErrorMessage(e));}
  }
  edit(row:Staff|null){this.reset=row;this.pin='';this.error.set('');}
  async save(){
    if(this.busy())return;
    this.busy.set(true);this.error.set('');
    const data=this.reset?{memberId:this.reset.memberId,pin:this.pin}:
      {name:this.name.trim(),email:this.email.trim()||null,role:this.role,outletId:this.outlet,pin:this.pin};
    this.savedName=this.reset?.name??this.name;
    try {
      const result=await firstValueFrom(this.http.post<Setup>(this.api,data));
      if(this.destroy.destroyed)return;
      this.setup.set(result);
      this.reset=null;this.name=this.email=this.role=this.outlet='';
      this.changed.emit();
      await this.ngOnInit();
    } catch(e){this.error.set(extractApiErrorMessage(e));}
    finally{this.pin='';this.busy.set(false);}
  }
}
