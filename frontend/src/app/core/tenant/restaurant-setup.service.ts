import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { RestaurantSetup, SaveRestaurantSetup } from '../models/restaurant-setup.models';

@Injectable({ providedIn: 'root' })
export class RestaurantSetupService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/tenants/current/setup`;

  availableOutlets(): Promise<{ id: string; name: string }[]> {
    return firstValueFrom(this.http.get<{ id: string; name: string }[]>(`${environment.apiBaseUrl}/tenants/current/outlet-context/available`));
  }

  getOutlet(id: string): Promise<RestaurantSetup> {
    return firstValueFrom(this.http.get<RestaurantSetup>(this.baseUrl + '/outlet', { headers: { 'X-Outlet-Id': id } }));
  }

  saveOutlet(id: string, request: SaveRestaurantSetup): Promise<RestaurantSetup> {
    return firstValueFrom(this.http.put<RestaurantSetup>(this.baseUrl + '/outlet', request, { headers: { 'X-Outlet-Id': id } }));
  }

  get(): Promise<RestaurantSetup> {
    return firstValueFrom(this.http.get<RestaurantSetup>(this.baseUrl));
  }

  save(request: SaveRestaurantSetup): Promise<RestaurantSetup> {
    return firstValueFrom(this.http.put<RestaurantSetup>(this.baseUrl, request));
  }
}
