import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { RestaurantSetup, SaveRestaurantSetup } from '../models/restaurant-setup.models';

@Injectable({ providedIn: 'root' })
export class RestaurantSetupService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/tenants/current/setup`;

  get(): Promise<RestaurantSetup> {
    return firstValueFrom(this.http.get<RestaurantSetup>(this.baseUrl));
  }

  save(request: SaveRestaurantSetup): Promise<RestaurantSetup> {
    return firstValueFrom(this.http.put<RestaurantSetup>(this.baseUrl, request));
  }
}
