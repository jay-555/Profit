import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface OutletTaxPolicyItem {
  taxCategory: string;
  treatment: 'intra_state' | 'inter_state' | 'exempt' | 'zero_rated';
  priceMode: 'inclusive' | 'exclusive';
  cgstBps: number;
  sgstBps: number;
  igstBps: number;
  isApproved: boolean;
  updatedAt?: string | null;
}

export interface OutletTaxPolicyOverview {
  outletId: string;
  outletName: string;
  gstScheme: string;
  taxMode: string;
  invoicePrefix?: string | null;
  gstin?: string | null;
  policies: OutletTaxPolicyItem[];
  menuTaxCategories: string[];
}

@Injectable({ providedIn: 'root' })
export class OutletTaxPolicyService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/tenants/current/setup/tax-policies`;

  get(outletId: string): Promise<OutletTaxPolicyOverview> {
    return firstValueFrom(
      this.http.get<OutletTaxPolicyOverview>(this.url, { headers: { 'X-Outlet-Id': outletId } })
    );
  }

  save(outletId: string, policies: OutletTaxPolicyItem[]): Promise<OutletTaxPolicyOverview> {
    return firstValueFrom(
      this.http.put<OutletTaxPolicyOverview>(this.url, { policies }, { headers: { 'X-Outlet-Id': outletId } })
    );
  }

  applyDefaults(outletId: string): Promise<OutletTaxPolicyOverview> {
    return firstValueFrom(
      this.http.post<OutletTaxPolicyOverview>(`${this.url}/apply-defaults`, {}, { headers: { 'X-Outlet-Id': outletId } })
    );
  }
}
