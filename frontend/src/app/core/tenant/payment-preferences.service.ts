import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface PaymentPreferences {
  available?: boolean;
  testMode?: boolean;
  policy?: { gateway?: 'cashfree' | 'razorpay'; bankTransfer: boolean; online: boolean; payee: string; terminal: string };
  cash: boolean;
  upi: boolean;
  debitCard: boolean;
  creditCard: boolean;
  /** Wallets, vouchers and the like. Missing or null until the other payment and tips update is applied; tips on card and UPI come with it. */
  other?: boolean | null;
}

@Injectable({ providedIn: 'root' })
export class PaymentPreferencesService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/tenants/current/payment-preferences`;
  get(): Promise<PaymentPreferences> { return firstValueFrom(this.http.get<PaymentPreferences>(this.url)); }
  save(value: PaymentPreferences): Promise<PaymentPreferences> { return firstValueFrom(this.http.put<PaymentPreferences>(this.url, value)); }
}
