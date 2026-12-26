import { formatSetupDate, parseSetupDate } from './setup-date';
import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import {
  GstScheme,
  OutletClosure,
  SetupFormFields,
  TaxMode,
  buildSaveRestaurantSetup,
  defaultCurrency,
  defaultTimezone,
  hoursArePaired
} from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { TenantService } from '../../core/tenant/tenant.service';

@Component({
  selector: 'app-restaurant-setup',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="book-page">
      <section class="desk-panel">
        <p class="book-kicker">One-time setup</p>
        <h1 class="book-title">Open your restaurant</h1>
        <p class="book-note">Trading name, city, and outlet are required. GST, FSSAI, and hours can wait.</p>

        @if (errorMessage()) {
          <div class="desk-alert auth-alert is-error" role="alert">{{ errorMessage() }}</div>
        }

        <form class="desk-form" (ngSubmit)="save()">
          <section class="book-card" aria-labelledby="setup-restaurant">
            <h2 id="setup-restaurant">Restaurant</h2>
            <div class="desk-grid">
              <label>
                Trading name
                <input class="desk-input" name="tradingName" [(ngModel)]="tradingName" required />
              </label>
              <label>
                <span>Legal name <span class="book-note book-optional">Optional</span></span>
                <input class="desk-input" name="legalName" [(ngModel)]="legalName" />
              </label>
              <label>
                <span>PAN <span class="book-note book-optional">Optional</span></span>
                <input class="desk-input" name="pan" [(ngModel)]="pan" maxlength="10" placeholder="ABCDE1234F" />
              </label>
              <label>
                Currency
                <input class="desk-input" name="currency" [(ngModel)]="currency" maxlength="3" />
              </label>
              <label>
                Timezone
                <input class="desk-input" name="timezone" [(ngModel)]="timezone" />
              </label>
            </div>
          </section>

          <section class="book-card" aria-labelledby="setup-outlet">
            <h2 id="setup-outlet">Outlet</h2>
            <div class="desk-grid">
              <label>
                Outlet name
                <input class="desk-input" name="outletName" [(ngModel)]="outletName" required />
              </label>
              <label>
                <span>Address <span class="book-note book-optional">Optional</span></span>
                <input class="desk-input" name="address" [(ngModel)]="address" />
              </label>
              <label>
                City
                <input class="desk-input" name="city" [(ngModel)]="city" required />
              </label>
              <label>
                <span>State <span class="book-note book-optional">Optional</span></span>
                <input class="desk-input" name="state" [(ngModel)]="state" />
              </label>
              <label>
                <span>Pincode <span class="book-note book-optional">Optional</span></span>
                <input class="desk-input" name="pincode" [(ngModel)]="pincode" />
              </label>
              <label>
                <span>Phone <span class="book-note book-optional">Optional</span></span>
                <input class="desk-input" name="phone" [(ngModel)]="phone" />
              </label>
              <label>
                <span>GST number <span class="book-note book-optional">Optional</span></span>
                <input class="desk-input" name="gstNumber" [(ngModel)]="gstNumber" placeholder="15-character GSTIN" />
              </label>
              <label>
                <span>FSSAI number <span class="book-note book-optional">Optional</span></span>
                <input class="desk-input" name="fssaiNumber" [(ngModel)]="fssaiNumber" placeholder="14 digits" />
              </label>
              <label>
                GST scheme
                <select class="desk-input" name="gstScheme" [(ngModel)]="gstScheme">
                  <option value="regular">Regular GST</option>
                  <option value="composition">Composition scheme</option>
                </select>
              </label>
              <label>
                Menu prices
                <select class="desk-input" name="taxMode" [(ngModel)]="taxMode">
                  <option value="inclusive">Tax-inclusive</option>
                  <option value="exclusive">Tax-exclusive</option>
                </select>
              </label>
              <label>
                <span>Invoice prefix <span class="book-note book-optional">Optional, 1–4 letters or digits</span></span>
                <input class="desk-input" name="invoicePrefix" [(ngModel)]="invoicePrefix" maxlength="4" />
              </label>
            </div>

            <h3 class="desk-section-title">Guest ordering hours</h3>
            <p class="book-note">Leave both times empty to stay open all day. The same window is saved for every day.</p>
            <div class="desk-grid">
              <label>
                Opens
                <input class="desk-input" name="openTime" type="time" [(ngModel)]="openTime" />
              </label>
              <label>
                Closes
                <input class="desk-input" name="closeTime" type="time" [(ngModel)]="closeTime" />
              </label>
            </div>
            @if (!hoursReady()) {
              <p class="book-note" role="status">Enter both an opening time and a closing time.</p>
            }

            <h3 class="desk-section-title">Closed dates</h3>
            <div class="closure-add">
              <label>
                Closed date
                <input class="desk-input" name="closureDate" type="text" placeholder="DD/MM/YYYY" [(ngModel)]="closureDate" [attr.aria-invalid]="closureDate && !validClosureDate() ? true : null" />
              </label>
              <div class="book-actions"><button type="button" (click)="addClosure()" [disabled]="!validClosureDate()">Add closure</button></div>
            </div>
            @if (closureDate && !validClosureDate()) {
              <p class="desk-alert is-error" role="alert">Enter a valid date in DD/MM/YYYY format.</p>
            }
            @if (closures.length > 0) {
              <ul class="closure-list">
                @for (closure of closures; track closure.closedOn) {
                  <li>
                    <time [attr.datetime]="closure.closedOn">{{ formatDate(closure.closedOn) }}</time>
                    <button type="button" (click)="removeClosure(closure.closedOn)">Remove</button>
                  </li>
                }
              </ul>
            }
          </section>

          <div class="desk-form-actions">
            <button class="book-primary" type="submit" [disabled]="!canSave()">
              {{ saving() ? 'Saving...' : 'Finish setup' }}
            </button>
          </div>
        </form>
      </section>
    </div>
  `
})
export class RestaurantSetupComponent implements OnInit {
  private readonly setupService = inject(RestaurantSetupService);
  private readonly tenantService = inject(TenantService);
  private readonly router = inject(Router);

  tradingName = '';
  legalName = '';
  pan = '';
  currency = defaultCurrency;
  timezone = defaultTimezone;
  city = '';
  state = '';
  pincode = '';
  address = '';
  phone = '';
  outletName = '';
  gstNumber = '';
  fssaiNumber = '';
  gstScheme: GstScheme = 'regular';
  taxMode: TaxMode = 'inclusive';
  invoicePrefix = '';
  openTime = '';
  closeTime = '';
  closureDate = '';
  readonly formatDate = formatSetupDate;
  validClosureDate(): boolean { return parseSetupDate(this.closureDate) !== null; }
  closures: OutletClosure[] = [];

  readonly saving = signal(false);
  readonly errorMessage = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    this.tradingName = this.tenantService.activeTenant()?.name ?? '';
    try {
      const setup = await this.setupService.get();
      this.tradingName = setup.tradingName || this.tradingName;
      this.legalName = setup.legalName ?? '';
      this.pan = setup.pan ?? '';
      this.currency = setup.currency || defaultCurrency;
      this.timezone = setup.timezone || defaultTimezone;
      this.city = setup.city ?? '';
      this.state = setup.state ?? '';
      this.pincode = setup.pincode ?? '';
      this.address = setup.address ?? '';
      this.phone = setup.phone ?? '';
      this.outletName = setup.outletName ?? '';
      this.gstNumber = setup.gstNumber ?? '';
      this.fssaiNumber = setup.fssaiNumber ?? '';
      this.gstScheme = setup.gstScheme ?? 'regular';
      this.taxMode = setup.taxMode ?? 'inclusive';
      this.invoicePrefix = setup.invoicePrefix ?? '';
      this.openTime = setup.openTime ?? '';
      this.closeTime = setup.closeTime ?? '';
      this.closures = (setup.closures ?? []).map((closure) => ({ ...closure }));
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    }
  }

  hoursReady(): boolean {
    return hoursArePaired(this.openTime, this.closeTime);
  }

  addClosure(): void {
    const closedOn = parseSetupDate(this.closureDate);
    if (!closedOn) {
      return;
    }

    if (this.closures.some((closure) => closure.closedOn === closedOn)) {
      return;
    }

    this.closures = [...this.closures, { closedOn, reason: null }];
    this.closureDate = '';
  }

  removeClosure(closedOn: string): void {
    this.closures = this.closures.filter((closure) => closure.closedOn !== closedOn);
  }

  canSave(): boolean {
    return !this.saving()
      && this.hoursReady()
      && this.tradingName.trim().length > 0
      && this.city.trim().length > 0
      && this.outletName.trim().length > 0;
  }

  async save(): Promise<void> {
    if (!this.canSave()) {
      return;
    }

    this.errorMessage.set(null);
    this.saving.set(true);
    try {
      await this.setupService.save(this.payload());
      await this.router.navigateByUrl('/');
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  private payload() {
    return buildSaveRestaurantSetup(this.fields());
  }

  private fields(): SetupFormFields {
    return {
      tradingName: this.tradingName,
      legalName: this.legalName,
      pan: this.pan,
      currency: this.currency,
      timezone: this.timezone,
      city: this.city,
      state: this.state,
      pincode: this.pincode,
      address: this.address,
      phone: this.phone,
      outletName: this.outletName,
      gstNumber: this.gstNumber,
      fssaiNumber: this.fssaiNumber,
      gstScheme: this.gstScheme,
      taxMode: this.taxMode,
      invoicePrefix: this.invoicePrefix,
      openTime: this.openTime,
      closeTime: this.closeTime,
      closures: this.closures
    };
  }
}
