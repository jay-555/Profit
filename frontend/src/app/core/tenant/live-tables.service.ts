import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
export type LiveTableStatus = 'available' | 'occupied' | 'cleaning';
export interface LiveTable {
 tableId: string; areaId: string; areaName: string; label: string; seats: number;
 status: LiveTableStatus; version: number; sessionId: string | null; guestCount: number | null;
}
@Injectable({providedIn:'root'})
export class LiveTablesService {
 private readonly http = inject(HttpClient);
 get(tenantId: string, outletId: string) {
   return this.http.get<LiveTable[]>(environment.apiBaseUrl + '/tenants/current/live-tables',
     {headers:{'X-Tenant-Id':tenantId,'X-Outlet-Id':outletId}});
 }
}
