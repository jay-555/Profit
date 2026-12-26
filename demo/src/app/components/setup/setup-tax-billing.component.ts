import { Component, effect, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BillRounding } from '../../models/hospitality.model';
import { BillingPaymentConfig, TaxSlabRule, TokenQueueConfig } from '../../models/setup-config.model';
import { HospitalityService } from '../../services/hospitality.service';
import { SetupConfigService } from '../../services/setup-config.service';

@Component({
  selector: 'app-setup-tax-billing',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="setup-main">
      <!-- Tax / GST & Service Charge -->
      <section class="setup-card" aria-labelledby="setup-tax-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-tax-title">Tax Slabs (GST / VAT) & Service Charge</h2>
            <p>Configure CGST/SGST splits, inclusive vs exclusive pricing, and dine-in service charge waiver rules.</p>
          </div>
          <button type="button" class="setup-btn setup-btn-primary" (click)="saveAll()">Save Tax & Billing</button>
        </div>

        <div class="setup-grid-3">
          <label class="setup-field">Default Dining GST (%)<input type="number" min="0" max="28" class="setup-input tabular" [(ngModel)]="gstPercent" /></label>
          <label class="setup-field">Dine-In Service Charge (%)<input type="number" min="0" max="20" class="setup-input tabular" [(ngModel)]="serviceChargePercent" /></label>
          <label class="setup-field">Invoice Bill Prefix<input class="setup-input tabular" maxlength="6" [(ngModel)]="billPrefix" /></label>
        </div>

        <div class="setup-grid-3">
          @for (slab of taxSlabs; track slab.id) {
            <div class="setup-row" style="flex-direction: column; align-items: stretch;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                <label class="setup-toggle" style="min-height: 28px;"><input type="checkbox" [(ngModel)]="slab.enabled" /><strong>{{ slab.name }}</strong></label>
                <span class="setup-pill tabular">{{ slab.ratePercent }}%</span>
              </div>
              <p class="book-muted" style="margin: 0;">{{ slab.appliesTo }} · {{ slab.inclusive ? 'Tax Inclusive' : 'Added at Billing' }}</p>
              <div class="setup-grid-2">
                <label class="setup-field">CGST %<input type="number" step="0.5" class="setup-input tabular" [(ngModel)]="slab.cgstPercent" /></label>
                <label class="setup-field">SGST/VAT %<input type="number" step="0.5" class="setup-input tabular" [(ngModel)]="slab.sgstPercent" /></label>
              </div>
              <label class="setup-toggle"><input type="checkbox" [(ngModel)]="slab.inclusive" /> Inclusive in menu price</label>
            </div>
          }
        </div>

        <div class="setup-grid-2">
          <label class="setup-field">
            Invoice Total Rounding
            <select class="setup-select" [(ngModel)]="rounding">
              <option value="paise">Exact Paise (₹1,245.50)</option>
              <option value="rupee">Nearest Whole Rupee (₹1,246)</option>
            </select>
          </label>
          <div style="display: flex; align-items: flex-end;">
            <label class="setup-toggle">
              <input type="checkbox" [(ngModel)]="billing.serviceChargeWaiverPinRequired" />
              Require Manager PIN when cashier removes service charge
            </label>
          </div>
        </div>
      </section>

      <!-- Order Token & Queue Configuration -->
      <section class="setup-card" aria-labelledby="setup-token-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-token-title">Order Token & Queue Numbering</h2>
            <p>Essential for QSR counters, cafés, food courts, and takeaway pickup boards.</p>
          </div>
          <label class="setup-toggle" style="min-height: 32px;">
            <input type="checkbox" [(ngModel)]="tokenQueue.enabled" />
            <strong>{{ tokenQueue.enabled ? 'Token Queue Enabled' : 'Disabled' }}</strong>
          </label>
        </div>

        <div class="setup-grid-3">
          <label class="setup-field">Token Prefix<input class="setup-input tabular" maxlength="4" [(ngModel)]="tokenQueue.prefix" /></label>
          <label class="setup-field">Start Number<input type="number" min="1" class="setup-input tabular" [(ngModel)]="tokenQueue.startNumber" /></label>
          <label class="setup-field">Reset Cycle
            <select class="setup-select" [(ngModel)]="tokenQueue.resetCycle">
              <option value="daily">Daily at Business Day Close</option>
              <option value="per-shift">Every Shift Change</option>
              <option value="manual">Manual Counter Reset</option>
            </select>
          </label>
        </div>

        <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px;">
          <div class="setup-chips">
            @for (ch of tokenChannels; track ch) {
              <button
                type="button"
                class="setup-chip-btn"
                [class.is-active]="tokenQueue.channels.includes(ch)"
                (click)="toggleTokenChannel(ch)"
              >
                Issue Token on {{ ch | titlecase }}
              </button>
            }
          </div>
          <label class="setup-toggle"><input type="checkbox" [(ngModel)]="tokenQueue.announceReadyOnScreen" /> Broadcast ready tokens on Lobby Display</label>
        </div>
      </section>

      <!-- Billing, Packaging & Payment Tenders -->
      <section class="setup-card" aria-labelledby="setup-pay-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-pay-title">Payment Tenders, Packaging & POS Automation</h2>
            <p>Choose accepted settlement modes, parcel packaging fees, and aggregator auto-accept behavior.</p>
          </div>
          <button type="button" class="setup-btn setup-btn-primary" (click)="saveAll()">Save Tax & Billing</button>
        </div>

        <div class="setup-grid-3">
          <label class="setup-toggle"><input type="checkbox" [(ngModel)]="billing.enabledTenders.upi" /> UPI / Dynamic QR</label>
          <label class="setup-toggle"><input type="checkbox" [(ngModel)]="billing.enabledTenders.card" /> Credit / Debit Card</label>
          <label class="setup-toggle"><input type="checkbox" [(ngModel)]="billing.enabledTenders.cash" /> Cash Drawer</label>
          <label class="setup-toggle"><input type="checkbox" [(ngModel)]="billing.enabledTenders.split" /> Split Tender (Multi-Pay)</label>
          <label class="setup-toggle"><input type="checkbox" [(ngModel)]="billing.enabledTenders.roomFolio" /> Post to Hotel Room Folio</label>
          <label class="setup-toggle"><input type="checkbox" [(ngModel)]="billing.enabledTenders.aggregatorWallet" /> Swiggy / Zomato Wallet</label>
        </div>

        <div class="setup-grid-3">
          <label class="setup-field">Parcel Packaging Fee
            <select class="setup-select" [(ngModel)]="billing.packagingFeeType">
              <option value="none">No Packaging Fee</option>
              <option value="flat">Flat per Order (₹)</option>
              <option value="percent">Percent of Subtotal (%)</option>
            </select>
          </label>
          <label class="setup-field">Fee Amount<input type="number" min="0" class="setup-input tabular" [(ngModel)]="billing.packagingFeeValue" /></label>
          <div style="display: flex; flex-direction: column; justify-content: center;">
            <label class="setup-toggle"><input type="checkbox" [(ngModel)]="billing.autoAcceptAggregators" /> Auto-accept paid online orders</label>
            <label class="setup-toggle"><input type="checkbox" [(ngModel)]="billing.autoPrintBillOnSettle" /> Auto-print bill on settle</label>
          </div>
        </div>
      </section>
    </div>
  `,
})
export class SetupTaxBillingComponent {
  readonly hospitality = inject(HospitalityService);
  readonly setup = inject(SetupConfigService);
  readonly tokenChannels: ('takeaway' | 'delivery' | 'counter')[] = ['takeaway', 'delivery', 'counter'];

  gstPercent = 5;
  serviceChargePercent = 5;
  billPrefix = 'HOS';
  rounding: BillRounding = 'paise';
  taxSlabs: TaxSlabRule[] = [];
  tokenQueue!: TokenQueueConfig;
  billing!: BillingPaymentConfig;

  constructor() {
    effect(() => {
      const p = this.hospitality.houseProfile();
      this.gstPercent = p.gstPercent;
      this.serviceChargePercent = p.serviceChargePercent;
      this.billPrefix = p.billPrefix;
      this.rounding = p.rounding;

      const b = this.setup.currentBundle();
      this.taxSlabs = b.taxSlabs.map((t) => ({ ...t }));
      this.tokenQueue = { ...b.tokenQueue, channels: [...b.tokenQueue.channels] };
      this.billing = {
        ...b.billing,
        enabledTenders: { ...b.billing.enabledTenders },
        tipPresets: [...b.billing.tipPresets],
      };
    });
  }

  toggleTokenChannel(ch: 'takeaway' | 'delivery' | 'counter') {
    if (this.tokenQueue.channels.includes(ch)) {
      this.tokenQueue.channels = this.tokenQueue.channels.filter((c) => c !== ch);
    } else {
      this.tokenQueue.channels = [...this.tokenQueue.channels, ch];
    }
  }

  saveAll() {
    const p = this.hospitality.houseProfile();
    this.hospitality.saveHouseProfile({
      ...p,
      gstPercent: Number(this.gstPercent),
      serviceChargePercent: Number(this.serviceChargePercent),
      billPrefix: this.billPrefix,
      rounding: this.rounding,
    });
    this.setup.saveTaxAndBilling(this.taxSlabs, this.tokenQueue, this.billing);
  }
}
