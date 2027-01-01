import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { DiningFloor } from '../models/dining-setup.models';

@Injectable({ providedIn: 'root' })
export class DiningSetupService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/tenants/current/dining`;

  availableOutlets(): Promise<{ id: string; name: string }[]> {
    return firstValueFrom(this.http.get<{ id: string; name: string }[]>(`${environment.apiBaseUrl}/tenants/current/outlet-context/available`));
  }

  private options(outletId: string) { return { headers: { 'X-Outlet-Id': outletId } }; }

  get(outletId: string): Promise<DiningFloor> {
    return firstValueFrom(this.http.get<DiningFloor>(this.baseUrl, this.options(outletId)));
  }

  addArea(outletId: string, name: string): Promise<DiningFloor> {
    return firstValueFrom(this.http.post<DiningFloor>(`${this.baseUrl}/areas`, { name }, this.options(outletId)));
  }

  renameArea(outletId: string, areaId: string, name: string): Promise<DiningFloor> {
    return firstValueFrom(this.http.patch<DiningFloor>(`${this.baseUrl}/areas/${areaId}`, { name }, this.options(outletId)));
  }

  deleteArea(outletId: string, areaId: string): Promise<DiningFloor> {
    return firstValueFrom(this.http.delete<DiningFloor>(`${this.baseUrl}/areas/${areaId}`, this.options(outletId)));
  }

  addTable(outletId: string, areaId: string, label: string, seats: number): Promise<DiningFloor> {
    return firstValueFrom(this.http.post<DiningFloor>(`${this.baseUrl}/tables`, { areaId, label, seats }, this.options(outletId)));
  }

  updateTable(outletId: string, tableId: string, areaId: string, label: string, seats: number): Promise<DiningFloor> {
    return firstValueFrom(this.http.patch<DiningFloor>(`${this.baseUrl}/tables/${tableId}`, { areaId, label, seats }, this.options(outletId)));
  }

  deleteTable(outletId: string, tableId: string): Promise<DiningFloor> {
    return firstValueFrom(this.http.delete<DiningFloor>(`${this.baseUrl}/tables/${tableId}`, this.options(outletId)));
  }

  addTables(outletId: string, areaId: string, start: number, end: number, seats: number): Promise<DiningFloor> {
    return firstValueFrom(this.http.post<DiningFloor>(`${this.baseUrl}/tables/bulk`, { areaId, start, end, seats }, this.options(outletId)));
  }
}
