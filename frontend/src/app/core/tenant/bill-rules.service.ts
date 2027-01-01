import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

/** The owner's bill rules. Percentages are basis points (1000 = 10%); amounts are paise. */
export interface BillRules {
  roundToRupee: boolean;
  cashierDiscountLimitBps: number;
  cashierDiscountCapMinor: number | null;
  /** False until the bill rules SQL update is applied; bills then keep today's behaviour. */
  configured: boolean;
  /** Whether a bill may be settled with part left due against the customer. Null until the tips and dues update is applied. */
  duesEnabled?: boolean | null;
}

@Injectable({ providedIn: 'root' })
export class BillRulesService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/tenants/current/billing-rules`;
  get(): Promise<BillRules> { return firstValueFrom(this.http.get<BillRules>(this.url)); }
  save(value: Omit<BillRules, 'configured'>): Promise<BillRules> { return firstValueFrom(this.http.put<BillRules>(this.url, value)); }
}
