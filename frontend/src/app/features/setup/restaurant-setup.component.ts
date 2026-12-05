import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { TenantService } from '../../core/tenant/tenant.service';

@Component({
  selector: 'app-restaurant-setup',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="book-page">
      <section class="desk-panel">
        <p class="book-kicker">One-time setup</p>
        <h1 class="book-title">Open your restaurant</h1>
        <p class="book-note">Trading name, city, and outlet are required. GST and FSSAI can wait.</p>

        @if (errorMessage()) {
          <div class="desk-alert auth-alert is-error" role="alert">{{ errorMessage() }}</div>
        }

        <form class="desk-form" (ngSubmit)="save()">
          <div class="desk-grid">
            <label>
              Trading name
              <input class="desk-input" name="tradingName" [(ngModel)]="tradingName" required />
            </label>
            <label>
              City
              <input class="desk-input" name="city" [(ngModel)]="city" required />
            </label>
            <label>
              Phone
              <input class="desk-input" name="phone" [(ngModel)]="phone" />
            </label>
            <label>
              Outlet name
              <input class="desk-input" name="outletName" [(ngModel)]="outletName" required />
            </label>
            <label>
              GST number
              <span class="book-note">Optional</span>
              <input class="desk-input" name="gstNumber" [(ngModel)]="gstNumber" placeholder="15-character GSTIN" />
            </label>
            <label>
              FSSAI number
              <span class="book-note">Optional</span>
              <input class="desk-input" name="fssaiNumber" [(ngModel)]="fssaiNumber" placeholder="14 digits" />
            </label>
          </div>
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
  city = '';
  phone = '';
  outletName = '';
  gstNumber = '';
  fssaiNumber = '';

  readonly saving = signal(false);
  readonly errorMessage = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    this.tradingName = this.tenantService.activeTenant()?.name ?? '';
    try {
      const setup = await this.setupService.get();
      this.tradingName = setup.tradingName || this.tradingName;
      this.city = setup.city ?? '';
      this.phone = setup.phone ?? '';
      this.outletName = setup.outletName ?? '';
      this.gstNumber = setup.gstNumber ?? '';
      this.fssaiNumber = setup.fssaiNumber ?? '';
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    }
  }

  canSave(): boolean {
    return !this.saving()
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
      await this.setupService.save({
        tradingName: this.tradingName.trim(),
        city: this.city.trim(),
        phone: this.phone.trim() || null,
        outletName: this.outletName.trim(),
        gstNumber: this.gstNumber.trim() || null,
        fssaiNumber: this.fssaiNumber.trim() || null
      });
      await this.router.navigateByUrl('/');
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
