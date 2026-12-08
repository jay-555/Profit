import { Component, OnInit, computed, inject, input, signal, ChangeDetectionStrategy } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { RestaurantSetup } from '../../core/models/restaurant-setup.models';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

export interface ReceiptPreferences {
  paperWidth: number;
  footer: string;
  showPayment: boolean;
  showGstin?: boolean;
  showFssai?: boolean;
  showAddress?: boolean;
  showPhone?: boolean;
  showLegalName?: boolean;
}

@Component({ selector: 'app-receipt-preferences', standalone: true, imports: [FormsModule], templateUrl: './receipt-preferences.component.html', changeDetection: ChangeDetectionStrategy.Eager,
 styleUrls: ['./receipt-preferences.component.css'] })
export class ReceiptPreferencesComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/tenants/current/receipt-preferences`;
  readonly setup = input.required<RestaurantSetup>();
  readonly optionalFields = [
    { key: 'showGstin', label: 'GSTIN', defaultVisible: true },
    { key: 'showFssai', label: 'FSSAI licence number', defaultVisible: true },
    { key: 'showAddress', label: 'Outlet address', defaultVisible: false },
    { key: 'showPhone', label: 'Outlet phone number', defaultVisible: false },
    { key: 'showLegalName', label: 'Legal name', defaultVisible: false }
  ] as const;
  readonly outletAddress = computed(() => {
    const { address, city, state, pincode } = this.setup();
    return [address, city, state, pincode].filter(Boolean).join(', ');
  });
  readonly saved = signal<ReceiptPreferences | null>(null);
  readonly draft = signal<ReceiptPreferences | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly success = signal(false);
  readonly dirty = computed(() => JSON.stringify(this.saved()) !== JSON.stringify(this.draft()));
  readonly valid = computed(() => { const d = this.draft(); return !!d && [58, 80].includes(d.paperWidth) && d.footer.length <= 200 && !/[\x00-\x1f\x7f]/.test(d.footer); });
  ngOnInit(): void { void this.load(); }
  async load(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.error.set(null); this.success.set(false);
    try { const value = await firstValueFrom(this.http.get<ReceiptPreferences>(this.url)); this.saved.set(value); this.draft.set({...value}); }
    catch (error) { this.error.set(extractApiErrorMessage(error)); }
    finally { this.busy.set(false); }
  }
  toggleField(key: (typeof this.optionalFields)[number]['key'], visible: boolean): void {
    this.edit({ [key]: visible });
  }
  edit(patch: Partial<ReceiptPreferences>): void {
    if (this.busy()) return;
    this.draft.update(value => value ? {...value, ...patch} : null); this.success.set(false);
  }
  cancel(): void { if (!this.busy()) { const value = this.saved(); this.draft.set(value ? {...value} : null); this.error.set(null); this.success.set(false); } }
  async save(): Promise<void> {
    if (this.busy() || !this.valid() || !this.dirty()) return;
    this.busy.set(true); this.error.set(null); this.success.set(false);
    try { const value = await firstValueFrom(this.http.put<ReceiptPreferences>(this.url, this.draft())); this.saved.set(value); this.draft.set({...value}); this.success.set(true); }
    catch (error) { this.error.set(extractApiErrorMessage(error)); }
    finally { this.busy.set(false); }
  }
}
