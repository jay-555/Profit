import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CapabilityId, FssaiStatus, Outlet } from '../../models/hospitality.model';
import { EntitlementsService } from '../../services/entitlements.service';
import { HospitalityService } from '../../services/hospitality.service';
import { SetupConfigService } from '../../services/setup-config.service';

const CAPABILITY_META: { id: CapabilityId; label: string; desc: string }[] = [
  { id: 'dine-in', label: 'Dine-In Floor', desc: 'Table map, captain KOTs, and table transfers' },
  { id: 'counter', label: 'QSR / Counter', desc: 'Rapid counter billing & token queue' },
  { id: 'takeaway-delivery', label: 'Takeaway & Delivery', desc: 'Parcel packing, direct & aggregator delivery' },
  { id: 'bar', label: 'Bar & Lounge', desc: 'Bar counter stools, liquor VAT & happy hours' },
  { id: 'rooms', label: 'Hotel PMS Rooms', desc: 'Room folios, check-in/out & housekeeping' },
  { id: 'cloud', label: 'Cloud Kitchen Only', desc: 'Disables Dine-In & Counter; keeps Delivery active' },
];

@Component({
  selector: 'app-setup-outlets',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="setup-main">
      <!-- Business & Legal Identity -->
      <section class="setup-card" aria-labelledby="setup-biz-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-biz-title">Brand Identity & Regulatory Profile</h2>
            <p>Shared legal identity, FSSAI license, and enabled service channels across your restaurant group.</p>
          </div>
          <span class="setup-pill" [class.is-ok]="fssaiStatus === 'provided'" [class.is-warn]="fssaiStatus === 'pending'">
            FSSAI: {{ fssaiStatus === 'provided' ? 'Verified' : 'Pending' }}
          </span>
        </div>

        <div class="setup-grid-2">
          <label class="setup-field">
            Trading / Brand Name
            <input class="setup-input" [(ngModel)]="brandName" />
          </label>
          <label class="setup-field">
            Legal Entity Name
            <input class="setup-input" [(ngModel)]="legalEntity" />
          </label>
          <label class="setup-field">
            GSTIN Registration
            <input class="setup-input tabular" [(ngModel)]="gstin" />
          </label>
          <div class="setup-grid-2">
            <label class="setup-field">
              FSSAI Status
              <select class="setup-select" [(ngModel)]="fssaiStatus">
                <option value="provided">Provided / Active</option>
                <option value="pending">Pending Renewal</option>
              </select>
            </label>
            <label class="setup-field">
              FSSAI License #
              <input class="setup-input tabular" [(ngModel)]="fssaiNumber" placeholder="14-digit FSSAI" />
            </label>
          </div>
        </div>

        <div>
          <p class="book-kicker" style="margin-bottom: 8px;">Operational Capabilities</p>
          <div class="setup-grid-3">
            @for (cap of capabilityMeta; track cap.id) {
              @let active = capabilities.includes(cap.id);
              @let blockedByCloud = capabilities.includes('cloud') && (cap.id === 'dine-in' || cap.id === 'counter');
              <div class="setup-row" style="align-items: flex-start;" [style.opacity]="blockedByCloud ? '0.55' : '1'">
                <label class="setup-toggle" style="min-height: auto; align-items: flex-start;">
                  <input
                    type="checkbox"
                    [checked]="active"
                    [disabled]="blockedByCloud"
                    (change)="toggleCapability(cap.id)"
                  />
                  <span>
                    <strong style="display: block;">{{ cap.label }}</strong>
                    <span class="book-muted">{{ cap.desc }}</span>
                  </span>
                </label>
              </div>
            }
          </div>
        </div>

        <div style="display: flex; justify-content: flex-end;">
          <button type="button" class="setup-btn setup-btn-primary" (click)="saveBrand()">Save Brand Profile</button>
        </div>
      </section>

      <!-- Multi-Outlet Directory -->
      <section class="setup-card" aria-labelledby="setup-outlets-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-outlets-title">Outlets & Branch Directory</h2>
            <p>Each outlet supports independent operating hours, floor zones, printers, and staff rosters.</p>
          </div>
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span class="setup-pill tabular">
              {{ hospitality.outlets().length }} / {{ entitlements.limitsFor().outlets ?? 'Unlimited' }} Outlets ({{ entitlements.currentPlan() }})
            </span>
            <button type="button" class="setup-btn setup-btn-primary" (click)="startNewOutlet()">+ Add Outlet</button>
          </div>
        </div>

        <div style="display: flex; flex-direction: column; gap: 10px;">
          @for (outlet of hospitality.outlets(); track outlet.id) {
            <div class="setup-row">
              <div>
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <strong>{{ outlet.name }}</strong>
                  <span class="setup-pill is-ok">Active</span>
                  <span class="setup-pill tabular">{{ outlet.opens }} – {{ outlet.closes }} ({{ outlet.timezone }})</span>
                </div>
                <p class="book-muted" style="margin: 4px 0 0;">
                  {{ outlet.address || outlet.location }} · {{ outlet.phone }} · {{ outlet.tablesCount }} tables · {{ outlet.staffCount }} staff
                </p>
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                <button type="button" class="setup-btn" (click)="editOutlet(outlet)">Edit</button>
                <button type="button" class="setup-btn" (click)="setup.setOutletScope(outlet.id)">Configure Overrides</button>
              </div>
            </div>
          }
        </div>

        @if (showOutletForm()) {
          <div class="setup-card" style="background: var(--bg-canvas);">
            <div class="setup-card-head">
              <div>
                <h2>{{ editingId ? 'Edit Outlet' : 'New Branch Outlet' }}</h2>
                <p>Plan seat and outlet limits are enforced safely without removing existing records.</p>
              </div>
              <button type="button" class="setup-btn" (click)="showOutletForm.set(false)">Close</button>
            </div>
            <div class="setup-grid-2">
              <label class="setup-field">Outlet Name<input class="setup-input" [(ngModel)]="draftName" placeholder="e.g. Raja Park Bistro" /></label>
              <label class="setup-field">Phone<input class="setup-input tabular" [(ngModel)]="draftPhone" placeholder="+91 141 ..." /></label>
              <label class="setup-field" style="grid-column: 1 / -1;">Street Address<input class="setup-input" [(ngModel)]="draftAddress" placeholder="Full outlet address" /></label>
              <label class="setup-field">Opens<input type="time" class="setup-input tabular" [(ngModel)]="draftOpens" /></label>
              <label class="setup-field">Closes<input type="time" class="setup-input tabular" [(ngModel)]="draftCloses" /></label>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 8px;">
              <button type="button" class="setup-btn" (click)="showOutletForm.set(false)">Cancel</button>
              <button type="button" class="setup-btn setup-btn-primary" (click)="saveOutlet()">Save Outlet</button>
            </div>
          </div>
        }
      </section>
    </div>
  `,
})
export class SetupOutletsComponent {
  readonly hospitality = inject(HospitalityService);
  readonly entitlements = inject(EntitlementsService);
  readonly setup = inject(SetupConfigService);
  readonly capabilityMeta = CAPABILITY_META;

  brandName = '';
  legalEntity = '';
  gstin = '';
  fssaiStatus: FssaiStatus = 'pending';
  fssaiNumber = '';
  capabilities: CapabilityId[] = [];

  showOutletForm = signal(false);
  editingId?: string;
  draftName = '';
  draftAddress = '';
  draftPhone = '';
  draftOpens = '11:00';
  draftCloses = '23:00';

  constructor() {
    const p = this.hospitality.houseProfile();
    this.brandName = p.brandName;
    this.legalEntity = p.legalEntity;
    this.gstin = p.gstin;
    this.fssaiStatus = p.fssaiStatus;
    this.fssaiNumber = p.fssaiNumber;
    this.capabilities = [...p.capabilities];
  }

  toggleCapability(id: CapabilityId) {
    if (this.capabilities.includes(id)) {
      this.capabilities = this.capabilities.filter((c) => c !== id);
    } else {
      this.capabilities = [...this.capabilities, id];
    }
    if (id === 'cloud' && this.capabilities.includes('cloud')) {
      this.capabilities = this.capabilities.filter((c) => c !== 'dine-in' && c !== 'counter');
    }
  }

  saveBrand() {
    this.hospitality.saveBusinessProfile({
      brandName: this.brandName,
      legalEntity: this.legalEntity,
      gstin: this.gstin,
      fssaiStatus: this.fssaiStatus,
      fssaiNumber: this.fssaiNumber,
      capabilities: this.capabilities,
    });
    this.hospitality.markSetupStep('business', 'done');
  }

  startNewOutlet() {
    this.editingId = undefined;
    this.draftName = '';
    this.draftAddress = '';
    this.draftPhone = '+91 141 255 0100';
    this.draftOpens = '11:00';
    this.draftCloses = '23:00';
    this.showOutletForm.set(true);
  }

  editOutlet(outlet: Outlet) {
    this.editingId = outlet.id;
    this.draftName = outlet.name;
    this.draftAddress = outlet.address || outlet.location;
    this.draftPhone = outlet.phone;
    this.draftOpens = outlet.opens;
    this.draftCloses = outlet.closes;
    this.showOutletForm.set(true);
  }

  saveOutlet() {
    const ok = this.hospitality.saveOutlet({
      id: this.editingId,
      name: this.draftName,
      address: this.draftAddress,
      phone: this.draftPhone,
      opens: this.draftOpens,
      closes: this.draftCloses,
      timezone: 'Asia/Kolkata',
    });
    if (ok) {
      this.hospitality.markSetupStep('outlet', 'done');
      this.showOutletForm.set(false);
    }
  }
}
