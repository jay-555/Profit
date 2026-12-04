import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { HospitalityService } from '../../services/hospitality.service';
import { EntitlementsService } from '../../services/entitlements.service';
import { RoleService } from '../../services/role.service';
import { TableItem, TableStatus } from '../../models/hospitality.model';
import { IconComponent } from '../shared/icon.component';
import { LockedFeatureComponent } from '../shared/locked-feature.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-tables',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent, LockedFeatureComponent, RoleGuardGateComponent],
  template: `
    @if (entitlements.moduleAccess('tables') === 'role') {
      <app-role-guard-gate requiredRole="Floor"></app-role-guard-gate>
    } @else if (entitlements.moduleAccess('tables') === 'locked') {
      <app-locked-feature featureTitle="Floor and tables" planRequirement="Starter" description="The floor plan is not on this plan. Tables already on the book stay stored."></app-locked-feature>
    } @else if (entitlements.moduleAccess('tables') === 'hidden') {
      <p class="floor-kicker">Tables are off for this house.</p>
    } @else {
    <div class="floor-page">
      <header class="floor-bar">
        <div>
          <p class="floor-kicker">{{ roleService.currentUser().role }} · {{ occupiedCount() }} seated of {{ hospitality.tables().length }}</p>
          <h1 class="floor-title">Floor</h1>
        </div>
        <div class="floor-actions">
          <button type="button" (click)="openReservation()">Reserve a table</button>
          <button type="button" (click)="openTransfer()">Transfer</button>
        </div>
      </header>

      <div class="floor-zones" role="tablist" aria-label="Dining zone">
        @for (zone of zones(); track zone) {
          <button type="button" role="tab" [attr.aria-selected]="selectedZone() === zone" [class.is-active]="selectedZone() === zone" (click)="selectedZone.set(zone)">
            {{ zone }}
          </button>
        }
      </div>

      <div class="floor-legend">
        @for (status of statusList; track status) {
          <span class="floor-chip" [attr.data-status]="status">
            <app-icon [name]="statusIcon(status)" [size]="14"></app-icon>
            {{ statusLabel(status) }}
            <strong class="tabular">{{ countFor(status) }}</strong>
          </span>
        }
      </div>

      <div class="floor-grid">
        @for (table of filteredTables(); track table.id) {
          <button type="button" class="floor-tile" [attr.data-status]="table.status" [attr.aria-label]="table.tableNumber + ' ' + statusLabel(table.status)" (click)="selectTable(table)">
            <span class="floor-tile-status">
              <app-icon [name]="statusIcon(table.status)" [size]="14"></app-icon>
              {{ statusLabel(table.status) }}
            </span>
            <span class="floor-tile-no tabular">{{ table.tableNumber }}</span>
            <span class="floor-tile-meta">{{ table.capacity }} seats · {{ table.zone }}</span>
            @if (table.reservedFor) {
              <span class="floor-tile-guest">{{ table.reservedFor.guestName }}</span>
            }
          </button>
        }
      </div>

      @if (selectedTable(); as table) {
        <div class="floor-scrim" (click)="selectedTable.set(null)">
          <aside id="floor-drawer" class="floor-drawer" role="dialog" aria-modal="true" [attr.aria-label]="table.tableNumber" (click)="$event.stopPropagation()">
            <header>
              <div>
                <p class="floor-kicker">{{ table.zone }}</p>
                <h2 class="tabular">{{ table.tableNumber }}</h2>
                <p class="floor-chip" [attr.data-status]="table.status">
                  <app-icon [name]="statusIcon(table.status)" [size]="14"></app-icon>
                  {{ statusLabel(table.status) }}
                </p>
              </div>
              <button type="button" (click)="selectedTable.set(null)" aria-label="Close table">
                <app-icon name="x" [size]="16"></app-icon>
              </button>
            </header>
            <p>{{ table.capacity }} seats</p>
            <div class="floor-status-set" role="group" aria-label="Set table status">
              @for (status of statusList; track status) {
                <button type="button" [class.is-active]="table.status === status" (click)="updateStatus(status)">
                  <app-icon [name]="statusIcon(status)" [size]="14"></app-icon>
                  {{ statusLabel(status) }}
                </button>
              }
            </div>
            <button type="button" class="floor-primary" (click)="openPosForTable()">Open in POS</button>
          </aside>
        </div>
      }

      @if (showReservationModal()) {
        <div class="floor-scrim" (click)="showReservationModal.set(false)">
          <div id="floor-reserve" class="floor-dialog" role="dialog" aria-modal="true" aria-labelledby="floor-reserve-title" (click)="$event.stopPropagation()">
            <header>
              <h2 id="floor-reserve-title">Reserve a table</h2>
              <button type="button" (click)="showReservationModal.set(false)" aria-label="Close reservation">
                <app-icon name="x" [size]="16"></app-icon>
              </button>
            </header>
            <label>Guest<input [(ngModel)]="resGuestName" /></label>
            <label>Phone<input [(ngModel)]="resPhone" /></label>
            <label>Table
              <select [(ngModel)]="resTableNumber">
                @for (table of hospitality.tables(); track table.id) {
                  <option [value]="table.tableNumber">{{ table.tableNumber }} · {{ table.zone }}</option>
                }
              </select>
            </label>
            <div class="floor-pair">
              <label>Time<input [(ngModel)]="resTime" /></label>
              <label>Party<input type="number" [(ngModel)]="resPartySize" /></label>
            </div>
            <div class="floor-dialog-actions">
              <button type="button" (click)="showReservationModal.set(false)">Cancel</button>
              <button type="button" class="floor-primary" (click)="confirmReservation()">Confirm</button>
            </div>
          </div>
        </div>
      }

      @if (showTransferModal()) {
        <div class="floor-scrim" (click)="showTransferModal.set(false)">
          <div id="floor-transfer" class="floor-dialog" role="dialog" aria-modal="true" aria-labelledby="floor-transfer-title" (click)="$event.stopPropagation()">
            <header>
              <h2 id="floor-transfer-title">Transfer a table</h2>
              <button type="button" (click)="showTransferModal.set(false)" aria-label="Close transfer">
                <app-icon name="x" [size]="16"></app-icon>
              </button>
            </header>
            <label>From
              <select [(ngModel)]="transferSource">
                @for (table of occupiedTablesList(); track table.id) {
                  <option [value]="table.tableNumber">{{ table.tableNumber }} · {{ statusLabel(table.status) }}</option>
                }
              </select>
            </label>
            <label>To
              <select [(ngModel)]="transferTarget">
                @for (table of availableTablesList(); track table.id) {
                  <option [value]="table.tableNumber">{{ table.tableNumber }} · {{ table.capacity }} seats · {{ table.zone }}</option>
                }
              </select>
            </label>
            <div class="floor-dialog-actions">
              <button type="button" (click)="showTransferModal.set(false)">Cancel</button>
              <button type="button" class="floor-primary" (click)="executeTableTransfer()">Transfer now</button>
            </div>
          </div>
        </div>
      }
    </div>
    }
  `,
})
export class TablesComponent {
  hospitality = inject(HospitalityService);
  entitlements = inject(EntitlementsService);
  roleService = inject(RoleService);
  private toast = inject(ToastService);
  private router = inject(Router);

  selectedZone = signal<string>('All Zones');
  selectedTable = signal<TableItem | null>(null);
  showReservationModal = signal(false);
  showTransferModal = signal(false);

  resGuestName = 'Dr. Vivek Soni';
  resPhone = '+91 98290 66778';
  resTableNumber = 'T-05';
  resTime = '08:00 PM';
  resPartySize = 4;
  transferSource = 'T-03';
  transferTarget = 'T-01';

  readonly zones = computed(() => {
    const seen: string[] = [];
    for (const table of this.hospitality.tables()) {
      if (table.zone && !seen.includes(table.zone)) seen.push(table.zone);
    }
    return ['All Zones', ...seen];
  });
  readonly statusList: TableStatus[] = ['available', 'occupied', 'reserved', 'billing'];

  readonly filteredTables = computed(() => {
    const zone = this.selectedZone();
    if (zone === 'All Zones') return this.hospitality.tables();
    return this.hospitality.tables().filter((table) => table.zone === zone);
  });

  readonly occupiedCount = computed(() => this.hospitality.tables().filter((table) => table.status === 'occupied').length);

  readonly occupiedTablesList = computed(() => this.hospitality.tables().filter((table) => table.status === 'occupied' || table.status === 'billing'));
  readonly availableTablesList = computed(() => this.hospitality.tables().filter((table) => table.status === 'available'));

  statusLabel(status: TableStatus): string {
    if (status === 'available') return 'Free';
    if (status === 'occupied') return 'Occupied';
    if (status === 'reserved') return 'Reserved';
    return 'Billing';
  }

  statusIcon(status: TableStatus): string {
    if (status === 'available') return 'check';
    if (status === 'occupied') return 'users';
    if (status === 'reserved') return 'calendar';
    return 'billing';
  }

  countFor(status: TableStatus): number {
    return this.hospitality.tables().filter((table) => table.status === status).length;
  }

  selectTable(table: TableItem) {
    this.selectedTable.set(table);
    setTimeout(() => document.querySelector<HTMLElement>('#floor-drawer button')?.focus(), 50);
  }

  updateStatus(status: TableStatus) {
    const table = this.selectedTable();
    if (!table) return;
    this.hospitality.updateTableStatus(table.tableNumber, status);
    this.selectedTable.set({ ...table, status });
    this.toast.success('Table Status Updated', `${table.tableNumber} is now marked ${status.toUpperCase()}`);
  }

  openPosForTable() {
    const table = this.selectedTable();
    if (!table) return;
    this.hospitality.posSelectedTable.set(table.tableNumber);
    this.selectedTable.set(null);
    this.router.navigate(['/pos']);
  }

  openReservation() {
    this.showReservationModal.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('#floor-reserve input')?.focus(), 50);
  }

  confirmReservation() {
    this.hospitality.updateTableStatus(this.resTableNumber, 'reserved');
    this.toast.success('Reservation Confirmed', `Table ${this.resTableNumber} booked for ${this.resGuestName} at ${this.resTime}`);
    this.showReservationModal.set(false);
  }

  openTransfer() {
    this.showTransferModal.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('#floor-transfer select')?.focus(), 50);
  }

  executeTableTransfer() {
    this.hospitality.transferTable(this.transferSource, this.transferTarget);
    this.showTransferModal.set(false);
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent) {
    if (event.key === 'Tab') {
      if (this.showReservationModal()) this.trap(event, 'floor-reserve');
      else if (this.showTransferModal()) this.trap(event, 'floor-transfer');
      return;
    }
    if (event.key !== 'Escape') return;
    if (this.showReservationModal()) this.showReservationModal.set(false);
    else if (this.showTransferModal()) this.showTransferModal.set(false);
    else if (this.selectedTable()) this.selectedTable.set(null);
  }

  private trap(event: KeyboardEvent, rootId: string) {
    const root = document.getElementById(rootId);
    if (!root) return;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea')).filter(
      (node) => !node.hasAttribute('disabled') && node.tabIndex !== -1
    );
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (!active || !root.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
