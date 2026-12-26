import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AddTenantMemberRequest,
  TenantMember,
  UpdateTenantMemberRequest
} from '../models/rbac.models';

export interface OutletRoleAssignment {
  outletId: string;
  roleKey: string | null;
  roleLabel?: string | null;
}

@Injectable({ providedIn: 'root' })
export class TenantMembersService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/tenants/current/members`;

  availableOutlets(): Promise<{id: string; name: string}[]> {
    return firstValueFrom(this.http.get<{id: string; name: string}[]>(`${environment.apiBaseUrl}/tenants/current/outlet-context/available`));
  }

  getAssignments(memberId: string): Promise<{outletIds: string[]; assignments?: OutletRoleAssignment[]}> {
    return firstValueFrom(this.http.get<{outletIds: string[]; assignments?: OutletRoleAssignment[]}>(`${this.baseUrl}/${memberId}/outlets`));
  }

  replaceAssignments(memberId: string, outletIds: string[], assignments?: OutletRoleAssignment[]): Promise<{outletIds: string[]; assignments?: OutletRoleAssignment[]}> {
    return firstValueFrom(this.http.put<{outletIds: string[]; assignments?: OutletRoleAssignment[]}>(`${this.baseUrl}/${memberId}/outlets`, {outletIds, assignments}));
  }

  getAssignableRoles(): Promise<{id: string; label: string}[]> {
    return firstValueFrom(this.http.get<{id: string; label: string}[]>(this.baseUrl + '/assignable-roles'));
  }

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
