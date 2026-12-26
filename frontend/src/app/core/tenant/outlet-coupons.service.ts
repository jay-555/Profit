import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface OutletCoupon {
  id: string; code: string; kind: 'fixed' | 'percentage'; value: number; minSubtotalMinor: number; active: boolean; createdAt: string;
}
export interface OutletCouponList { available: boolean; coupons: OutletCoupon[]; }
export interface CreateOutletCoupon { code: string; kind: 'fixed' | 'percentage'; value: number; minSubtotalMinor: number; }

@Injectable({ providedIn: 'root' })
export class OutletCouponsService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiBaseUrl + '/tenants/current/billing/coupons';
  private options(outletId: string) {
    return { headers: { 'X-Outlet-Id': outletId } };
  }
  list(outletId: string) { return firstValueFrom(this.http.get<OutletCouponList>(this.url, this.options(outletId))); }
  create(outletId: string, coupon: CreateOutletCoupon) {
    return firstValueFrom(this.http.post<OutletCoupon>(this.url, coupon, this.options(outletId)));
  }
  disable(outletId: string, id: string) {
    return firstValueFrom(this.http.post<OutletCoupon>(this.url + '/' + encodeURIComponent(id) + '/disable', {}, this.options(outletId)));
  }
}
