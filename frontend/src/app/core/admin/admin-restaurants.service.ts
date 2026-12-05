import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { RegisteredAdmin, RegisterRestaurantRequest, RestaurantSummary } from '../models/admin.models';

@Injectable({ providedIn: 'root' })
export class AdminRestaurantsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/admin/restaurants`;

  private readonly _isPlatformAdmin = signal<boolean>(false);
  private readonly _notice = signal<string | null>(null);
  readonly isPlatformAdmin = this._isPlatformAdmin.asReadonly();

  setNotice(message: string): void {
    this._notice.set(message);
  }

  consumeNotice(): string | null {
    const message = this._notice();
    this._notice.set(null);
    return message;
  }

  async checkAccess(): Promise<boolean> {
    try {
      const res = await firstValueFrom(
        this.http.get<{ isPlatformAdmin: boolean }>(`${this.baseUrl}/access`)
      );
      this._isPlatformAdmin.set(res.isPlatformAdmin);
      return res.isPlatformAdmin;
    } catch {
      this._isPlatformAdmin.set(false);
      return false;
    }
  }

  getRestaurants(): Promise<RestaurantSummary[]> {
    return firstValueFrom(this.http.get<RestaurantSummary[]>(this.baseUrl));
  }

  getAdmins(): Promise<RegisteredAdmin[]> {
    return firstValueFrom(this.http.get<RegisteredAdmin[]>(`${this.baseUrl}/admins`));
  }

  registerRestaurant(request: RegisterRestaurantRequest): Promise<RestaurantSummary> {
    return firstValueFrom(this.http.post<RestaurantSummary>(this.baseUrl, request));
  }

  setRestaurantStatus(tenantId: string, isActive: boolean): Promise<RestaurantSummary> {
    return firstValueFrom(
      this.http.patch<RestaurantSummary>(`${this.baseUrl}/${tenantId}/status`, { isActive })
    );
  }
}
