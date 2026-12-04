import { Component, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HospitalityService, HouseProfile } from '../../services/hospitality.service';
import { RoleService } from '../../services/role.service';
import { StaffPermissions } from '../../models/hospitality.model';
import { IconComponent } from '../shared/icon.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';
import { ToastService } from '../../services/toast.service';

const PERMISSION_LABELS: { key: keyof StaffPermissions; label: string }[] = [
  { key: 'canTakeOrders', label: 'Take orders' },
  { key: 'canSettleBills', label: 'Settle bills' },
  { key: 'canApplyDiscounts', label: 'Discounts' },
  { key: 'canCancelOrders', label: 'Cancel tickets' },
  { key: 'canViewKitchen', label: 'Kitchen pass' },
  { key: 'canToggle86Menu', label: '86 a dish' },
  { key: 'canEditMenuPrices', label: 'Edit menu' },
  { key: 'canAdjustInventory', label: 'Adjust stock' },
  { key: 'canViewReports', label: 'Reports' },
  { key: 'canManageSettings', label: 'Settings' },
  { key: 'canAccessHotelPms', label: 'Rooms' },
];

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IconComponent, RoleGuardGateComponent],
  styles: [`
    :host { display: block; min-width: 0; max-width: 100%; }
    .book-page { min-width: 0; max-width: 720px; }
    .book-card h2 { margin: 0; font-size: 1.2rem; }
    .book-card label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--ink-secondary); }
    .book-card input {
      min-height: 40px; padding: 8px 10px; border-radius: var(--radius-sm); border: 1px solid var(--border-hairline);
      background: var(--bg-surface); color: var(--ink-primary); color-scheme: light; font: inherit;
    }
    .book-card input:disabled { background: var(--bg-muted); color: var(--ink-muted); }
    .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .staff-row, .outlet-row { display: flex; justify-content: space-between; gap: 12px; padding: 10px 0; border-top: 1px solid var(--border-hairline); }
    .role-list { display: flex; flex-direction: column; gap: 12px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chips span { min-height: 28px; padding: 4px 8px; border-radius: 999px; border: 1px solid var(--border-hairline); background: var(--bg-canvas); font-size: 12px; }
    .save-bar { display: flex; justify-content: space-between; gap: 12px; align-items: center; flex-wrap: wrap; }
    .danger { border-color: #E7C1C1; background: #F8E8E8; }
    .book-card > button {
      min-height: 44px; padding: 0 12px; border: 0; border-radius: var(--radius-sm);
      background: #7F1D1D; color: #fff; font: inherit; font-weight: 650; cursor: pointer;
    }
    .book-row-actions button { min-height: 44px; }
    @media (max-width: 640px) {
      .fields { grid-template-columns: 1fr; }
      .outlet-row, .staff-row { flex-direction: column; align-items: flex-start; }
    }
  `],
  template: `
    @if (!roleService.isManager()) {
      <app-role-guard-gate requiredRole="General Manager"></app-role-guard-gate>
    } @else {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">{{ dirty() ? 'Unsaved changes' : 'Saved' }}</p>
            <h1 class="book-title">Settings</h1>
          </div>
          <div class="book-row-actions">
            <a routerLink="/setup" class="book-primary" style="display: inline-flex; align-items: center; gap: 6px; text-decoration: none;">
              <app-icon name="sliders" [size]="15"></app-icon>
              <span>Open Full Setup Hub →</span>
            </a>
          </div>
        </header>

        <section class="book-card" aria-labelledby="set-outlet">
          <h2 id="set-outlet">Outlet</h2>
          <div class="fields">
            <label>Trading name<input [(ngModel)]="brandName" name="brand" (ngModelChange)="touch()" /></label>
            <label>Legal entity<input [(ngModel)]="legalEntity" name="legal" (ngModelChange)="touch()" /></label>
            <label>Currency<input value="INR (₹)" disabled /></label>
          </div>
          @for (outlet of hospitality.outlets(); track outlet.id) {
            <div class="outlet-row">
              <div>
                <strong>{{ outlet.name }}</strong>
                <p class="book-muted">{{ outlet.location }} · {{ outlet.phone }}</p>
              </div>
              <p class="tabular">{{ outlet.tablesCount }} tables · {{ outlet.staffCount }} staff · Active</p>
            </div>
          }
        </section>

        <section class="book-card" aria-labelledby="set-tax">
          <h2 id="set-tax">Tax and GST</h2>
          <div class="fields">
            <label>GSTIN<input [(ngModel)]="gstin" name="gstin" class="tabular" (ngModelChange)="touch()" /></label>
            <label>Dining GST percent<input type="number" min="0" max="28" [(ngModel)]="gstPercent" name="gst" (ngModelChange)="touch()" /></label>
          </div>
          <p class="book-muted">The register splits this rate into CGST and SGST.</p>
        </section>

        <section class="book-card" aria-labelledby="set-service">
          <h2 id="set-service">Service charge</h2>
          <label>Dine-in percent<input type="number" min="0" max="20" [(ngModel)]="serviceChargePercent" name="service" (ngModelChange)="touch()" /></label>
          <p class="book-muted">Applied on the register when the captain leaves the service-charge box ticked.</p>
        </section>

        <section class="book-card" aria-labelledby="set-print">
          <h2 id="set-print">Printers</h2>
          <p class="book-muted">ESC/POS test for the bill printer and the kitchen pass.</p>
          <div class="book-row-actions">
            <button type="button" (click)="testPrintReceipt()"><app-icon name="printer" [size]="14"></app-icon> Test bill printer</button>
            <button type="button" (click)="testPrintKot()"><app-icon name="printer" [size]="14"></app-icon> Test kitchen printer</button>
          </div>
        </section>

        <section class="book-card" aria-labelledby="set-staff">
          <h2 id="set-staff">Staff and PINs</h2>
          @for (person of roleService.allStaff(); track person.id) {
            <div class="staff-row">
              <div>
                <strong>{{ person.name }}</strong>
                <p class="book-muted">{{ person.title }}</p>
              </div>
              <p class="tabular">{{ person.role }} · PIN {{ person.pin }}</p>
            </div>
          }
        </section>

        <section class="book-card" aria-labelledby="set-roles">
          <h2 id="set-roles">Roles</h2>
          <div class="role-list">
            @for (person of roleService.allStaff(); track person.id) {
              <div>
                <strong>{{ person.role }}</strong>
                <div class="chips">
                  @for (permit of permits(person.permissions); track permit) {
                    <span>{{ permit }}</span>
                  }
                </div>
              </div>
            }
          </div>
        </section>

        <div class="save-bar">
          <p class="book-muted">{{ dirty() ? 'Save writes the outlet, GST, and service charge. Cancel puts the last saved values back.' : 'Nothing waiting to save.' }}</p>
          <div class="book-row-actions">
            <button type="button" (click)="cancel()" [disabled]="!dirty()">Cancel</button>
            <button type="button" class="book-primary" (click)="save()" [disabled]="!dirty()">Save</button>
          </div>
        </div>

        <section class="book-card danger" aria-labelledby="set-reset">
          <h2 id="set-reset">Reset the demonstration</h2>
          <p>Puts orders, tables, stock, guests, coupons, rooms, and these settings back to the opening book.</p>
          <button type="button" (click)="resetDemo()">Reset all demo data</button>
        </section>
      </div>
    }
  `,
})
export class SettingsComponent {
  brandName = '';
  legalEntity = '';
  gstin = '';
  gstPercent = 5;
  serviceChargePercent = 5;
  private revision = signal(0);

  readonly dirty = computed(() => {
    this.revision();
    const saved = this.hospitality.houseProfile();
    return this.brandName !== saved.brandName || this.legalEntity !== saved.legalEntity || this.gstin !== saved.gstin || Number(this.gstPercent) !== saved.gstPercent || Number(this.serviceChargePercent) !== saved.serviceChargePercent;
  });

  constructor(
    public hospitality: HospitalityService,
    public roleService: RoleService,
    private toast: ToastService
  ) {
    this.copyFrom(this.hospitality.houseProfile());
  }

  touch() {
    this.revision.update((value) => value + 1);
  }

  save() {
    const ok = this.hospitality.saveHouseProfile({
      brandName: this.brandName,
      legalEntity: this.legalEntity,
      gstin: this.gstin,
      gstPercent: Number(this.gstPercent),
      serviceChargePercent: Number(this.serviceChargePercent),
    });
    if (ok) this.copyFrom(this.hospitality.houseProfile());
  }

  cancel() {
    this.copyFrom(this.hospitality.houseProfile());
  }

  permits(permissions: StaffPermissions): string[] {
    return PERMISSION_LABELS.filter((item) => permissions[item.key]).map((item) => item.label);
  }

  testPrintReceipt() {
    this.toast.success('Thermal Print Sent', 'ESC/POS test receipt transmitted to Front Desk Printer.');
  }

  testPrintKot() {
    this.toast.success('Kitchen Ticket Printed', 'KOT #01 transmitted to Tandoor/Curry Kitchen station.');
  }

  resetDemo() {
    if (confirm('Are you sure you want to reset all mock data to the default demonstration state?')) {
      this.hospitality.resetAllDemoData();
      this.copyFrom(this.hospitality.houseProfile());
    }
  }

  private copyFrom(profile: HouseProfile) {
    this.brandName = profile.brandName;
    this.legalEntity = profile.legalEntity;
    this.gstin = profile.gstin;
    this.gstPercent = profile.gstPercent;
    this.serviceChargePercent = profile.serviceChargePercent;
    this.touch();
  }
}
