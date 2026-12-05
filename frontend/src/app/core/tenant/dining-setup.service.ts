import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { DiningFloor } from '../models/dining-setup.models';

@Injectable({ providedIn: 'root' })
export class DiningSetupService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/tenants/current/dining`;

  get(): Promise<DiningFloor> {
    return firstValueFrom(this.http.get<DiningFloor>(this.baseUrl));
  }

  addArea(name: string): Promise<DiningFloor> {
    return firstValueFrom(this.http.post<DiningFloor>(`${this.baseUrl}/areas`, { name }));
  }

  renameArea(areaId: string, name: string): Promise<DiningFloor> {
    return firstValueFrom(this.http.patch<DiningFloor>(`${this.baseUrl}/areas/${areaId}`, { name }));
  }

  deleteArea(areaId: string): Promise<DiningFloor> {
    return firstValueFrom(this.http.delete<DiningFloor>(`${this.baseUrl}/areas/${areaId}`));
  }

  addTable(areaId: string, label: string, seats: number): Promise<DiningFloor> {
    return firstValueFrom(this.http.post<DiningFloor>(`${this.baseUrl}/tables`, { areaId, label, seats }));
  }

  updateTable(tableId: string, areaId: string, label: string, seats: number): Promise<DiningFloor> {
    return firstValueFrom(this.http.patch<DiningFloor>(`${this.baseUrl}/tables/${tableId}`, { areaId, label, seats }));
  }

  deleteTable(tableId: string): Promise<DiningFloor> {
    return firstValueFrom(this.http.delete<DiningFloor>(`${this.baseUrl}/tables/${tableId}`));
  }

  addTables(areaId: string, start: number, end: number, seats: number): Promise<DiningFloor> {
    return firstValueFrom(this.http.post<DiningFloor>(`${this.baseUrl}/tables/bulk`, { areaId, start, end, seats }));
  }
}
