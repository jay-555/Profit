import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SKIP_UNAUTHORIZED_REDIRECT } from '../http/error.interceptor';

export interface InvitationOptions {
  intentEnabled: boolean; deliveryEnabled: boolean;
  roles: {id:string;key:string;label:string}[];
}
export interface EmployeeInvitation {
  id:string; email:string; fullName:string|null; role:string;
  state:string; deliveryState:string; version:number; expiresAt:string;
}
export interface CreateEmployeeInvitation {
  fullName:string|null; email:string; mobileNumber:string|null;
  roleId:string; outletIds:string[]; operationId:string;
}
@Injectable({providedIn:'root'})
export class EmployeeInvitationsService {
  private readonly http=inject(HttpClient);
  private readonly base=environment.apiBaseUrl+'/tenants/current/members/invitations';
  private context(){return new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT,true);}
  options(){return firstValueFrom(this.http.get<InvitationOptions>(this.base+'/options',{context:this.context()}));}
  list(offset=0){return firstValueFrom(this.http.get<EmployeeInvitation[]>(this.base,{context:this.context(),params:{offset,limit:50}}));}
  create(body:CreateEmployeeInvitation){return firstValueFrom(this.http.post<EmployeeInvitation>(this.base,body));}
  send(id:string,version:number){return firstValueFrom(this.http.post<EmployeeInvitation>(this.base+'/'+id+'/send',{version}));}

  change(id:string,version:number,action:'cancel'|'expire'|'reconcile'|'retry'){return firstValueFrom(this.http.post<EmployeeInvitation>(this.base+'/'+id+'/'+action,{version}));}
  history(id:string){return firstValueFrom(this.http.get<{id:number;action:string;createdAt:string}[]>(this.base+'/'+id+'/history',{context:this.context()}));}
}
