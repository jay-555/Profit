import { Component, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { PaymentPreferences, PaymentPreferencesService } from '../../core/tenant/payment-preferences.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

@Component({
  selector: 'app-payment-preferences',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './payment-preferences.component.html'
})
export class PaymentPreferencesComponent implements OnInit {
  private readonly api = inject(PaymentPreferencesService);
  readonly methods = [
    { key: 'cash', label: 'Cash', note: 'Cash payments in INR (₹).' },
    { key: 'upi', label: 'UPI', note: 'Payments using UPI applications.' },
    { key: 'debitCard', label: 'Debit card', note: 'Debit card payments.' },
    { key: 'creditCard', label: 'Credit card', note: 'Credit card payments.' }
  ] as const;
  /** Shown once the server can keep Other payments. It cannot be the only one left on. */
  readonly other = { key: 'other', label: 'Other', note: 'Wallets, meal cards and vouchers. Staff type what it was.' } as const;
  readonly shown = computed(() => typeof this.draft()?.other === 'boolean' ? [...this.methods, this.other] : this.methods);
  readonly saved = signal<PaymentPreferences | null>(null);
  readonly draft = signal<PaymentPreferences | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly success = signal(false);
  readonly valid = computed(() => this.methods.some(method => this.draft()?.[method.key]));
  readonly dirty = computed(() => this.shown().some(method => this.saved()?.[method.key] !== this.draft()?.[method.key]));

  ngOnInit(): void { void this.load(); }
  async load(): Promise<void> {
    if (this.loading() || this.saving()) return;
    this.loading.set(true);
    this.error.set(null);
    this.success.set(false);
    this.saved.set(null);
    this.draft.set(null);
    try {
      const value = await this.api.get();
      this.saved.set(value);
      this.draft.set({ ...value });
    } catch (error) { this.error.set(extractApiErrorMessage(error)); }
    finally { this.loading.set(false); }
  }
  toggle(key: keyof PaymentPreferences, checked: boolean): void {
    if (this.saving() || !this.draft()) return;
    this.draft.update(value => value ? { ...value, [key]: checked } : null);
    this.success.set(false);
  }
  cancel(): void {
    if (this.saving()) return;
    const value = this.saved();
    this.draft.set(value ? { ...value } : null);
    this.error.set(null);
    this.success.set(false);
  }
  async save(): Promise<void> {
    const value = this.draft();
    if (!value || !this.valid() || !this.dirty() || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.success.set(false);
    try {
      const saved = await this.api.save(value);
      this.saved.set(saved);
      this.draft.set({ ...saved });
      this.success.set(true);
    } catch (error) { this.error.set(extractApiErrorMessage(error)); }
    finally { this.saving.set(false); }
  }
}
