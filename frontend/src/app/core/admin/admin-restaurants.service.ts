import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SKIP_UNAUTHORIZED_REDIRECT } from '../http/error.interceptor';
import { AdminAccess, RegisteredAdmin, RegisterRestaurantRequest, RestaurantSummary } from '../models/admin.models';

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

  getAdminAccess(membershipId: string): Promise<AdminAccess> {
    return firstValueFrom(this.http.get<AdminAccess>(`${this.baseUrl}/admins/${membershipId}/access`));
  }

  /** Sends only what changes: true switches a permission on, false switches it off. */
  updateAdminAccess(membershipId: string, changes: Record<string, boolean>, reason: string | null): Promise<AdminAccess> {
    // A refusal (such as the second sign-in step) shows on the page, so the unsaved switches stay.
    return firstValueFrom(this.http.put<AdminAccess>(`${this.baseUrl}/admins/${membershipId}/access`, { changes, reason },
      { context: new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT, true) }));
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
