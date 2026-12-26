import { Component, computed, effect, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ReservationPolicy, TableTypeId, TableTypeRule } from '../../models/setup-config.model';
import { HospitalityService } from '../../services/hospitality.service';
import { SetupConfigService } from '../../services/setup-config.service';

@Component({
  selector: 'app-setup-tables',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="setup-main">
      <!-- Floor-Wise Zones & Quick Table Generator -->
      <section class="setup-card" aria-labelledby="setup-zones-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-zones-title">Floor-Wise Zones & Dining Areas</h2>
            <p>Configure distinct dining floors (Dine-in, Rooftop, VIP, Bar Counter, Family, Private Rooms) and zone-level service charge overrides.</p>
          </div>
          <span class="setup-pill tabular">{{ hospitality.tables().length }} Live Tables on Floor</span>
        </div>

        <div class="setup-grid-2">
          @for (zone of setup.currentBundle().zones; track zone.id) {
            <div class="setup-row" [style.opacity]="zone.active ? '1' : '0.6'">
              <div style="min-width: 0; flex: 1 1 180px;">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                  <strong>{{ zone.name }}</strong>
                  <span class="setup-pill tabular">{{ zone.prefix }}-xx</span>
                  <span class="setup-pill is-accent">{{ zone.defaultType }}</span>
                </div>
                <p class="book-muted" style="margin: 4px 0 0;">
                  {{ zone.floorLevel }} · {{ zone.seatingCapacity }} max covers
                  · {{ zone.smokingAllowed ? 'Smoking zone' : 'Non-smoking' }}
                  @if (zone.serviceChargeOverride !== null && zone.serviceChargeOverride !== undefined) {
                    · SC {{ zone.serviceChargeOverride }}%
                  }
                </p>
              </div>
              <button type="button" class="setup-btn" (click)="setup.toggleZone(zone.id)">
                {{ zone.active ? 'Active' : 'Disabled' }}
              </button>
            </div>
          }
        </div>

        <!-- Add Zone + Generate Live Tables -->
        <div class="setup-grid-2" style="padding-top: 8px; border-top: 1px solid var(--border-hairline);">
          <div class="setup-card" style="background: var(--bg-canvas);">
            <strong style="font-size: 13px;">Add Floor Zone</strong>
            <div class="setup-grid-2">
              <label class="setup-field">Zone Name<input class="setup-input" [(ngModel)]="newZoneName" placeholder="e.g. Poolside Deck" /></label>
              <label class="setup-field">Floor Level<input class="setup-input" [(ngModel)]="newZoneFloor" placeholder="e.g. Level 2" /></label>
              <label class="setup-field">Prefix<input class="setup-input tabular" [(ngModel)]="newZonePrefix" maxlength="3" placeholder="P" /></label>
              <label class="setup-field">Default Table Type
                <select class="setup-select" [(ngModel)]="newZoneType">
                  <option value="dine-in">Dine-in</option>
                  <option value="vip">VIP</option>
                  <option value="outdoor">Outdoor</option>
                  <option value="family">Family</option>
                  <option value="bar-counter">Bar Counter</option>
                  <option value="private-room">Private Room</option>
                </select>
              </label>
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
              <label class="setup-toggle"><input type="checkbox" [(ngModel)]="newZoneSmoking" /> Smoking permitted</label>
              <button type="button" class="setup-btn setup-btn-primary" (click)="createZone()">+ Add Zone</button>
            </div>
          </div>

          <div class="setup-card" style="background: var(--bg-canvas);">
            <strong style="font-size: 13px;">Batch Add Live Tables to Floor Plan</strong>
            <p class="book-muted" style="margin: 0;">Immediately provisions numbered tables into the live Floor & POS screens.</p>
            <div class="setup-grid-3">
              <label class="setup-field">Zone
                <select class="setup-select" [(ngModel)]="genZone">
                  @for (z of setup.currentBundle().zones; track z.id) {
                    <option [value]="z.name">{{ z.name }}</option>
                  }
                </select>
              </label>
              <label class="setup-field">Count<input type="number" min="1" max="20" class="setup-input tabular" [(ngModel)]="genCount" /></label>
              <label class="setup-field">Seats / Table<input type="number" min="1" max="16" class="setup-input tabular" [(ngModel)]="genSeats" /></label>
            </div>
            <div style="display: flex; justify-content: flex-end;">
              <button type="button" class="setup-btn setup-btn-primary" (click)="provisionTables()">Generate Tables</button>
            </div>
          </div>
        </div>
      </section>

      <!-- Table Types & Capacity Rules -->
      <section class="setup-card" aria-labelledby="setup-types-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-types-title">Table Types, Cover Limits & Turn Targets</h2>
            <p>Define minimum/maximum party sizes, minimum spend (for VIP/Private Rooms), and expected dining duration.</p>
          </div>
          <button type="button" class="setup-btn setup-btn-primary" (click)="setup.saveTableTypeRules(typeRules)">Save Type Rules</button>
        </div>

        <div class="setup-grid-2">
          @for (rule of typeRules; track rule.type) {
            <div class="setup-row" style="flex-direction: column; align-items: stretch;">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                <strong>{{ rule.label }}</strong>
                <label class="setup-toggle" style="min-height: 28px;"><input type="checkbox" [(ngModel)]="rule.reservable" /> Online Reservable</label>
              </div>
              <div class="setup-grid-3">
                <label class="setup-field">Min Covers<input type="number" min="1" class="setup-input tabular" [(ngModel)]="rule.minCovers" /></label>
                <label class="setup-field">Max Covers<input type="number" min="1" class="setup-input tabular" [(ngModel)]="rule.maxCovers" /></label>
                <label class="setup-field">Turn Target (m)<input type="number" min="15" class="setup-input tabular" [(ngModel)]="rule.turnTargetMinutes" /></label>
              </div>
              <label class="setup-field">Min Spend (₹)<input type="number" min="0" step="100" class="setup-input tabular" [(ngModel)]="rule.minSpend" /></label>
            </div>
          }
        </div>
      </section>

      <!-- Table Merging & Splitting Groups + Reservations -->
      <section class="setup-card" aria-labelledby="setup-merge-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-merge-title">Table Merging, Bill Splitting & Reservation Rules</h2>
            <p>Pre-approve combinable table pairs for large groups and enforce no-show grace windows.</p>
          </div>
        </div>

        <div class="setup-grid-2">
          <div style="display: flex; flex-direction: column; gap: 10px;">
            <strong style="font-size: 13px;">Approved Merge & Split Combinations</strong>
            @for (grp of setup.currentBundle().mergeGroups; track grp.id) {
              <div class="setup-row">
                <div>
                  <strong>{{ grp.name }}</strong>
                  <p class="book-muted" style="margin: 3px 0 0;">
                    {{ grp.zone }} · Tables: <span class="tabular">{{ grp.tableNumbers.join(' + ') }}</span> ({{ grp.combinedCapacity }} covers)
                    · {{ grp.allowSplitOrders ? 'Split bills allowed' : 'Single master bill' }}
                  </p>
                </div>
                <button type="button" class="setup-btn setup-btn-danger" (click)="setup.removeMergeGroup(grp.id)">Remove</button>
              </div>
            }

            <div class="setup-row" style="background: var(--bg-canvas); flex-direction: column; align-items: stretch;">
              <strong style="font-size: 12.5px;">New Merge Pair</strong>
              <div class="setup-grid-2">
                <label class="setup-field">Group Label<input class="setup-input" [(ngModel)]="mergeName" placeholder="e.g. Courtyard Party 10" /></label>
                <label class="setup-field">Tables (comma-separated)<input class="setup-input tabular" [(ngModel)]="mergeTables" placeholder="C-01, C-02" /></label>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                <label class="setup-toggle"><input type="checkbox" [(ngModel)]="mergeAllowSplit" /> Allow split orders/bills</label>
                <button type="button" class="setup-btn setup-btn-primary" (click)="addMergeGroup()">+ Save Merge Pair</button>
              </div>
            </div>
          </div>

          <!-- Reservation Policy -->
          <div class="setup-card" style="background: var(--bg-canvas);">
            <strong style="font-size: 13px;">Reservation & Seating Policy</strong>
            <label class="setup-toggle"><input type="checkbox" [(ngModel)]="resPolicy.enabled" /> Accept advance table bookings</label>
            <div class="setup-grid-2">
              <label class="setup-field">Hold Grace (mins)<input type="number" class="setup-input tabular" [(ngModel)]="resPolicy.holdGraceMinutes" /></label>
              <label class="setup-field">Turn Buffer (mins)<input type="number" class="setup-input tabular" [(ngModel)]="resPolicy.bufferBetweenTurnsMinutes" /></label>
              <label class="setup-field">Deposit Above (covers)<input type="number" class="setup-input tabular" [(ngModel)]="resPolicy.requireDepositAboveCovers" /></label>
              <label class="setup-field">Deposit / Guest (₹)<input type="number" class="setup-input tabular" [(ngModel)]="resPolicy.depositPerGuest" /></label>
            </div>
            <label class="setup-toggle"><input type="checkbox" [(ngModel)]="resPolicy.autoReleaseNoShow" /> Auto-release no-show tables after grace window</label>
            <div style="display: flex; justify-content: flex-end;">
              <button type="button" class="setup-btn setup-btn-primary" (click)="setup.saveReservationPolicy(resPolicy)">Save Reservation Policy</button>
            </div>
          </div>
        </div>
      </section>
    </div>
  `,
})
export class SetupTablesComponent {
  readonly hospitality = inject(HospitalityService);
  readonly setup = inject(SetupConfigService);

  typeRules: TableTypeRule[] = [];
  resPolicy!: ReservationPolicy;

  newZoneName = '';
  newZoneFloor = 'Level 1';
  newZonePrefix = 'P';
  newZoneType: TableTypeId = 'vip';
  newZoneSmoking = false;

  genZone = 'Ground Floor';
  genCount = 2;
  genSeats = 4;

  mergeName = '';
  mergeTables = 'C-01, C-04';
  mergeAllowSplit = true;

  readonly tableCount = computed(() => this.hospitality.tables().length);

  constructor() {
    effect(() => {
      const b = this.setup.currentBundle();
      this.typeRules = b.tableTypeRules.map((r) => ({ ...r }));
      this.resPolicy = { ...b.reservationPolicy };
    });
  }

  createZone() {
    if (!this.newZoneName.trim()) return;
    this.setup.addZone({
      name: this.newZoneName.trim(),
      floorLevel: this.newZoneFloor.trim() || 'Ground',
      prefix: (this.newZonePrefix.trim() || 'T').toUpperCase(),
      defaultType: this.newZoneType,
      seatingCapacity: 24,
      smokingAllowed: this.newZoneSmoking,
      serviceChargeOverride: null,
      active: true,
    });
    this.genZone = this.newZoneName.trim();
    this.newZoneName = '';
  }

  provisionTables() {
    this.hospitality.createTables(this.genZone, this.genCount, this.genSeats);
    this.hospitality.markSetupStep('floor', 'done');
  }

  addMergeGroup() {
    const nums = this.mergeTables.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (!this.mergeName.trim() || nums.length < 2) return;
    this.setup.addMergeGroup({
      name: this.mergeName.trim(),
      zone: this.genZone,
      tableNumbers: nums,
      combinedCapacity: nums.length * 4,
      allowSplitOrders: this.mergeAllowSplit,
    });
    this.mergeName = '';
  }
}
