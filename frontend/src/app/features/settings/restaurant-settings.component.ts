import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { RestaurantSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';

@Component({
  selector: 'app-restaurant-settings',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="book-page">
      <header class="book-bar">
        <div>
          <p class="book-kicker">{{ dirty() ? 'Unsaved changes' : 'Saved' }}</p>
          <h1 class="book-title">Settings</h1>
        </div>
      </header>

      @if (errorMessage()) {
        <div class="desk-alert auth-alert is-error" role="alert">{{ errorMessage() }}</div>
      }
      @if (savedMessage()) {
        <div class="desk-alert" role="status">{{ savedMessage() }}</div>
      }

      <section class="book-card desk-form" aria-labelledby="set-outlet">
        <h2 id="set-outlet">Outlet</h2>
        <div class="desk-grid">
          <label>
            Trading name
            <input class="desk-input" name="tradingName" [(ngModel)]="tradingName" (ngModelChange)="touch()" />
          </label>
          <label>
            City
            <input class="desk-input" name="city" [(ngModel)]="city" (ngModelChange)="touch()" />
          </label>
          <label>
            Phone
            <input class="desk-input" name="phone" [(ngModel)]="phone" (ngModelChange)="touch()" />
          </label>
          <label>
            Outlet name
            <input class="desk-input" name="outletName" [(ngModel)]="outletName" (ngModelChange)="touch()" />
          </label>
        </div>
      </section>

      <section class="book-card desk-form" aria-labelledby="set-tax">
        <h2 id="set-tax">Tax and licences</h2>
        <div class="desk-grid">
          <label>
            GST number
            <span class="book-note">Optional</span>
            <input class="desk-input" name="gstNumber" [(ngModel)]="gstNumber" (ngModelChange)="touch()" placeholder="15-character GSTIN" />
          </label>
          <label>
            FSSAI number
            <span class="book-note">Optional</span>
            <input class="desk-input" name="fssaiNumber" [(ngModel)]="fssaiNumber" (ngModelChange)="touch()" placeholder="14 digits" />
          </label>
        </div>
      </section>

      <div class="book-row-actions">
        <button type="button" (click)="cancel()" [disabled]="!dirty()">Cancel</button>
        <button type="button" class="book-primary" (click)="save()" [disabled]="!canSave()">Save</button>
      </div>
    </div>
  `
})
export class RestaurantSettingsComponent implements OnInit {
  private readonly setupService = inject(RestaurantSetupService);
  private loaded: RestaurantSetup | null = null;

  tradingName = '';
  city = '';
  phone = '';
  outletName = '';
  gstNumber = '';
  fssaiNumber = '';

  readonly saving = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly savedMessage = signal<string | null>(null);
  private readonly revision = signal(0);

  async ngOnInit(): Promise<void> {
    try {
      this.apply(await this.setupService.get());
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    }
  }

  touch(): void {
    this.revision.update((value) => value + 1);
    this.savedMessage.set(null);
  }

  dirty(): boolean {
    this.revision();
    if (!this.loaded) {
      return false;
    }
    return this.tradingName !== this.loaded.tradingName
      || this.city !== (this.loaded.city ?? '')
      || this.phone !== (this.loaded.phone ?? '')
      || this.outletName !== (this.loaded.outletName ?? '')
      || this.gstNumber !== (this.loaded.gstNumber ?? '')
      || this.fssaiNumber !== (this.loaded.fssaiNumber ?? '');
  }

  canSave(): boolean {
    return this.dirty()
      && !this.saving()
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
      const saved = await this.setupService.save({
        tradingName: this.tradingName.trim(),
        city: this.city.trim(),
        phone: this.phone.trim() || null,
        outletName: this.outletName.trim(),
        gstNumber: this.gstNumber.trim() || null,
        fssaiNumber: this.fssaiNumber.trim() || null
      });
      this.apply(saved);
      this.savedMessage.set('Settings saved.');
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  private apply(setup: RestaurantSetup): void {
    this.loaded = setup;
    this.tradingName = setup.tradingName;
    this.city = setup.city ?? '';
    this.phone = setup.phone ?? '';
    this.outletName = setup.outletName ?? '';
    this.gstNumber = setup.gstNumber ?? '';
    this.fssaiNumber = setup.fssaiNumber ?? '';
    this.revision.update((value) => value + 1);
  }
}
