import { Component, ElementRef, inject, input, output, OnInit, signal, DestroyRef, ChangeDetectorRef, viewChild } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { StaffSetup, StaffSetupCardComponent } from './staff-setup-card.component';
import { environment } from '../../../environments/environment';

interface Staff { memberId:string; employeeId:string; name:string; role:string; active:boolean; temporary:boolean; email:string|null;
  /** PIN length their role needs. lockedMinutes is -1 when someone has to unlock them. */
  pinDigits:number; lockedMinutes:number; approvalsLocked:boolean;
  mobile:string|null;
  /** Their PIN can approve things at the till, so a setup code alone isn't enough to choose it. */
  needsTemporaryPin:boolean }
type IssuedCode=Pick<StaffSetup,'employeeId'|'setupCode'> & {newPinDigits?:number|null};
interface Device { id:string; label:string; addedAt:string; lastUsedAt:string|null; signedIn:boolean }

@Component({
  selector:'app-staff-pin',standalone:true,imports:[FormsModule,DatePipe,StaffSetupCardComponent],
  styles:[`
    :host,form,label {display:grid;gap:.75rem;min-width:0}
    form {grid-template-columns:1fr;align-items:end}
    label {gap:.35rem;font-weight:600}
    article {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;padding:.85rem 0;border-bottom:1px solid var(--border-strong)}
    article div {display:grid;gap:.4rem;overflow-wrap:anywhere}
    .locked {color:var(--status-danger-ink);font-weight:600}
    button {min-height:44px}
    dialog {box-sizing:border-box;width:min(100% - 28px,32rem);max-height:calc(100dvh - 32px);margin:auto;padding:0;border:1px solid var(--border-hairline);border-radius:var(--radius-lg,16px);background:var(--bg-surface);color:var(--ink-primary)}
    dialog::backdrop {background:rgb(16 28 24 / 54%)}
    .pin-dialog-body {display:grid;gap:1rem;padding:1rem 1.1rem 1.15rem;overflow:auto}
    .pin-dialog-body h2,.pin-dialog-body p {margin:0}
    .pin-dialog-body .book-note {color:var(--ink-secondary)}
    @media(max-width:600px){dialog{width:100%;max-width:100%;margin:auto 0 0;border-radius:18px 18px 0 0}}
  `],
  template:`
    <dialog #registerDialog aria-labelledby="register-user-title" (cancel)="dismiss($event)" (close)="closedByBrowser()">
      <div class="pin-dialog-body">
        @if(error()){<p role="alert" class="desk-alert is-error">{{error()}}</p>}
        <h2 id="register-user-title">@if(setup();as person){Set up {{person.name}}'s phone}@else{Register new member}</h2>
        @if(setup();as result){
          <app-staff-setup-card [setup]="result" (closed)="finish()"/>
        } @else {
          <p class="book-note">Next you get a QR code. They scan it with their phone and choose their own PIN. After that they sign in with their mobile number, or their employee ID if they have none here.</p>
          <form #form="ngForm" aria-label="Register new member" (ngSubmit)="form.valid && save()">
            <label>Full name<input class="desk-input" name="name" required maxlength="100" [(ngModel)]="name" [disabled]="busy()"/></label>
            <label>Mobile number<input class="desk-input" type="tel" name="mobile" maxlength="20" autocomplete="off" placeholder="98765 43210" [(ngModel)]="mobile" [disabled]="busy()"/></label>
            <label>Email (optional)<input class="desk-input" type="email" email name="email" maxlength="254" [(ngModel)]="email" [disabled]="busy()"/></label>
            <label>Role<select class="desk-input" name="role" required [(ngModel)]="role" (ngModelChange)="suggestCode($event)" [disabled]="busy()">
              <option value="">Choose a role</option>
              @for(r of roles();track r.id){<option [value]="r.id">{{r.label}}</option>}
            </select></label>
            <label>Outlet<select class="desk-input" name="outlet" required [(ngModel)]="outlet" [disabled]="busy()">
              <option value="">Choose an outlet</option>
              @for(o of outlets();track o.id){<option [value]="o.id">{{o.name}}</option>}
            </select></label>
            @if(canManage()){
              <label>Employee ID · 2 to 12 letters or numbers<input class="desk-input" name="employeeCode" pattern="[A-Za-z0-9]{2,12}" maxlength="12" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="Choose a role to see the next one" [(ngModel)]="employeeCode" [disabled]="busy()"/></label>
            } @else {
              <p class="book-note">A short employee ID such as W04 is assigned when you save.</p>
            }
            @if(role==='manager'){
            <p class="book-note">A manager's PIN approves things at the till, so they also need a temporary PIN from you.</p>
            <label>Temporary PIN · {{pinDigits(role)}} digits<input class="desk-input pin-text" type="text" inputmode="numeric" autocomplete="off" data-1p-ignore data-lpignore="true" required name="pin" [pattern]="'[0-9]{'+pinDigits(role)+'}'" [attr.maxlength]="pinDigits(role)" [(ngModel)]="pin" [disabled]="busy()"/></label>
            }
            <div class="book-actions">
              <button type="button" [disabled]="busy()" (click)="close()">Cancel</button>
              <button type="submit" class="book-primary" [disabled]="busy() || !form.valid">{{busy()?'Saving…':'Create PIN account'}}</button>
            </div>
          </form>
        }
      </div>
    </dialog>
    @if(directory()){
      @if(error() && !registerOpen()){<p role="alert" class="desk-alert is-error">{{error()}}</p>}
      @if(reset){
        <section class="book-card">
          <h2>Reset PIN for {{reset.name}} · {{reset.employeeId}}</h2>
          <p class="book-note">This signs them out everywhere and removes their paired devices. {{reset.needsTemporaryPin?'Their PIN can approve things at the till, so they need a temporary PIN from you.':'They scan a new QR code and choose a new PIN.'}}</p>
          <form #resetForm="ngForm" aria-label="Reset PIN" (ngSubmit)="resetForm.valid && save()">
            @if(reset.needsTemporaryPin){<label>Temporary PIN · {{reset.pinDigits}} digits<input class="desk-input pin-text" type="text" inputmode="numeric" autocomplete="off" data-1p-ignore data-lpignore="true" required name="resetPin" [pattern]="'[0-9]{'+reset.pinDigits+'}'" [attr.maxlength]="reset.pinDigits" [(ngModel)]="pin" [disabled]="busy()"/></label>}
            <div class="book-actions">
              <button type="button" [disabled]="busy()" (click)="edit(null)">Cancel</button>
              <button type="submit" class="book-primary" [disabled]="busy() || !resetForm.valid">{{busy()?'Saving…':'Confirm PIN reset'}}</button>
            </div>
          </form>
        </section>
      }
      @if(renaming;as person){
        <section class="book-card">
          <h2>Change employee ID for {{person.name}} · {{person.employeeId}}</h2>
          <p class="book-note">Their PIN, paired device and history stay. They sign in with the new ID from now on.</p>
          <form #codeForm="ngForm" aria-label="Change employee ID" (ngSubmit)="codeForm.valid && changeCode()">
            <label>New employee ID · 2 to 12 letters or numbers<input class="desk-input" name="newCode" required pattern="[A-Za-z0-9]{2,12}" maxlength="12" autocapitalize="characters" autocomplete="off" spellcheck="false" [(ngModel)]="newCode" [disabled]="busy()"/></label>
            <div class="book-actions">
              <button type="button" [disabled]="busy()" (click)="rename(null)">Cancel</button>
              <button type="submit" class="book-primary" [disabled]="busy() || !codeForm.valid">{{busy()?'Saving…':'Save employee ID'}}</button>
            </div>
          </form>
        </section>
      }
      @if(mobileOf;as person){
        <section class="book-card">
          <h2>Mobile number for {{person.name}} · {{person.employeeId}}</h2>
          <p class="book-note">They sign in with this number and their PIN. Leave it empty to use only the employee ID.</p>
          <form #mobileForm="ngForm" aria-label="Change mobile number" (ngSubmit)="mobileForm.valid && changeMobile()">
            <label>Mobile number<input class="desk-input" type="tel" name="newMobile" maxlength="20" autocomplete="off" placeholder="98765 43210" [(ngModel)]="newMobile" [disabled]="busy()"/></label>
            <div class="book-actions">
              <button type="button" [disabled]="busy()" (click)="editMobile(null)">Cancel</button>
              <button type="submit" class="book-primary" [disabled]="busy()">{{busy()?'Saving…':'Save mobile number'}}</button>
            </div>
          </form>
        </section>
      }
      @if(devicesOf();as person){
        <section class="book-card">
          <h2>Devices for {{person.name}} · {{person.employeeId}}</h2>
          @for(d of devices();track d.id){
            <article><div><strong>{{d.label || 'Device'}}</strong>
              <span>Added {{d.addedAt | date:'d MMM y'}}{{d.lastUsedAt ? ' · last used ' + (d.lastUsedAt | date:'d MMM, h:mm a') : ''}}{{d.signedIn ? ' · signed in' : ''}}</span></div>
              <button type="button" [disabled]="busy()" (click)="removeDevice(d)">Remove</button>
            </article>
          } @empty {<p class="book-note">No paired devices.</p>}
          @if(signedOut()){<p class="book-note" role="status">Signed out on every device and till. They can sign in again with their PIN; remove a device to stop that too.</p>}
          <div class="book-actions">
            <button type="button" [disabled]="busy()" (click)="showDevices(null)">Close</button>
            <button type="button" [disabled]="busy() || person.temporary" (click)="signOutEverywhere()">Sign out everywhere</button>
            <button type="button" class="book-primary" [disabled]="busy() || person.temporary || !person.active" (click)="addDevice()">Add a device</button>
          </div>
        </section>
      }
      <section class="book-card"><h2>PIN accounts</h2>
        @if(!canManage()){<p class="book-note">You can reset PINs for waiters, cashiers and kitchen staff who work only at your outlets.</p>}
        @for(s of rows();track s.memberId){
          <article><div><strong>{{s.name}} · {{s.employeeId}}</strong>
            <span>{{s.role}} · {{!s.active?'Inactive':s.temporary?'Awaiting first sign-in':'Paired'}} {{s.mobile || 'No mobile number'}} {{s.email}}</span>
            @if(lockText(s);as lock){<span class="locked">{{lock}}</span>}</div>
            <span class="book-actions">
              @if(lockText(s)){<button type="button" [disabled]="busy() || !!setup()" (click)="unlock(s)">Unlock</button>}
              @if(canManage()){<button type="button" [disabled]="busy() || !!setup()" (click)="rename(s)">Change ID</button>}
              <button type="button" [disabled]="busy() || !!setup()" (click)="editMobile(s)">{{s.mobile?'Change mobile':'Add mobile'}}</button>
              <button type="button" [disabled]="busy() || !!setup()" (click)="showDevices(s)">Devices</button>
              <button class="book-primary" [disabled]="!s.active || busy() || !!setup()" (click)="startReset(s)">{{s.temporary?'New setup code':'Reset PIN'}}</button>
            </span>
          </article>
        } @empty {<p class="book-note">Only accounts created with a PIN appear here.</p>}
      </section>
    }
  `
})
export class StaffPinComponent implements OnInit {
  /** Full member managers also choose and change employee IDs. The server decides whose PIN anyone may reset. */
  readonly canManage=input(true);
  readonly directory=input(false);
  readonly changed=output<void>();
  /** Roles this person may assign, decided by the API from their grants. */
  readonly roles=signal<{id:string;label:string}[]>([]);
  private readonly api=environment.apiBaseUrl+'/staff-pin';
  private readonly http=inject(HttpClient);
  private readonly members=inject(TenantMembersService);
  private readonly confirm=inject(ConfirmService);
  private readonly destroy=inject(DestroyRef);
  private readonly changes=inject(ChangeDetectorRef);
  private readonly registerDialog=viewChild<ElementRef<HTMLDialogElement>>('registerDialog');
  private readonly setupCard=viewChild(StaffSetupCardComponent);
  readonly outlets=signal<{id:string;name:string}[]>([]);
  readonly rows=signal<Staff[]>([]);
  readonly busy=signal(false);
  readonly setup=signal<StaffSetup|null>(null);
  readonly error=signal('');
  readonly registerOpen=signal(false);
  name='';email='';mobile='';newMobile='';mobileOf:Staff|null=null;role='';outlet='';pin='';
  reset:Staff|null=null;
  readonly devicesOf=signal<Staff|null>(null);
  readonly devices=signal<Device[]>([]);
  readonly signedOut=signal(false);
  renaming:Staff|null=null;
  employeeCode='';newCode='';
  private suggested='';
  async ngOnInit(){
    await Promise.all([this.loadOutlets(),this.loadRoles(),this.loadDirectory()]);
  }
  async loadRoles(){
    try { this.roles.set(await firstValueFrom(this.http.get<{id:string;label:string}[]>(this.api+'/roles'))); }
    catch(e){ this.roles.set([]); this.error.set(extractApiErrorMessage(e)); }
  }
  async loadOutlets(){
    try { this.outlets.set(await this.members.availableOutlets()); }
    catch(e){ this.error.set(extractApiErrorMessage(e)); }
  }
  async loadDirectory(){
    try { this.rows.set(await firstValueFrom(this.http.get<Staff[]>(this.api))); }
    catch(e){ this.error.set(extractApiErrorMessage(e)); }
  }
  openRegister(){
    if(this.busy())return;
    this.edit(null);this.setup.set(null);this.error.set('');this.name=this.email=this.mobile=this.role=this.outlet=this.pin=this.employeeCode=this.suggested='';
    if(!this.outlets().length)void this.loadOutlets();
    if(!this.roles().length)void this.loadRoles();
    this.openDialog();
  }
  private openDialog(){
    this.registerOpen.set(true);
    const dialog=this.registerDialog()?.nativeElement;
    if(dialog && !dialog.open)dialog.showModal();
  }
  private showSetup(setup:StaffSetup){this.setup.set(setup);this.openDialog();}
  /** Escape. A setup code asks first, because it can't be shown again. */
  dismiss(event:Event){
    if(!this.busy() && !this.setup())return;
    event.preventDefault();
    void this.setupCard()?.close();
  }
  /** Browsers close a dialog on a second Escape whatever the page says. */
  closedByBrowser(){
    if(!this.setup()){this.registerOpen.set(false);return;}
    // The question would end up behind the reopened window.
    this.confirm.settle(false);
    this.openDialog();
  }
  close(){if(this.busy())return;this.registerDialog()?.nativeElement.close();this.registerOpen.set(false);}
  finish(){
    this.setup.set(null);this.registerDialog()?.nativeElement.close();this.registerOpen.set(false);
    // They may have signed in while the code was on screen.
    void this.loadDirectory();
  }
  edit(row:Staff|null){this.reset=row;this.renaming=null;this.mobileOf=null;this.devicesOf.set(null);this.signedOut.set(false);this.pin='';this.error.set('');}
  /**
   * Someone who hasn't signed in yet has nothing to lose, so a new code needs no question first. They may have signed in
   * since this list was loaded, and a new code would then sign them out, so it is loaded again to be sure.
   */
  async startReset(row:Staff){
    if(!row.temporary || row.needsTemporaryPin){this.edit(row);return;}
    if(this.busy())return;
    this.edit(null);
    this.busy.set(true);
    await this.loadDirectory();
    this.busy.set(false);
    const now=this.rows().find(s=>s.memberId===row.memberId);
    if(this.error() || !now)return;
    this.edit(now);
    if(now.temporary)await this.save();
  }
  rename(row:Staff|null){this.edit(null);this.renaming=row;this.newCode='';}
  editMobile(row:Staff|null){this.edit(null);this.mobileOf=row;this.newMobile=row?.mobile??'';}
  async changeMobile(){
    const person=this.mobileOf;
    if(this.busy() || !person)return;
    this.busy.set(true);this.error.set('');
    try {
      await firstValueFrom(this.http.put(this.api+'/'+person.memberId+'/mobile',{mobile:this.newMobile.trim()||null}));
      if(this.destroy.destroyed)return;
      this.mobileOf=null;
      await this.loadDirectory();
    } catch(e){this.error.set(extractApiErrorMessage(e));}
    finally{this.busy.set(false);}
  }
  /** Fills in the next free ID for the role, unless someone has typed their own. */
  async suggestCode(role:string){
    if(!this.canManage() || !role || (this.employeeCode && this.employeeCode!==this.suggested))return;
    try {
      const next=await firstValueFrom(this.http.get<{employeeCode:string}>(this.api+'/next-code',{params:{role}}));
      if(this.destroy.destroyed || this.role!==role || this.employeeCode!==this.suggested)return;
      this.employeeCode=this.suggested=next.employeeCode;
      this.changes.markForCheck();
    } catch { /* The server still assigns the next free ID. */ }
  }
  async showDevices(row:Staff|null){
    this.edit(null);this.devices.set([]);this.devicesOf.set(row);
    if(row)await this.loadDevices(row);
  }
  private async loadDevices(person:Staff){
    try {
      const rows=await firstValueFrom(this.http.get<Device[]>(this.api+'/'+person.memberId+'/devices'));
      if(!this.destroy.destroyed && this.devicesOf()===person)this.devices.set(rows);
    } catch(e){this.error.set(extractApiErrorMessage(e));}
  }
  async addDevice(){
    const person=this.devicesOf();
    if(this.busy() || !person)return;
    this.busy.set(true);this.error.set('');
    try {
      const code=await firstValueFrom(this.http.post<IssuedCode>(this.api+'/'+person.memberId+'/device-code',{}));
      if(this.devicesOf()===person)this.showSetup({...code,name:person.name,mobile:person.mobile??'',newDevice:true,newPinDigits:null});
    } catch(e){this.error.set(extractApiErrorMessage(e));}
    finally{this.busy.set(false);}
  }
  async signOutEverywhere(){
    const person=this.devicesOf();
    if(this.busy() || !person)return;
    this.busy.set(true);this.error.set('');this.signedOut.set(false);
    try {
      await firstValueFrom(this.http.post(this.api+'/'+person.memberId+'/sign-out',{}));
      if(this.devicesOf()!==person)return;
      this.signedOut.set(true);
      await this.loadDevices(person);
    } catch(e){this.error.set(extractApiErrorMessage(e));}
    finally{this.busy.set(false);}
  }
  async removeDevice(device:Device){
    const person=this.devicesOf();
    if(this.busy() || !person)return;
    this.busy.set(true);this.error.set('');
    try {
      await firstValueFrom(this.http.delete(this.api+'/'+person.memberId+'/devices/'+device.id));
      await this.loadDevices(person);
    } catch(e){this.error.set(extractApiErrorMessage(e));}
    finally{this.busy.set(false);}
  }
  /** Waiters and kitchen staff have short PINs. The server has the same rule and the last word. */
  pinDigits(role:string){return role==='waiter' || role==='kitchen_staff'?4:6;}
  lockText(person:Staff){
    const minutes=person.lockedMinutes;
    if(minutes<0)return 'PIN locked after too many wrong tries, until you unlock it';
    if(minutes>0)return `PIN locked after wrong tries, for ${minutes} more minute${minutes===1?'':'s'}`;
    return person.approvalsLocked?'Approvals locked after wrong tries':'';
  }
  async unlock(person:Staff){
    if(this.busy())return;
    this.busy.set(true);this.error.set('');
    try {
      await firstValueFrom(this.http.post(this.api+'/'+person.memberId+'/unlock',{}));
      await this.loadDirectory();
    } catch(e){this.error.set(extractApiErrorMessage(e));}
    finally{this.busy.set(false);}
  }
  async changeCode(){
    const person=this.renaming;
    if(this.busy() || !person)return;
    this.busy.set(true);this.error.set('');
    try {
      await firstValueFrom(this.http.put(this.api+'/'+person.memberId+'/code',{employeeCode:this.newCode.trim()}));
      if(this.destroy.destroyed)return;
      this.renaming=null;
      await this.loadDirectory();
    } catch(e){this.error.set(extractApiErrorMessage(e));}
    finally{this.busy.set(false);}
  }
  async save(){
    if(this.busy())return;
    this.busy.set(true);this.error.set('');
    const data=this.reset?{memberId:this.reset.memberId,pin:this.reset.needsTemporaryPin?this.pin:null}:
      {name:this.name.trim(),mobile:this.mobile.trim()||null,email:this.email.trim()||null,role:this.role,outletId:this.outlet,pin:this.role==='manager'?this.pin:null,
        // An untouched suggestion is left to the server, which assigns whatever is free at that moment.
        ...(this.employeeCode.trim() && this.employeeCode!==this.suggested?{employeeCode:this.employeeCode.trim()}:{})};
    const person={name:this.reset?.name??this.name.trim(),mobile:(this.reset?this.reset.mobile:this.mobile.trim())??'',newDevice:false};
    try {
      const result=await firstValueFrom(this.http.post<IssuedCode>(this.api,data));
      if(this.destroy.destroyed)return;
      this.showSetup({...result,...person,newPinDigits:result.newPinDigits??null});
      this.reset=null;this.name=this.email=this.mobile=this.role=this.outlet='';
      this.changed.emit();
      await Promise.all([this.loadOutlets(),this.loadDirectory()]);
    } catch(e){this.error.set(extractApiErrorMessage(e));}
    finally{this.pin='';this.busy.set(false);}
  }
}
