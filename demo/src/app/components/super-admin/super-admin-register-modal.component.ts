import { Component, EventEmitter, HostListener, Input, Output, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PlanName } from '../../services/entitlements.service';
import { PlatformAdminService } from '../../services/platform-admin.service';
import { IconComponent } from '../shared/icon.component';

@Component({
  selector: 'app-super-admin-register-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent],
  styles: [`
    .sa-modal { width: min(620px, 100%); max-height: 90vh; overflow: auto; }
    .sa-grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .sa-section-title {
      margin: 6px 0 0; padding-top: 10px; border-top: 1px solid var(--border-hairline);
      font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-muted);
    }
    .sa-check { display: flex; align-items: center; gap: 8px; min-height: 40px; font-size: 13px; cursor: pointer; flex-direction: row !important; }
    .sa-check input { width: 18px; height: 18px; accent-color: var(--accent-primary); }
    .sa-err {
      padding: 8px 10px; border-radius: 6px; border: 1px solid var(--status-danger-border);
      background: var(--status-danger-bg); color: var(--status-danger-ink); font-size: 12.5px;
    }
    @media (max-width: 640px) { .sa-grid-2 { grid-template-columns: 1fr; } }
  `],
  template: `
    @if (open) {
      <div class="book-scrim" (click)="close.emit()">
        <div class="book-dialog sa-modal" role="dialog" aria-modal="true" aria-labelledby="sa-reg-title" (click)="$event.stopPropagation()">
          <header>
            <div>
              <p class="book-kicker">Platform Provisioning</p>
              <h2 id="sa-reg-title" style="margin: 2px 0 0;">Register Restaurant &amp; Admin</h2>
            </div>
            <button type="button" (click)="close.emit()" aria-label="Close modal">
              <app-icon name="x" [size]="16"></app-icon>
            </button>
          </header>

          @if (error()) {
            <div class="sa-err" role="alert">{{ error() }}</div>
          }

          <form #regForm="ngForm" (ngSubmit)="submit()" style="display: flex; flex-direction: column; gap: 10px;">
            <p class="sa-section-title" style="border-top: 0; padding-top: 0; margin-top: 0;">1. Restaurant Organization</p>
            <div class="sa-grid-2">
              <label>
                Restaurant / Brand Name
                <input name="name" required [ngModel]="name" (ngModelChange)="onNameChange($event)" placeholder="e.g. BhookDesk Bistro" />
              </label>
              <label>
                URL Slug
                <input name="slug" required pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$" [ngModel]="slug" (ngModelChange)="onSlugChange($event)" class="tabular" placeholder="bhookdesk-bistro" />
              </label>
              <label>
                Legal Entity
                <input name="legalEntity" [(ngModel)]="legalEntity" placeholder="BhookDesk Foods Pvt Ltd" />
              </label>
              <label>
                Primary City
                <input name="city" [(ngModel)]="city" placeholder="Jaipur" />
              </label>
              <label>
                Format
                <select name="format" [(ngModel)]="format">
                  <option value="Full-Service Dine-In">Full-Service Dine-In</option>
                  <option value="Café & QSR">Café &amp; QSR</option>
                  <option value="Cloud Kitchen">Cloud Kitchen</option>
                  <option value="Bar & Lounge">Bar &amp; Lounge</option>
                  <option value="Hotel + Multi-Outlet Chain">Hotel + Multi-Outlet Chain</option>
                </select>
              </label>
              <label>
                Initial Outlets
                <input name="outletsCount" type="number" min="1" max="100" [(ngModel)]="outletsCount" class="tabular" />
              </label>
            </div>

            <p class="sa-section-title">2. Subscription Plan</p>
            <div class="sa-grid-2">
              <label>
                Plan Tier
                <select name="plan" [(ngModel)]="plan">
                  <option value="Starter">Starter (₹{{ platform.planPrice('Starter') | number:'1.0-0' }}/mo)</option>
                  <option value="Growth">Growth (₹{{ platform.planPrice('Growth') | number:'1.0-0' }}/mo)</option>
                  <option value="Enterprise">Enterprise (₹{{ platform.planPrice('Enterprise') | number:'1.0-0' }}/mo)</option>
                </select>
              </label>
              <label class="sa-check" style="padding-top: 18px;">
                <input type="checkbox" name="startAsTrial" [(ngModel)]="startAsTrial" />
                <span>Start with 14-day free trial (₹0 MRR)</span>
              </label>
            </div>

            <p class="sa-section-title">3. Primary Restaurant Admin</p>
            <div class="sa-grid-2">
              <label>
                Admin Full Name
                <input name="adminName" required [(ngModel)]="adminName" placeholder="e.g. Kabir Sharma" />
              </label>
              <label>
                Admin Email
                <input name="adminEmail" type="email" required email [(ngModel)]="adminEmail" placeholder="owner@restaurant.com" />
              </label>
              <label>
                Mobile Phone
                <input name="adminPhone" [(ngModel)]="adminPhone" class="tabular" placeholder="+91 98290 55440" />
              </label>
              <label>
                4-Digit Terminal PIN
                <input name="adminPin" required maxlength="4" pattern="^[0-9]{4}$" [(ngModel)]="adminPin" class="tabular" placeholder="4920" />
              </label>
              <label style="grid-column: 1 / -1;">
                Initial Account Password
                <input name="adminPassword" type="password" required minlength="6" [(ngModel)]="adminPassword" placeholder="Minimum 6 characters" />
              </label>
            </div>

            <div class="floor-dialog-actions" style="margin-top: 6px;">
              <button type="button" (click)="close.emit()">Cancel</button>
              <button type="submit" class="book-primary" [disabled]="!regForm.valid">Provision Restaurant &amp; Admin</button>
            </div>
          </form>
        </div>
      </div>
    }
  `,
})
export class SuperAdminRegisterModalComponent {
  @Input() open = false;
  @Output() close = new EventEmitter<void>();
  @Output() created = new EventEmitter<void>();

  readonly platform = inject(PlatformAdminService);

  error = signal<string | null>(null);
  private slugManual = false;

  name = '';
  slug = '';
  legalEntity = '';
  city = 'Jaipur';
  format = 'Full-Service Dine-In';
  outletsCount = 1;
  plan: PlanName = 'Growth';
  startAsTrial = false;

  adminName = '';
  adminEmail = '';
  adminPhone = '+91 98290 ';
  adminPin = '4920';
  adminPassword = 'Password@123';

  @HostListener('document:keydown.escape')
  onEscape() {
    if (this.open) this.close.emit();
  }

  onNameChange(val: string) {
    this.name = val;
    if (!this.slugManual) this.slug = this.platform.slugify(val);
  }

  onSlugChange(val: string) {
    this.slug = val;
    this.slugManual = val.trim().length > 0;
  }

  submit() {
    this.error.set(null);
    const res = this.platform.registerTenantAndAdmin({
      name: this.name,
      slug: this.slug,
      legalEntity: this.legalEntity,
      city: this.city,
      format: this.format,
      plan: this.plan,
      startAsTrial: this.startAsTrial,
      outletsCount: this.outletsCount,
      adminName: this.adminName,
      adminEmail: this.adminEmail,
      adminPhone: this.adminPhone,
      adminPassword: this.adminPassword,
      adminPin: this.adminPin,
    });
    if (!res.success) {
      this.error.set(res.error || 'Could not register restaurant.');
      return;
    }
    this.resetForm();
    this.created.emit();
    this.close.emit();
  }

  private resetForm() {
    this.name = '';
    this.slug = '';
    this.legalEntity = '';
    this.adminName = '';
    this.adminEmail = '';
    this.adminPin = String(Math.floor(4000 + Math.random() * 5000));
    this.slugManual = false;
  }
}
