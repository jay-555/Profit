import { Component, effect, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { StaffPermissions, UserRole } from '../../models/hospitality.model';
import { KotRoutingRule } from '../../models/setup-config.model';
import { HospitalityService } from '../../services/hospitality.service';
import { RoleService } from '../../services/role.service';
import { SetupConfigService } from '../../services/setup-config.service';
import { ToastService } from '../../services/toast.service';

const PERM_ITEMS: { key: keyof StaffPermissions; label: string }[] = [
  { key: 'canTakeOrders', label: 'Take Orders / KOT' },
  { key: 'canSettleBills', label: 'Settle Bills' },
  { key: 'canApplyDiscounts', label: 'Apply Discounts' },
  { key: 'canCancelOrders', label: 'Cancel / Void Orders' },
  { key: 'canViewKitchen', label: 'KDS Kitchen Pass' },
  { key: 'canToggle86Menu', label: '86 Sold-Out Items' },
  { key: 'canEditMenuPrices', label: 'Edit Menu Prices' },
  { key: 'canAdjustInventory', label: 'Adjust Inventory' },
  { key: 'canViewReports', label: 'Reports & X-Report' },
  { key: 'canManageSettings', label: 'Setup & Settings' },
  { key: 'canAccessHotelPms', label: 'Hotel PMS Rooms' },
];

@Component({
  selector: 'app-setup-printers-roles',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="setup-main">
      <!-- Printers & Hardware -->
      <section class="setup-card" aria-labelledby="setup-prn-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-prn-title">Thermal Printers & KOT Station Routing</h2>
            <p>Map each kitchen pass station to its primary thermal printer and a failover backup printer.</p>
          </div>
          <button type="button" class="setup-btn setup-btn-primary" (click)="setup.saveKotRouting(kotRouting)">Save KOT Routing</button>
        </div>

        <div class="setup-grid-2">
          @for (prn of hospitality.printers(); track prn.id) {
            <div class="setup-row">
              <div>
                <strong>{{ prn.name }}</strong>
                <p class="book-muted tabular" style="margin: 3px 0 0;">{{ prn.address }}</p>
              </div>
              <button type="button" class="setup-btn" (click)="testPrinter(prn.name)">Test Print</button>
            </div>
          }
        </div>

        <div class="setup-row" style="background: var(--bg-canvas);">
          <div class="setup-grid-2" style="flex: 1 1 360px;">
            <label class="setup-field">Printer Name<input class="setup-input" [(ngModel)]="printerName" placeholder="e.g. Pastry Pass 80mm" /></label>
            <label class="setup-field">IP / Port Address<input class="setup-input tabular" [(ngModel)]="printerAddr" placeholder="192.168.1.48:9100" /></label>
          </div>
          <button type="button" class="setup-btn setup-btn-primary" (click)="addPrinter()">+ Add Printer</button>
        </div>

        <!-- Station Routing Matrix -->
        <div class="setup-grid-2">
          @for (rule of kotRouting; track rule.station) {
            <div class="setup-row" style="flex-direction: column; align-items: stretch;">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <strong>{{ rule.station }} Station</strong>
                <span class="setup-pill tabular">{{ rule.copies }} copy</span>
              </div>
              <div class="setup-grid-2">
                <label class="setup-field">Primary Printer
                  <select class="setup-select" [(ngModel)]="rule.primaryPrinterId">
                    @for (prn of hospitality.printers(); track prn.id) {
                      <option [value]="prn.id">{{ prn.name }}</option>
                    }
                  </select>
                </label>
                <label class="setup-field">Failover Backup
                  <select class="setup-select" [(ngModel)]="rule.backupPrinterId">
                    @for (prn of hospitality.printers(); track prn.id) {
                      <option [value]="prn.id">{{ prn.name }}</option>
                    }
                  </select>
                </label>
              </div>
              <div style="display: flex; flex-wrap: wrap; gap: 12px;">
                <label class="setup-toggle"><input type="checkbox" [(ngModel)]="rule.routeOnlineOrders" /> Route Swiggy/Zomato KOT</label>
                <label class="setup-toggle"><input type="checkbox" [(ngModel)]="rule.printOnBump" /> Print runner slip on bump</label>
              </div>
            </div>
          }
        </div>
      </section>

      <!-- Staff Directory + Role Permission Matrix -->
      <section class="setup-card" aria-labelledby="setup-staff-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-staff-title">Staff Terminal PINs & Role Permissions</h2>
            <p>Add floor captains, cashiers, or chefs and toggle granular permissions per role.</p>
          </div>
          <span class="setup-pill tabular">
            Active Seats: {{ activeStaffCount() }} / {{ hospitality.staffSeatCap() ?? 'Unlimited' }}
          </span>
        </div>

        <div class="setup-grid-2">
          @for (person of roleService.allStaff(); track person.id) {
            <div class="setup-row" [style.opacity]="person.active ? '1' : '0.6'">
              <div>
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                  <strong>{{ person.name }}</strong>
                  <span class="setup-pill is-accent">{{ person.role | uppercase }}</span>
                  <span class="setup-pill tabular">PIN {{ person.pin }}</span>
                </div>
                <p class="book-muted" style="margin: 4px 0 0;">{{ person.title }}</p>
              </div>
              <button
                type="button"
                class="setup-btn"
                (click)="toggleStaffActive(person.id, person.active)"
              >
                {{ person.active ? 'Deactivate' : 'Reactivate' }}
              </button>
            </div>
          }
        </div>

        <div class="setup-row" style="background: var(--bg-canvas);">
          <div class="setup-grid-3" style="flex: 1 1 420px;">
            <label class="setup-field">Staff Name<input class="setup-input" [(ngModel)]="staffName" placeholder="e.g. Arjun Meena" /></label>
            <label class="setup-field">Role
              <select class="setup-select" [(ngModel)]="staffRole">
                <option value="waiter">Waiter / Captain</option>
                <option value="cashier">Cashier</option>
                <option value="chef">Chef (KDS)</option>
                <option value="manager">Manager</option>
              </select>
            </label>
            <label class="setup-field">4-Digit PIN<input class="setup-input tabular" maxlength="4" [(ngModel)]="staffPin" placeholder="4567" /></label>
          </div>
          <button type="button" class="setup-btn setup-btn-primary" (click)="addStaffMember()">+ Add Staff</button>
        </div>

        <!-- Interactive Role Matrix -->
        <div style="padding-top: 8px; border-top: 1px solid var(--border-hairline);">
          <strong style="display: block; margin-bottom: 10px;">Interactive Role Permission Matrix</strong>
          <div class="setup-grid-2">
            @for (role of rolesList; track role) {
              @let sample = sampleForRole(role);
              <div class="setup-row" style="flex-direction: column; align-items: stretch;">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <strong>{{ role | titlecase }} Role</strong>
                  <span class="setup-pill">Click to toggle</span>
                </div>
                <div class="setup-chips">
                  @for (perm of permItems; track perm.key) {
                    @let enabled = sample ? sample.permissions[perm.key] : false;
                    <button
                      type="button"
                      class="setup-chip-btn"
                      [class.is-active]="enabled"
                      (click)="roleService.toggleRolePermission(role, perm.key)"
                    >
                      {{ enabled ? '✓ ' : '' }}{{ perm.label }}
                    </button>
                  }
                </div>
              </div>
            }
          </div>
        </div>
      </section>
    </div>
  `,
})
export class SetupPrintersRolesComponent {
  readonly hospitality = inject(HospitalityService);
  readonly roleService = inject(RoleService);
  readonly setup = inject(SetupConfigService);
  private readonly toast = inject(ToastService);

  readonly permItems = PERM_ITEMS;
  readonly rolesList: UserRole[] = ['manager', 'cashier', 'chef', 'waiter'];

  kotRouting: KotRoutingRule[] = [];
  printerName = '';
  printerAddr = '';

  staffName = '';
  staffRole: UserRole = 'waiter';
  staffPin = '';

  constructor() {
    effect(() => {
      this.kotRouting = this.setup.currentBundle().kotRouting.map((r) => ({ ...r }));
    });
  }

  activeStaffCount(): number {
    return this.roleService.allStaff().filter((u) => u.active !== false).length;
  }

  sampleForRole(role: UserRole) {
    return this.roleService.allStaff().find((u) => u.role === role);
  }

  testPrinter(name: string) {
    this.toast.success('Test Slip Transmitted', `ESC/POS test ticket sent to ${name}.`);
  }

  addPrinter() {
    if (this.hospitality.savePrinter({ name: this.printerName, address: this.printerAddr })) {
      this.printerName = '';
      this.printerAddr = '';
      this.hospitality.markSetupStep('printers', 'done');
    }
  }

  addStaffMember() {
    if (this.roleService.addStaff({ name: this.staffName, role: this.staffRole, pin: this.staffPin })) {
      this.staffName = '';
      this.staffPin = '';
      this.hospitality.markSetupStep('staff', 'done');
    }
  }

  toggleStaffActive(id: string, currentlyActive: boolean) {
    this.roleService.updateStaff(id, { active: !currentlyActive });
  }
}
