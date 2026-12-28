import { Component, inject, input, signal, ChangeDetectionStrategy } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

interface Preview { amount: number; discount: number; netAmount: number; rate: number; cgst: number; sgst: number; total: number; }

@Component({ selector: 'app-billing-preview', standalone: true, imports: [FormsModule], changeDetection: ChangeDetectionStrategy.Eager,
 templateUrl: './billing-preview.component.html' })
export class BillingPreviewComponent {
  private readonly http = inject(HttpClient);
  readonly outletId = input.required<string>();
  readonly scheme = input.required<string>();
  amount: number | null = 1000;
  discountKind = 'percent';
  discountValue = 0;
  classification = '';
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly result = signal<Preview | null>(null);
  clear(): void { this.result.set(null); this.error.set(null); }
  money(value: number): string { return value.toLocaleString('en-IN', { style: 'currency', currency: 'INR' }); }
  async calculate(): Promise<void> {
    if (this.busy() || !this.outletId()) return;
    this.clear();
    if (this.amount == null || !Number.isFinite(this.amount) || this.amount < 0) {
      this.error.set('Enter an order amount of ₹0 or more to calculate the preview.');
      return;
    }
    this.busy.set(true);
    try {
      this.result.set(await firstValueFrom(this.http.post<Preview>(`${environment.apiBaseUrl}/tenants/current/billing-preview`, {
        amount: this.amount, discountKind: this.discountKind, discountValue: this.discountValue, classification: this.classification
      }, { headers: { 'X-Outlet-Id': this.outletId() } })));
    } catch (error) { this.error.set(extractApiErrorMessage(error)); }
    finally { this.busy.set(false); }
  }
}
