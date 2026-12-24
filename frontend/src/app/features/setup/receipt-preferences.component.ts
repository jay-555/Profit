import { Component, OnInit, computed, inject, input, signal, ChangeDetectionStrategy } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { RestaurantSetup } from '../../core/models/restaurant-setup.models';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { Receipt } from '../orders/bill-receipt.component';
import { BillPaperComponent } from '../orders/bill-paper.component';
import { ReceiptPrinter } from '../ticket/bill-settle';

/** A made-up bill with the restaurant's own details and the settings on screen. */
export function sampleReceipt(setup: RestaurantSetup, p: ReceiptPreferences): Receipt {
  const line = (id: string, itemName: string, quantity: number, unitMinor: number, extraMinor = 0) => {
    const grossMinor = quantity * (unitMinor + extraMinor), half = Math.round(grossMinor * 0.025);
    return { orderItemId: id, itemName, variantName: null, quantity, unitMinor, modifierMinor: extraMinor,
      modifiers: extraMinor ? [{ groupName: 'Add-ons', optionName: 'Extra butter', unitMinor: extraMinor }] : [],
      grossMinor, taxableMinor: grossMinor, taxMinor: half * 2, totalMinor: grossMinor + half * 2,
      taxComponents: [{ code: 'CGST', rateBps: 250, amountMinor: half }, { code: 'SGST', rateBps: 250, amountMinor: half }] };
  };
  const lines = [line('1', 'Paneer butter masala', 1, 26000), line('2', 'Butter naan', 4, 5000, 1000)];
  const subtotalMinor = lines.reduce((s, l) => s + l.grossMinor, 0), taxMinor = lines.reduce((s, l) => s + l.taxMinor, 0);
  const totalMinor = subtotalMinor + taxMinor;
  const address = [setup.address, setup.city, setup.state, setup.pincode].filter(Boolean).join(', ');
  return {
    sellerLegalName: setup.legalName || setup.tradingName, sellerAddress: address || setup.outletName, gstin: setup.gstNumber || 'UNREGISTERED',
    paperWidth: p.paperWidth, footer: p.footer, showPayment: p.showPayment, paidMinor: totalMinor, remainingMinor: 0,
    payments: p.showPayment ? [{ id: 'sample', method: 1, amountMinor: totalMinor, cashTenderedMinor: null, changeMinor: 0 }] : [],
    layout: {
      tradingName: setup.tradingName, outletName: setup.outletName, phone: setup.phone, fssai: setup.fssaiNumber,
      showGstin: p.showGstin ?? true, showFssai: p.showFssai ?? true, showAddress: p.showAddress ?? false, showPhone: p.showPhone ?? false, showLegalName: p.showLegalName ?? false,
      header: p.header ?? '', headerAlign: p.headerAlign ?? 'center', textSize: p.textSize ?? 'normal',
      showItemRate: p.showItemRate ?? true, showModifiers: p.showModifiers ?? true, showItemTax: p.showItemTax ?? false,
      showCustomer: p.showCustomer ?? true, showDeliveryAddress: p.showDeliveryAddress ?? true, showWaiter: p.showWaiter ?? true,
    },
    customerName: 'Asha', customerPhone: '+919876543210', deliveryAddress: '44 Delivery Lane', waiterName: 'Meera',
    bill: { id: 'sample', billNumber: (setup.invoicePrefix || 'POS') + '/SAMPLE', issuedAt: new Date().toISOString(), currency: 'INR', status: 'paid',
      totals: { subtotalMinor, discountMinor: 0, serviceMinor: 0, taxableMinor: subtotalMinor, taxMinor, roundingMinor: 0, totalMinor }, lines },
  };
}

export interface ReceiptPreferences {
  paperWidth: number;
  footer: string;
  showPayment: boolean;
  showGstin?: boolean;
  showFssai?: boolean;
  showAddress?: boolean;
  showPhone?: boolean;
  showLegalName?: boolean;
  // Bill layout. Null until the database has the bill layout update.
  header?: string | null;
  headerAlign?: 'center' | 'left' | null;
  textSize?: 'small' | 'normal' | 'large' | null;
  showItemRate?: boolean | null;
  showModifiers?: boolean | null;
  showItemTax?: boolean | null;
  showCustomer?: boolean | null;
  showDeliveryAddress?: boolean | null;
  showWaiter?: boolean | null;
}

@Component({ selector: 'app-receipt-preferences', standalone: true, imports: [FormsModule, BillPaperComponent], templateUrl: './receipt-preferences.component.html', changeDetection: ChangeDetectionStrategy.Eager,
 styleUrls: ['./receipt-preferences.component.css'] })
export class ReceiptPreferencesComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/tenants/current/receipt-preferences`;
  private readonly printer = inject(ReceiptPrinter);
  readonly setup = input.required<RestaurantSetup>();
  readonly optionalFields = [
    { key: 'showGstin', label: 'GSTIN', defaultVisible: true },
    { key: 'showFssai', label: 'FSSAI licence number', defaultVisible: true },
    { key: 'showAddress', label: 'Outlet address', defaultVisible: false },
    { key: 'showPhone', label: 'Outlet phone number', defaultVisible: false },
    { key: 'showLegalName', label: 'Legal name', defaultVisible: false },
    { key: 'showCustomer', label: 'Customer name and phone', defaultVisible: true },
    { key: 'showDeliveryAddress', label: 'Delivery address', defaultVisible: true },
    { key: 'showWaiter', label: 'Waiter', defaultVisible: true }
  ] as const;
  readonly layoutFields = [
    { key: 'showItemRate', label: 'Rate of each item' },
    { key: 'showModifiers', label: 'Add-ons under each item' },
    { key: 'showItemTax', label: 'GST under each item' }
  ] as const;
  /** The layout options need the bill layout database update; without it they are not offered. */
  readonly layoutReady = computed(() => !!this.draft()?.textSize);
  readonly sample = computed(() => { const d = this.draft(); return d ? sampleReceipt(this.setup(), d) : null; });
  /** A GST invoice must carry the seller's name, address and GSTIN. */
  readonly gstMissing = computed(() => {
    const d = this.draft(), s = this.setup();
    if (!d || !s.gstNumber) return '';
    return [!(d.showGstin ?? true) && 'GSTIN', !d.showAddress && 'outlet address', !!s.legalName && s.legalName !== s.tradingName && !d.showLegalName && 'legal name']
      .filter(Boolean).join(', ');
  });
  readonly saved = signal<ReceiptPreferences | null>(null);
  readonly draft = signal<ReceiptPreferences | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly success = signal(false);
  readonly dirty = computed(() => JSON.stringify(this.saved()) !== JSON.stringify(this.draft()));
  readonly valid = computed(() => { const d = this.draft(); return !!d && [58, 80].includes(d.paperWidth) && [d.footer, d.header ?? ''].every(t => t.length <= 200 && !/[\x00-\x1f\x7f]/.test(t)); });
  ngOnInit(): void { void this.load(); }
  async load(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.error.set(null); this.success.set(false);
    try { const value = await firstValueFrom(this.http.get<ReceiptPreferences>(this.url)); this.saved.set(value); this.draft.set({...value}); }
    catch (error) { this.error.set(extractApiErrorMessage(error)); }
    finally { this.busy.set(false); }
  }
  testPrint(): void {
    const receipt = this.sample(), target = receipt && this.valid() ? this.printer.open() : null;
    if (receipt && target) this.printer.print(target, receipt, true);
    else this.error.set('The sample could not be printed on this device.');
  }
  toggleField(key: (typeof this.optionalFields)[number]['key'] | (typeof this.layoutFields)[number]['key'], visible: boolean): void {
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
