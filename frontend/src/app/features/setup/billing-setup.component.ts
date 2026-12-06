import { Component, OnInit, inject, signal, viewChild, computed } from '@angular/core';
import { PaymentPreferencesComponent } from './payment-preferences.component';
import { BillingPreviewComponent } from './billing-preview.component';
import { ReceiptPreferencesComponent } from './receipt-preferences.component';
import { InvoiceNumberPreviewComponent } from './invoice-number-preview.component';
import { RouterLink } from '@angular/router';
import { RestaurantSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

@Component({
  selector: 'app-billing-setup',
  standalone: true,
  imports: [RouterLink, PaymentPreferencesComponent, BillingPreviewComponent, ReceiptPreferencesComponent, InvoiceNumberPreviewComponent],
  templateUrl: './billing-setup.component.html'
})
export class BillingSetupComponent implements OnInit {
  private readonly service = inject(RestaurantSetupService);
  private readonly receipt = viewChild(ReceiptPreferencesComponent);
  readonly switchingBlocked = computed(() => this.loading() || !!this.receipt()?.dirty() || !!this.receipt()?.busy());
  readonly outlets = signal<{ id: string; name: string }[]>([]);
  readonly outletId = signal('');
  readonly setup = signal<RestaurantSetup | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  ngOnInit(): void { void this.load(); }

  async switchOutlet(id: string): Promise<void> {
    if (this.switchingBlocked()) return;
    this.outletId.set(this.outlets().some(o => o.id === id) ? id : '');
    this.setup.set(null); this.error.set(null);
    if (!this.outletId()) return;
    this.loading.set(true);
    try { this.setup.set(await this.service.getOutlet(id)); }
    catch (error) { this.error.set(extractApiErrorMessage(error)); }
    finally { this.loading.set(false); }
  }

  async load(): Promise<void> {
    if (this.switchingBlocked()) return;
    this.loading.set(true);
    this.error.set(null);
    this.setup.set(null);
    try {
      const outlets = await this.service.availableOutlets();
      this.outlets.set(outlets);
      const id = outlets.some(o => o.id === this.outletId()) ? this.outletId() : outlets.length === 1 ? outlets[0].id : '';
      this.outletId.set(id);
      if (id) this.setup.set(await this.service.getOutlet(id));
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }
}
