import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

/** The owner's loyalty rules for the whole restaurant. Amounts are paise. */
export interface LoyaltyRules {
  enabled: boolean;
  /** Bill amount after discount and before GST that gives one point. */
  spendPerPointMinor: number;
  /** What one point takes off a bill. */
  pointValueMinor: number;
  /** The fewest points that can be used at once. */
  minRedeemPoints: number;
  /** The largest share of a bill points may pay, in basis points (5000 = half). */
  maxRedeemBps: number;
  /** False until the customer_loyalty database update is applied; points then stay hidden. */
  configured: boolean;
}

@Injectable({ providedIn: 'root' })
export class LoyaltyRulesService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/tenants/current/loyalty-rules`;
  get(): Promise<LoyaltyRules> { return firstValueFrom(this.http.get<LoyaltyRules>(this.url)); }
  save(value: Omit<LoyaltyRules, 'configured'>): Promise<LoyaltyRules> { return firstValueFrom(this.http.put<LoyaltyRules>(this.url, value)); }
}
