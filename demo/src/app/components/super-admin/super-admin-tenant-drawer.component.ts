import { Component, EventEmitter, HostListener, Input, OnChanges, Output, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Tenant } from '../../models/hospitality.model';
import { EntitlementsService, PlanName } from '../../services/entitlements.service';
import { PlatformAdminService } from '../../services/platform-admin.service';
import { IconComponent } from '../shared/icon.component';

@Component({
  selector: 'app-super-admin-tenant-drawer',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent],
  styles: [`
    .sa-drawer { width: min(520px, 100%); }
    .sa-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
    .sa-tabs button {
      min-height: 36px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--border-hairline);
      background: var(--bg-canvas); color: var(--ink-secondary); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
    }
    .sa-tabs button.is-active { background: var(--ink-primary); color: var(--ink-inverse); border-color: var(--ink-primary); }
    .sa-box {
      padding: 12px; border: 1px solid var(--border-hairline); border-radius: 8px;
      background: var(--bg-canvas); display: flex; flex-direction: column; gap: 10px;
    }
    .sa-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .sa-box label { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; color: var(--ink-secondary); }
    .sa-box input, .sa-box select {
      min-height: 38px; padding: 6px 10px; border-radius: 4px; border: 1px solid var(--border-hairline);
      background: var(--bg-surface); color: var(--ink-primary); color-scheme: light; font: inherit; font-size: 13px;
    }
    .sa-row {
      display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;
      padding: 10px; border: 1px solid var(--border-hairline); border-radius: 8px; background: var(--bg-surface);
    }
    .sa-btn {
      min-height: 36px; padding: 0 10px; border-radius: 4px; border: 1px solid var(--border-hairline);
      background: var(--bg-surface); color: var(--ink-primary); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
    }
    .sa-btn-danger { background: var(--status-danger-bg); border-color: var(--status-danger-border); color: var(--status-danger-ink); }
    @media (max-width: 560px) { .sa-pair { grid-template-columns: 1fr; } }
  `],
  template: `
    @if (tenant) {
      <div class="book-scrim" (click)="close.emit()">
        <aside class="book-drawer sa-drawer" role="dialog" aria-modal="true" [attr.aria-label]="tenant.name" (click)="$event.stopPropagation()">
          <header>
            <div>
              <p class="book-kicker">{{ tenant.slug }} · {{ tenant.city || 'Jaipur' }}</p>
              <h2>{{ tenant.name }}</h2>
              <p class="book-muted" style="margin: 4px 0 0;">
                {{ tenant.plan }} · {{ tenant.status }}
                @if (tenant.status === 'Trial' && tenant.trialEndsAt) {
                  · Ends {{ tenant.trialEndsAt }}
                }
              </p>
            </div>
            <button type="button" (click)="close.emit()" aria-label="Close restaurant details">
              <app-icon name="x" [size]="16"></app-icon>
            </button>
          </header>

          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button type="button" class="book-primary" (click)="enterPreview()">Preview as Restaurant →</button>
            @if (tenant.status === 'Trial') {
              <button type="button" class="sa-btn" (click)="platform.extendTrial(tenant.id, 14)">Extend Trial +14d</button>
              <button type="button" class="sa-btn" (click)="activateNow()">Convert to Paid</button>
            } @else if (tenant.status === 'Active') {
              <button type="button" class="sa-btn sa-btn-danger" (click)="suspendNow()">Suspend</button>
            } @else {
              <button type="button" class="sa-btn" (click)="activateNow()">Reactivate</button>
            }
          </div>

          <div class="sa-tabs" role="tablist" aria-label="Tenant sections">
            <button type="button" role="tab" [class.is-active]="tab() === 'profile'" (click)="tab.set('profile')">Profile &amp; Quotas</button>
            <button type="button" role="tab" [class.is-active]="tab() === 'outlets'" (click)="tab.set('outlets')">Outlets &amp; Sync ({{ platform.outletsForTenant(tenant.id).length }})</button>
            <button type="button" role="tab" [class.is-active]="tab() === 'admins'" (click)="tab.set('admins')">Admins ({{ platform.adminsForTenant(tenant.id).length }})</button>
            <button type="button" role="tab" [class.is-active]="tab() === 'billing'" (click)="tab.set('billing')">Billing ({{ platform.invoicesForTenant(tenant.id).length }})</button>
            <button type="button" role="tab" [class.is-active]="tab() === 'overrides'" (click)="tab.set('overrides')">Feature Overrides</button>
          </div>

          @if (tab() === 'outlets') {
            <div style="display: flex; flex-direction: column; gap: 8px;">
              @for (outlet of platform.outletsForTenant(tenant.id); track outlet.id) {
                <div class="sa-row">
                  <div>
                    <strong>{{ outlet.name }}</strong>
                    <p class="book-muted tabular" style="margin: 2px 0 0;">
                      {{ outlet.code }} · {{ outlet.city }} · {{ outlet.posTerminals }} POS terminals · Ping {{ outlet.lastHeartbeat }}
                    </p>
                    <p class="book-muted" style="margin: 2px 0 0;">
                      Status: <strong>{{ outlet.status }}</strong> · Aggregator Sync: <strong>{{ outlet.swiggyZomatoSync ? 'ON' : 'OFF' }}</strong>
                    </p>
                  </div>
                  <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                    <button type="button" class="sa-btn" (click)="platform.toggleOutletAggregatorSync(outlet.id)">
                      {{ outlet.swiggyZomatoSync ? 'Pause Aggregators' : 'Enable Aggregators' }}
                    </button>
                    @if (outlet.status === 'Online') {
                      <button type="button" class="sa-btn" (click)="platform.toggleTenantOutletStatus(outlet.id, 'Maintenance')">Maintenance</button>
                    } @else {
                      <button type="button" class="sa-btn" (click)="platform.toggleTenantOutletStatus(outlet.id, 'Online')">Set Online</button>
                    }
                  </div>
                </div>
              } @empty {
                <p class="book-muted" style="margin: 0;">No provisioned outlets listed yet.</p>
              }
            </div>

            <div class="sa-box">
              <strong style="font-size: 13px;">+ Provision New Outlet under {{ tenant.name }}</strong>
              @if (outletErr()) {
                <p style="margin: 0; color: var(--status-danger-ink); font-size: 12px;">{{ outletErr() }}</p>
              }
              <div class="sa-pair">
                <label>Outlet Name<input [(ngModel)]="newOutletName" placeholder="e.g. Vaishali Nagar Express" /></label>
                <label>City<input [(ngModel)]="newOutletCity" placeholder="Jaipur" /></label>
                <label>Outlet Code<input [(ngModel)]="newOutletCode" class="tabular" placeholder="JPR-VN-04" /></label>
                <label>POS Terminals<input type="number" min="1" [(ngModel)]="newOutletTerminals" class="tabular" /></label>
              </div>
              <div style="display: flex; justify-content: flex-end;">
                <button type="button" class="book-primary" (click)="addOutlet()">Provision Outlet</button>
              </div>
            </div>

            @let integration = platform.integrationForTenant(tenant.id);
            <div class="sa-box">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                <div>
                  <strong style="font-size: 13px;">API Key &amp; Webhook Gateway</strong>
                  <p class="book-muted tabular" style="margin: 2px 0 0;">Key: <code>{{ integration.publicKey }}</code> · Ping {{ integration.lastPosPing }}</p>
                </div>
                <button type="button" class="sa-btn" (click)="platform.regenerateTenantApiKey(tenant.id)">Rotate Key</button>
              </div>
              <label>Webhook URL<input [(ngModel)]="editWebhookUrl" placeholder="https://api.restaurant.com/webhooks/hos" /></label>
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                <label style="flex-direction: row; align-items: center; gap: 8px; cursor: pointer;">
                  <input type="checkbox" [(ngModel)]="editWebhookEnabled" /> Enable POS event webhook
                </label>
                <button type="button" class="book-primary" (click)="saveWebhook()">Save Gateway</button>
              </div>
            </div>
          }

          @if (tab() === 'profile') {
            @let quota = platform.quotaSummaryFor(tenant);
            <div class="sa-box">
              <strong style="font-size: 13px;">Quota &amp; Health Summary</strong>
              <div class="sa-pair">
                <div class="sa-row">
                  <span>Outlets Used</span>
                  <strong class="tabular">{{ quota.outletsUsed }} / {{ quota.outletsCap ?? 'Unlimited' }}</strong>
                </div>
                <div class="sa-row">
                  <span>Staff Seats Used</span>
                  <strong class="tabular">{{ quota.seatsUsed }} / {{ quota.seatsCap ?? 'Unlimited' }}</strong>
                </div>
              </div>
            </div>

            <div class="sa-box">
              <label>Restaurant Name<input [(ngModel)]="editName" /></label>
              <label>Legal Entity<input [(ngModel)]="editLegal" /></label>
              <div class="sa-pair">
                <label>City<input [(ngModel)]="editCity" /></label>
                <label>Format<input [(ngModel)]="editFormat" /></label>
                <label>
                  Plan Tier
                  <select [(ngModel)]="editPlan">
                    <option value="Starter">Starter (₹{{ platform.planPrice('Starter') | number:'1.0-0' }}/mo)</option>
                    <option value="Growth">Growth (₹{{ platform.planPrice('Growth') | number:'1.0-0' }}/mo)</option>
                    <option value="Enterprise">Enterprise (₹{{ platform.planPrice('Enterprise') | number:'1.0-0' }}/mo)</option>
                  </select>
                </label>
                <label>
                  Status
                  <select [(ngModel)]="editStatus">
                    <option value="Active">Active</option>
                    <option value="Trial">Trial</option>
                    <option value="Suspended">Suspended</option>
                  </select>
                </label>
                <label>Outlets Count<input type="number" min="1" [(ngModel)]="editOutlets" class="tabular" /></label>
                <label>Outlet Cap Override<input type="number" min="1" [(ngModel)]="editOutletCap" class="tabular" placeholder="Plan default" /></label>
                <label>Seat Cap Override<input type="number" min="1" [(ngModel)]="editSeatCap" class="tabular" placeholder="Plan default" /></label>
              </div>
              @if (editStatus === 'Suspended') {
                <label>Suspension Reason<input [(ngModel)]="editSuspendReason" placeholder="e.g. Overdue invoice / compliance hold" /></label>
              }
              <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                @if (tenant.id !== 'ten-1') {
                  <button type="button" class="sa-btn sa-btn-danger" (click)="archiveTenant()">Archive Test Tenant</button>
                } @else {
                  <span></span>
                }
                <button type="button" class="book-primary" (click)="saveProfile()">Save Restaurant Details</button>
              </div>
            </div>
          }

          @if (tab() === 'billing') {
            <div class="sa-box">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                <div>
                  <strong>Onboarding &amp; KYC Status</strong>
                  <p class="book-muted" style="margin: 2px 0 0;">Current status: {{ tenant.kycStatus || 'Verified' }}</p>
                </div>
                <div style="display: flex; gap: 6px;">
                  <button type="button" class="sa-btn" (click)="platform.verifyTenantKyc(tenant.id, 'Verified')">Verify KYC</button>
                  <button type="button" class="sa-btn" (click)="platform.verifyTenantKyc(tenant.id, 'Needs Review')">Flag Review</button>
                </div>
              </div>
            </div>

            <div class="sa-box">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                <div>
                  <strong>SaaS Subscription Invoices</strong>
                  <p class="book-muted tabular" style="margin: 2px 0 0;">{{ tenant.plan }} · ₹{{ platform.planPrice(tenant.plan) | number:'1.0-0' }}/month</p>
                </div>
                <button type="button" class="book-primary" (click)="platform.recordInvoice(tenant.id)">+ Issue &amp; Mark Paid</button>
              </div>
              @for (inv of platform.invoicesForTenant(tenant.id); track inv.id) {
                <div class="sa-row">
                  <div>
                    <strong class="tabular">{{ inv.invoiceNumber }}</strong>
                    <p class="book-muted tabular" style="margin: 2px 0 0;">{{ inv.issuedDate }} · {{ inv.plan }}</p>
                  </div>
                  <div style="text-align: right;">
                    <strong class="tabular">₹{{ inv.amount | number:'1.0-0' }}</strong>
                    <div class="book-muted">{{ inv.status }}</div>
                  </div>
                </div>
              } @empty {
                <p class="book-muted" style="margin: 0;">No paid invoices recorded yet (Trial or pending first cycle).</p>
              }
            </div>
          }

          @if (tab() === 'admins') {
            <div style="display: flex; flex-direction: column; gap: 8px;">
              @for (adm of platform.adminsForTenant(tenant.id); track adm.id) {
                <div class="sa-row">
                  <div>
                    <strong>{{ adm.name }}</strong>
                    @if (adm.isPrimary) {
                      <span class="setup-pill is-accent" style="margin-left: 6px;">Primary</span>
                    }
                    <p class="book-muted" style="margin: 2px 0 0;">{{ adm.email }} · {{ adm.phone }}</p>
                    <p class="book-muted tabular" style="margin: 2px 0 0;">PIN {{ adm.pin }} · {{ adm.active ? 'Active' : 'Inactive' }}</p>
                  </div>
                  <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                    <button type="button" class="sa-btn" (click)="promptResetPin(adm.id)">Reset PIN</button>
                    <button type="button" class="sa-btn" (click)="platform.resetAdminPassword(adm.id)">Reset Pass</button>
                    <button type="button" class="sa-btn" (click)="platform.toggleAdminActive(adm.id)">{{ adm.active ? 'Disable' : 'Enable' }}</button>
                  </div>
                </div>
              }
            </div>

            <div class="sa-box">
              <strong style="font-size: 13px;">Add Co-Admin to {{ tenant.name }}</strong>
              @if (adminErr()) {
                <p style="margin: 0; color: var(--status-danger-ink); font-size: 12px;">{{ adminErr() }}</p>
              }
              <div class="sa-pair">
                <label>Full Name<input [(ngModel)]="newAdmName" placeholder="e.g. Priya Nair" /></label>
                <label>Email<input type="email" [(ngModel)]="newAdmEmail" placeholder="priya@restaurant.com" /></label>
                <label>Phone<input [(ngModel)]="newAdmPhone" class="tabular" placeholder="+91 98290 11100" /></label>
                <label>4-Digit PIN<input maxlength="4" [(ngModel)]="newAdmPin" class="tabular" placeholder="5810" /></label>
              </div>
              <div style="display: flex; justify-content: flex-end;">
                <button type="button" class="book-primary" (click)="addAdmin()">+ Add Co-Admin</button>
              </div>
            </div>
          }

          @if (tab() === 'overrides') {
            <p class="book-muted" style="margin: 0;">Override plan defaults specifically for {{ tenant.name }}.</p>
            <div style="display: flex; flex-direction: column; gap: 8px;">
              @for (feat of entitlements.entitlements(); track feat.id) {
                @let effective = entitlements.isFeatureEnabledForTenant(feat.id, tenant.id, tenant.plan);
                @let hasOverride = feat.tenantOverrides && feat.tenantOverrides[tenant.id] !== undefined;
                <div class="sa-row">
                  <div style="min-width: 0; flex: 1 1 180px;">
                    <strong>{{ feat.name }}</strong>
                    <p class="book-muted" style="margin: 2px 0 0;">
                      {{ feat.module }} · Effective: <strong>{{ effective ? 'ON' : 'LOCKED' }}</strong>
                      {{ hasOverride ? '(Custom override)' : '(Plan default)' }}
                    </p>
                  </div>
                  <div style="display: flex; gap: 4px;">
                    <button type="button" class="sa-btn" (click)="entitlements.setTenantFeatureOverride(feat.id, tenant.id, true)">On</button>
                    <button type="button" class="sa-btn" (click)="entitlements.setTenantFeatureOverride(feat.id, tenant.id, false)">Off</button>
                    @if (hasOverride) {
                      <button type="button" class="sa-btn" (click)="entitlements.setTenantFeatureOverride(feat.id, tenant.id, null)">Reset</button>
                    }
                  </div>
                </div>
              }
            </div>
          }
        </aside>
      </div>
    }
  `,
})
export class SuperAdminTenantDrawerComponent implements OnChanges {
  @Input() tenant: Tenant | null = null;
  @Output() close = new EventEmitter<void>();

  readonly platform = inject(PlatformAdminService);
  readonly entitlements = inject(EntitlementsService);
  private readonly router = inject(Router);

  tab = signal<'profile' | 'outlets' | 'admins' | 'billing' | 'overrides'>('profile');
  adminErr = signal<string | null>(null);
  outletErr = signal<string | null>(null);

  editName = '';
  editLegal = '';
  editCity = '';
  editFormat = '';
  editPlan: PlanName = 'Growth';
  editStatus: Tenant['status'] = 'Active';
  editOutlets = 1;
  editOutletCap: number | null = null;
  editSeatCap: number | null = null;
  editSuspendReason = '';

  newAdmName = '';
  newAdmEmail = '';
  newAdmPhone = '';
  newAdmPin = '5810';

  newOutletName = '';
  newOutletCity = '';
  newOutletCode = '';
  newOutletTerminals = 2;
  editWebhookUrl = '';
  editWebhookEnabled = false;

  @HostListener('document:keydown.escape')
  onEscape() {
    if (this.tenant) this.close.emit();
  }

  ngOnChanges() {
    if (!this.tenant) return;
    this.editName = this.tenant.name;
    this.editLegal = this.tenant.legalEntity;
    this.editCity = this.tenant.city || 'Jaipur';
    this.editFormat = this.tenant.format || 'Full-Service Dine-In';
    this.editPlan = this.tenant.plan;
    this.editStatus = this.tenant.status;
    this.editOutlets = this.tenant.outletsCount;
    this.editOutletCap = this.tenant.outletQuotaOverride ?? null;
    this.editSeatCap = this.tenant.seatQuotaOverride ?? null;
    this.editSuspendReason = this.tenant.suspendedReason || '';
    const integration = this.platform.integrationForTenant(this.tenant.id);
    this.editWebhookUrl = integration.webhookUrl;
    this.editWebhookEnabled = integration.webhookEnabled;
    this.newOutletCity = this.tenant.city || 'Jaipur';
    this.adminErr.set(null);
    this.outletErr.set(null);
  }

  saveProfile() {
    if (!this.tenant) return;
    this.platform.updateTenant(this.tenant.id, {
      name: this.editName,
      legalEntity: this.editLegal,
      city: this.editCity,
      format: this.editFormat,
      plan: this.editPlan,
      status: this.editStatus,
      outletsCount: Number(this.editOutlets) || 1,
      outletQuotaOverride: this.editOutletCap ? Number(this.editOutletCap) : null,
      seatQuotaOverride: this.editSeatCap ? Number(this.editSeatCap) : null,
      suspendedReason: this.editStatus === 'Suspended' ? this.editSuspendReason : undefined,
    });
  }

  activateNow() {
    if (!this.tenant) return;
    this.platform.updateTenant(this.tenant.id, { status: 'Active', suspendedReason: undefined });
    this.editStatus = 'Active';
  }

  suspendNow() {
    if (!this.tenant) return;
    this.platform.updateTenant(this.tenant.id, {
      status: 'Suspended',
      suspendedReason: this.editSuspendReason || 'Suspended by Platform Super Admin',
    });
    this.editStatus = 'Suspended';
  }

  addAdmin() {
    if (!this.tenant) return;
    this.adminErr.set(null);
    const res = this.platform.addCoAdmin(this.tenant.id, {
      name: this.newAdmName,
      email: this.newAdmEmail,
      phone: this.newAdmPhone,
      title: 'Outlet Admin',
      pin: this.newAdmPin,
    });
    if (!res.success) {
      this.adminErr.set(res.error || 'Could not add admin.');
      return;
    }
    this.newAdmName = '';
    this.newAdmEmail = '';
    this.newAdmPhone = '';
    this.newAdmPin = String(Math.floor(4000 + Math.random() * 5000));
  }

  promptResetPin(adminId: string) {
    const nextPin = String(Math.floor(4000 + Math.random() * 5000));
    this.platform.resetAdminPin(adminId, nextPin);
  }

  enterPreview() {
    if (!this.tenant) return;
    this.platform.previewAsTenant(this.tenant);
    this.close.emit();
    this.router.navigateByUrl('/dashboard');
  }

  archiveTenant() {
    if (!this.tenant) return;
    if (confirm(`Remove "${this.tenant.name}" and its admins from the demo directory?`)) {
      if (this.platform.removeTenant(this.tenant.id)) {
        this.close.emit();
      }
    }
  }

  addOutlet() {
    if (!this.tenant) return;
    this.outletErr.set(null);
    const res = this.platform.provisionTenantOutlet(this.tenant.id, {
      name: this.newOutletName,
      city: this.newOutletCity,
      code: this.newOutletCode,
      posTerminals: this.newOutletTerminals,
    });
    if (!res.success) {
      this.outletErr.set(res.error || 'Could not provision outlet.');
      return;
    }
    this.newOutletName = '';
    this.newOutletCode = '';
    this.newOutletTerminals = 2;
  }

  saveWebhook() {
    if (!this.tenant) return;
    this.platform.saveTenantWebhook(this.tenant.id, this.editWebhookUrl, this.editWebhookEnabled);
  }
}
