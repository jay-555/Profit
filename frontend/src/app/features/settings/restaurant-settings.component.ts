import { DestroyRef, effect, untracked, ChangeDetectionStrategy } from '@angular/core';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { formatSetupDate, parseSetupDate } from '../setup/setup-date';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import {
  GstScheme,
  OutletClosure,
  RestaurantSetup,
  SetupFormFields,
  TaxMode,
  buildSaveRestaurantSetup,
  defaultCurrency,
  defaultTimezone,
  hoursArePaired
} from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';

@Component({
  selector: 'app-restaurant-settings',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="book-page">
      <header class="book-bar">
        <div class="setup-page-title">
          <span class="setup-page-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M4 20V7l8-3 8 3v13" /><path d="M9 20v-6h6v6" /></svg>
          </span>
          <div>
            <p class="book-kicker">{{ dirty() ? 'Unsaved changes' : 'Saved' }}</p>
            <h1 class="book-title">General Setup</h1>
          </div>
        </div>
      </header>

      @if (errorMessage()) {
        <div class="desk-alert auth-alert is-error" role="alert">{{ errorMessage() }}</div>
      }
      @if (savedMessage()) {
        <div class="desk-alert" role="status">{{ savedMessage() }}</div>
      }

      <section class="book-card desk-form" aria-labelledby="set-restaurant">
        <h2 id="set-restaurant">Restaurant</h2>
        <div class="desk-grid">
          <label>
            Trading name
            <input class="desk-input" name="tradingName" [(ngModel)]="tradingName" (ngModelChange)="touch()" />
          </label>
          <label>
            <span>Legal name <span class="book-note book-optional">Optional</span></span>
            <input class="desk-input" name="legalName" [(ngModel)]="legalName" (ngModelChange)="touch()" />
          </label>
          <label>
            <span>PAN <span class="book-note book-optional">Optional</span></span>
            <input class="desk-input" name="pan" [(ngModel)]="pan" (ngModelChange)="touch()" maxlength="10" placeholder="ABCDE1234F" />
          </label>
          <label>
            Currency
            <input class="desk-input" name="currency" [(ngModel)]="currency" (ngModelChange)="touch()" maxlength="3" />
          </label>
          <label>
            Timezone
            <input class="desk-input" name="timezone" [(ngModel)]="timezone" (ngModelChange)="touch()" />
          </label>
        </div>
      </section>

      <section class="book-card desk-form">
        <h2>Configuration scope</h2>
        <p class="book-note">Restaurant identity is shared across outlets. Address, taxes, hours and closures apply to the selected outlet. Save or cancel changes before switching.</p>
        <label>Outlet
          <select class="desk-input" [ngModel]="selectedOutlet()" (ngModelChange)="globalOutlet.choose($event)" [disabled]="loading() || saving() || dirty()">
            <option value="">Select an outlet</option>
            @for (outlet of outlets(); track outlet.id) { <option [value]="outlet.id">{{ outlet.name }}</option> }
          </select>
        </label>
        @if (loading()) { <p role="status">Loading configuration…</p> }
        @if (!loading() && !outlets().length) { <p class="book-note">Create an active outlet in Outlet Management, or complete initial onboarding.</p> }
      </section>
      <section class="book-card desk-form" aria-labelledby="set-outlet">
        <h2 id="set-outlet">Outlet</h2>
        <div class="desk-grid">
          <label>
            Outlet name
            <input class="desk-input" name="outletName" [(ngModel)]="outletName" (ngModelChange)="touch()" />
          </label>
          <label>
            <span>Address <span class="book-note book-optional">Optional</span></span>
            <input class="desk-input" name="address" [(ngModel)]="address" (ngModelChange)="touch()" />
          </label>
          <label>
            City
            <input class="desk-input" name="city" [(ngModel)]="city" (ngModelChange)="touch()" />
          </label>
          <label>
            <span>State <span class="book-note book-optional">Optional</span></span>
            <input class="desk-input" name="state" [(ngModel)]="state" (ngModelChange)="touch()" />
          </label>
          <label>
            <span>Pincode <span class="book-note book-optional">Optional</span></span>
            <input class="desk-input" name="pincode" [(ngModel)]="pincode" (ngModelChange)="touch()" />
          </label>
          <label>
            Phone
            <input class="desk-input" name="phone" [(ngModel)]="phone" (ngModelChange)="touch()" />
          </label>
        </div>
      </section>

      <section class="book-card desk-form" aria-labelledby="set-tax">
        <h2 id="set-tax">Tax and licences</h2>
        <div class="desk-grid">
          <label>
            <span>GST number <span class="book-note book-optional">Optional</span></span>
            <input class="desk-input" name="gstNumber" [(ngModel)]="gstNumber" (ngModelChange)="touch()" placeholder="15-character GSTIN" />
          </label>
          <label>
            <span>FSSAI number <span class="book-note book-optional">Optional</span></span>
            <input class="desk-input" name="fssaiNumber" [(ngModel)]="fssaiNumber" (ngModelChange)="touch()" placeholder="14 digits" />
          </label>
          <label>
            GST scheme
            <select class="desk-input" name="gstScheme" [(ngModel)]="gstScheme" (ngModelChange)="touch()">
              <option value="regular">Regular GST</option>
              <option value="composition">Composition scheme</option>
            </select>
          </label>
          <label>
            Menu prices
            <select class="desk-input" name="taxMode" [(ngModel)]="taxMode" (ngModelChange)="touch()">
              <option value="inclusive">Tax-inclusive</option>
              <option value="exclusive">Tax-exclusive</option>
            </select>
          </label>
          <label>
            <span>Invoice prefix <span class="book-note book-optional">Optional, 1–4 letters or digits</span></span>
            <input class="desk-input" name="invoicePrefix" [(ngModel)]="invoicePrefix" (ngModelChange)="touch()" maxlength="4" />
          </label>
        </div>
      </section>

      <section class="book-card desk-form" aria-labelledby="set-hours">
        <h2 id="set-hours">Guest ordering hours</h2>
        <p class="book-note">Leave both times empty to stay open all day. The same window is saved for every day.</p>
        <div class="desk-grid">
          <label>
            Opens
            <input class="desk-input" name="openTime" type="time" [(ngModel)]="openTime" (ngModelChange)="touch()" />
          </label>
          <label>
            Closes
            <input class="desk-input" name="closeTime" type="time" [(ngModel)]="closeTime" (ngModelChange)="touch()" />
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

      <div class="book-row-actions">
        <button type="button" (click)="cancel()" [disabled]="!dirty()">Cancel</button>
        <button type="button" class="book-primary" (click)="save()" [disabled]="!canSave()">Save</button>
      </div>
    </div>
  `
})
export class RestaurantSettingsComponent implements OnInit {
  readonly globalOutlet = inject(OutletSelectionService);
  constructor() {
    const unregister = this.globalOutlet.registerBlocker(() => this.loading() || this.saving() || this.dirty());
    inject(DestroyRef).onDestroy(unregister);
    effect(() => {
      const id = this.globalOutlet.selected()?.id ?? '';
      const loading = this.globalOutlet.loading();
      const choices = this.globalOutlet.choices();
      if (loading) return;
      untracked(() => {
        this.outlets.set(choices);
        if (id !== this.selectedOutlet()) void this.switchOutlet(id);
      });
    });
  }

  private readonly setupService = inject(RestaurantSetupService);
  readonly outlets = signal<{ id: string; name: string }[]>([]);
  readonly selectedOutlet = signal('');
  readonly loading = signal(false);
  private loaded: RestaurantSetup | null = null;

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
  readonly savedMessage = signal<string | null>(null);
  private readonly revision = signal(0);

  async ngOnInit(): Promise<void> {
    this.loading.set(true);
    try {
      const outlets = await this.setupService.availableOutlets();
      this.outlets.set(outlets);
      if (this.globalOutlet.selected()) {
        const id = this.globalOutlet.selected()!.id;
        this.selectedOutlet.set(id);
        this.apply(await this.setupService.getOutlet(id));
      }
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally { this.loading.set(false); }
  }

  async switchOutlet(id: string): Promise<void> {
    if (this.loading() || this.saving() || this.dirty()) return;
    this.loaded = null; this.revision.update(v => v + 1);
    this.selectedOutlet.set(''); this.savedMessage.set(null); this.errorMessage.set(null);
    if (!this.outlets().some(o => o.id === id)) return;
    this.selectedOutlet.set(id); this.loading.set(true);
    try { this.apply(await this.setupService.getOutlet(id)); }
    catch (error) { this.selectedOutlet.set(''); this.errorMessage.set(extractApiErrorMessage(error)); }
    finally { this.loading.set(false); }
  }

  touch(): void {
    this.revision.update((value) => value + 1);
    this.savedMessage.set(null);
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
    this.touch();
  }

  removeClosure(closedOn: string): void {
    this.closures = this.closures.filter((closure) => closure.closedOn !== closedOn);
    this.touch();
  }

  dirty(): boolean {
    this.revision();
    if (!this.loaded) {
      return false;
    }

    const loaded = this.loaded;
    return this.tradingName !== loaded.tradingName
      || this.legalName !== (loaded.legalName ?? '')
      || this.pan !== (loaded.pan ?? '')
      || this.currency !== loaded.currency
      || this.timezone !== loaded.timezone
      || this.city !== (loaded.city ?? '')
      || this.state !== (loaded.state ?? '')
      || this.pincode !== (loaded.pincode ?? '')
      || this.address !== (loaded.address ?? '')
      || this.phone !== (loaded.phone ?? '')
      || this.outletName !== (loaded.outletName ?? '')
      || this.gstNumber !== (loaded.gstNumber ?? '')
      || this.fssaiNumber !== (loaded.fssaiNumber ?? '')
      || this.gstScheme !== loaded.gstScheme
      || this.taxMode !== loaded.taxMode
      || this.invoicePrefix !== (loaded.invoicePrefix ?? '')
      || this.openTime !== (loaded.openTime ?? '')
      || this.closeTime !== (loaded.closeTime ?? '')
      || this.closureKey(this.closures) !== this.closureKey(loaded.closures);
  }

  canSave(): boolean {
    return !!this.selectedOutlet() && !this.loading() && this.dirty()
      && !this.saving()
      && this.hoursReady()
      && this.tradingName.trim().length > 0
      && this.city.trim().length > 0
      && this.outletName.trim().length > 0;
  }

  cancel(): void {
    if (this.loaded) {
      this.apply(this.loaded);
    }
  }

  async save(): Promise<void> {
    if (!this.canSave()) {
      return;
    }

    this.errorMessage.set(null);
    this.savedMessage.set(null);
    this.saving.set(true);
    try {
      const saved = await this.setupService.saveOutlet(this.selectedOutlet(), buildSaveRestaurantSetup(this.fields()));
      this.apply(saved);
      this.savedMessage.set('General setup saved.');
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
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

  private apply(setup: RestaurantSetup): void {
    this.loaded = setup;
    this.tradingName = setup.tradingName;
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
    this.closureDate = '';
    this.closures = (setup.closures ?? []).map((closure) => ({ ...closure }));
    this.revision.update((value) => value + 1);
  }

  private closureKey(closures: OutletClosure[]): string {
    return closures.map((closure) => `${closure.closedOn}:${closure.reason ?? ''}`).join('|');
  }
}
