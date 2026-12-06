import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface PaymentPreferences {
  cash: boolean;
  upi: boolean;
  debitCard: boolean;
  creditCard: boolean;
}

@Injectable({ providedIn: 'root' })
export class PaymentPreferencesService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/tenants/current/payment-preferences`;
  get(): Promise<PaymentPreferences> { return firstValueFrom(this.http.get<PaymentPreferences>(this.url)); }
  save(value: PaymentPreferences): Promise<PaymentPreferences> { return firstValueFrom(this.http.put<PaymentPreferences>(this.url, value)); }
}
