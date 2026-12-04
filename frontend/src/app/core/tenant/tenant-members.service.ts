import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AddTenantMemberRequest,
  TenantMember,
  UpdateTenantMemberRequest
} from '../models/rbac.models';

@Injectable({ providedIn: 'root' })
export class TenantMembersService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/tenants/current/members`;

  getMembers(): Promise<TenantMember[]> {
    return firstValueFrom(this.http.get<TenantMember[]>(this.baseUrl));
  }

  addMember(request: AddTenantMemberRequest): Promise<TenantMember> {
    return firstValueFrom(this.http.post<TenantMember>(this.baseUrl, request));
  }

  updateMember(memberId: string, request: UpdateTenantMemberRequest): Promise<TenantMember> {
    return firstValueFrom(this.http.patch<TenantMember>(`${this.baseUrl}/${memberId}`, request));
  }

  removeMember(memberId: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.baseUrl}/${memberId}`));
  }
}
