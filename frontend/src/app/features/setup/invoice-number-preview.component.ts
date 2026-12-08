import { parseSetupDate } from './setup-date';
import { Component, inject, input, signal, ChangeDetectionStrategy } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

interface InvoicePreview { number: string; financialYearStart: number; financialYearEnd: number; invoiceDate: string; sequence: number; }

@Component({ selector: 'app-invoice-number-preview', standalone: true, imports: [FormsModule, RouterLink], changeDetection: ChangeDetectionStrategy.Eager,
 templateUrl: './invoice-number-preview.component.html' })
export class InvoiceNumberPreviewComponent {
  private readonly http = inject(HttpClient);
  readonly outletId = input.required<string>();
  readonly prefix = input<string | null | undefined>();
  date = '';
  sequence = 1;
  readonly busy = signal(false);
  readonly result = signal<InvoicePreview | null>(null);
  readonly error = signal<string | null>(null);
  clear(): void { this.result.set(null); this.error.set(null); }
  validPrefix(): boolean { return /^[A-Za-z0-9]{1,4}$/.test(this.prefix() ?? ''); }
  validDate(): boolean { return !this.date.trim() || parseSetupDate(this.date) !== null; }
  async preview(): Promise<void> {
    if (!this.outletId() || this.busy() || !this.validPrefix() || !this.validDate() || !Number.isInteger(this.sequence) || this.sequence < 1 || this.sequence > 999999) return;
    this.clear(); this.busy.set(true);
    let params = new HttpParams().set('sequence', this.sequence);
    const isoDate = parseSetupDate(this.date);
    if (isoDate) params = params.set('date', isoDate);
    try { this.result.set(await firstValueFrom(this.http.get<InvoicePreview>(`${environment.apiBaseUrl}/tenants/current/invoice-number-preview`, { params, headers: { 'X-Outlet-Id': this.outletId() } }))); }
    catch (error) { this.error.set(extractApiErrorMessage(error)); }
    finally { this.busy.set(false); }
  }
}
