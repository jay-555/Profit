import { OutletPaymentsComponent } from './outlet-payments.component';
import { DestroyRef, effect, untracked, ChangeDetectionStrategy } from '@angular/core';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { Component, OnInit, inject, signal, viewChild, computed } from '@angular/core';
import { PaymentPreferencesComponent } from './payment-preferences.component';
import { BillRulesComponent } from './bill-rules.component';
import { LoyaltyRulesComponent } from './loyalty-rules.component';
import { BillingPreviewComponent } from './billing-preview.component';
import { ReceiptPreferencesComponent } from './receipt-preferences.component';
import { InvoiceNumberPreviewComponent } from './invoice-number-preview.component';
import { OutletTaxPoliciesComponent } from './outlet-tax-policies.component';
import { CustomerCaptureSettingComponent } from './customer-capture-setting.component';
import { RouterLink } from '@angular/router';
import { RestaurantSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

@Component({
  selector: 'app-billing-setup',
  standalone: true,
  imports: [OutletPaymentsComponent, RouterLink, PaymentPreferencesComponent, BillRulesComponent, LoyaltyRulesComponent, BillingPreviewComponent, ReceiptPreferencesComponent, InvoiceNumberPreviewComponent, OutletTaxPoliciesComponent, CustomerCaptureSettingComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './billing-setup.component.html'
})
export class BillingSetupComponent implements OnInit {
  readonly globalOutlet = inject(OutletSelectionService);
  constructor() {
    const unregister = this.globalOutlet.registerBlocker(() => this.switchingBlocked());
    inject(DestroyRef).onDestroy(unregister);
    effect(() => {
      const id = this.globalOutlet.selected()?.id ?? '';
      const loading = this.globalOutlet.loading();
      const choices = this.globalOutlet.choices();
      if (loading) return;
      untracked(() => {
        this.outlets.set(choices);
        if (id !== this.outletId()) void this.switchOutlet(id);
      });
    });
  }

  private readonly service = inject(RestaurantSetupService);
  readonly selectedName = computed(() => this.outlets().find(o=>o.id===this.outletId())?.name ?? '');
  private readonly payments = viewChild(OutletPaymentsComponent);
  private readonly receipt = viewChild(ReceiptPreferencesComponent);
  private readonly taxPolicies = viewChild(OutletTaxPoliciesComponent);
  readonly switchingBlocked = computed(() =>
    this.loading() || !!this.payments()?.dirty() || !!this.payments()?.busy() || !!this.receipt()?.dirty() || !!this.receipt()?.busy() || !!this.taxPolicies()?.dirty() || !!this.taxPolicies()?.busy()
  );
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
      const id = this.globalOutlet.selected()?.id ?? '';
      this.outletId.set(id);
      if (id) this.setup.set(await this.service.getOutlet(id));
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }
}
