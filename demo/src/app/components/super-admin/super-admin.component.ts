import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router } from '@angular/router';
import { HospitalityService } from '../../services/hospitality.service';
import { EntitlementsService } from '../../services/entitlements.service';
import { PlatformAdminService } from '../../services/platform-admin.service';
import { ExportService } from '../../services/export.service';
import { formatIn } from '../../in-number';
import {
  FeatureEntitlement,
  PlatformAnnouncement,
  PlatformAuditEntry,
  PlatformOpsRole,
  PlatformPlanConfig,
  PlatformTicket,
  Tenant,
} from '../../models/hospitality.model';
import { RoleService } from '../../services/role.service';
import { IconComponent } from '../shared/icon.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';
import { SuperAdminRegisterModalComponent } from './super-admin-register-modal.component';
import { SuperAdminTenantDrawerComponent } from './super-admin-tenant-drawer.component';

type SuperAdminTab = 'tenants' | 'admins' | 'entitlements' | 'plans' | 'analytics';

@Component({
  selector: 'app-super-admin',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    IconComponent,
    RoleGuardGateComponent,
    SuperAdminRegisterModalComponent,
    SuperAdminTenantDrawerComponent,
  ],
  styles: [`
    :host { display: block; min-width: 0; max-width: 100%; }
    .book-page, .cat-pills { min-width: 0; max-width: 100%; }
    .cat-pills { display: flex; flex-wrap: wrap; gap: 6px; }
    .cat-pills button {
      min-height: 44px; padding: 0 12px; border-radius: var(--radius-pill);
      border: 1px solid var(--border-hairline); background: var(--bg-surface); color: var(--ink-secondary); font: inherit; cursor: pointer;
    }
    .cat-pills button.is-active { background: var(--ink-primary); color: var(--bg-surface); border-color: var(--ink-primary); }
    .stat-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
    .stat { padding: 12px; border: 1px solid var(--border-hairline); border-radius: 8px; background: var(--bg-surface); min-width: 0; }
    .stat span { display: block; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); }
    .matrix-scroll { overflow-x: auto; max-width: 100%; border: 1px solid var(--border-hairline); border-radius: 10px; background: var(--bg-surface); }
    .matrix { border-collapse: separate; border-spacing: 0; min-width: 760px; width: 100%; font-size: 13px; }
    .matrix th, .matrix td { padding: 10px; border-bottom: 1px solid var(--border-hairline); text-align: left; vertical-align: top; }
    .matrix th:first-child, .matrix td:first-child { position: sticky; left: 0; background: var(--bg-surface); min-width: 180px; box-shadow: 1px 0 0 var(--border-hairline); }
    .toggle { min-width: 44px; min-height: 44px; border-radius: 8px; border: 1px solid var(--border-hairline); background: var(--bg-canvas); color: var(--ink-primary); cursor: pointer; }
    .toggle.is-on { background: #E7F6EE; color: #14532D; border-color: #BBF7D0; }
    .plan-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; align-items: start; }
    .plan { padding: 16px; border: 1px solid var(--border-hairline); border-radius: 10px; background: var(--bg-surface); min-width: 0; display: flex; flex-direction: column; gap: 6px; }
    .plan ul { margin: 4px 0 0; padding: 10px 0 0; border-top: 1px solid var(--border-hairline); list-style: none; display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--ink-secondary); }
    .sa-plan-tagline { margin: 0; min-height: 2.8em; line-height: 1.4; }
    .log { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 10px 0; border-top: 1px solid var(--border-hairline); }
    .feature-cards { display: none; }
    .sa-pill {
      display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
      border: 1px solid var(--border-hairline); background: var(--bg-canvas); color: var(--ink-secondary); white-space: nowrap;
    }
    .sa-pill.is-active { background: var(--status-success-bg); border-color: var(--status-success-border); color: var(--status-success-ink); }
    .sa-pill.is-trial { background: var(--status-warning-bg); border-color: var(--status-warning-border); color: var(--status-warning-ink); }
    .sa-pill.is-suspended { background: var(--status-danger-bg); border-color: var(--status-danger-border); color: var(--status-danger-ink); }
    .sa-analytics-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .sa-bar-track { height: 8px; width: 100%; border-radius: 999px; background: var(--bg-muted); overflow: hidden; margin-top: 6px; }
    .sa-bar-fill { height: 100%; background: var(--accent-primary); border-radius: 999px; }
    .sa-plan-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 6px 0; }
    .sa-plan-fields label { min-width: 0; display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-secondary); }
    .sa-plan-fields input, .sa-broadcast-form input, .sa-broadcast-form select {
      width: 100%; min-width: 0; box-sizing: border-box;
      min-height: 38px; padding: 6px 10px; border-radius: var(--radius-sm); border: 1px solid var(--border-hairline);
      background: var(--bg-elevated); color: var(--ink-primary); color-scheme: light; font: inherit; font-size: 13px;
    }
    .sa-plan-fields input.is-invalid { border-color: var(--status-danger-dot); background: var(--status-danger-bg); }
    .sa-field-err { font-size: 11.5px; color: var(--status-danger-ink); line-height: 1.3; }
    .sa-error-banner {
      padding: 10px 12px; border-radius: var(--radius-sm); border: 1px solid var(--status-danger-border);
      background: var(--status-danger-bg); color: var(--status-danger-ink); font-size: 12.5px;
    }
    .sa-select {
      min-height: 36px; height: 36px; padding: 0 28px 0 12px; border-radius: var(--radius-pill);
      border: 1px solid var(--border-hairline); background-color: var(--bg-surface); color: var(--ink-primary);
      color-scheme: light; font: inherit; font-size: 13px; max-width: 100%; min-width: 0;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .sa-quick-bill {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-start; gap: 8px;
      padding: 10px 12px; border: 1px solid var(--border-hairline); border-radius: var(--radius-md); background: var(--bg-canvas);
    }
    .sa-quick-bill select { flex: 1 1 240px; min-width: 0; width: 100%; text-overflow: ellipsis; }
    .sa-nowrap { white-space: nowrap; }
    .sa-broadcast-form { display: grid; grid-template-columns: 1fr 180px; gap: 10px; }
    .sa-team-form { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
    .sa-team-form input, .sa-team-form select {
      width: 100%; min-width: 0; box-sizing: border-box;
      min-height: 36px; padding: 4px 8px; border-radius: 4px; border: 1px solid var(--border-hairline);
      background: var(--bg-elevated); color: var(--ink-primary); color-scheme: light; font: inherit; font-size: 13px;
    }
    .sa-broadcast-form label, .sa-team-form label { min-width: 0; display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-secondary); }
    @media (max-width: 1180px) {
      .plan-grid { grid-template-columns: 1fr; }
    }
    @media (max-width: 1024px) {
      .stat-grid { grid-template-columns: 1fr 1fr; }
      .sa-analytics-grid, .sa-broadcast-form, .sa-team-form { grid-template-columns: 1fr; }
      .matrix-scroll { display: none; }
      .feature-cards { display: flex; flex-direction: column; gap: 10px; }
    }
    @media (max-width: 640px) {
      .stat-grid { grid-template-columns: 1fr; }
      .book-card .book-row-actions { justify-content: flex-start; }
    }
  `],
  template: `
    @if (!roleService.isPlatformAdmin()) {
      <app-role-guard-gate requiredRole="Platform Super Admin"></app-role-guard-gate>
    } @else if (!hospitality.isSuperAdmin()) {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">Support Preview Mode</p>
            <h1 class="book-title">Platform</h1>
          </div>
          <div class="book-actions">
            <button type="button" class="book-primary" (click)="platform.exitTenantPreview()">Return to platform desk</button>
          </div>
        </header>
        <p class="book-empty">You are currently inspecting a tenant workspace in preview mode.</p>
      </div>
    } @else {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">Platform Super Admin (Non-Operator) · {{ roleService.currentUser().name }}</p>
            <h1 class="book-title">{{ title() }}</h1>
          </div>
          <div class="book-actions">
            <button type="button" (click)="switchToLogin()">Switch Account / Operator Login</button>
            <button type="button" class="book-primary" (click)="showRegisterModal.set(true)">+ Register Restaurant &amp; Admin</button>
          </div>
        </header>

        <!-- Live Fleet Summary -->
        <section class="stat-grid" aria-label="Live fleet metrics">
          <div class="stat"><span>Restaurants</span><strong class="tabular">{{ platform.fleetStats().totalTenants }}</strong><p class="book-muted">Registered</p></div>
          <div class="stat"><span>Active</span><strong class="tabular">{{ platform.fleetStats().activeCount }}</strong><p class="book-muted">Paying accounts</p></div>
          <div class="stat"><span>Trials</span><strong class="tabular">{{ platform.fleetStats().trialCount }}</strong><p class="book-muted">14-day trials</p></div>
          <div class="stat"><span>Suspended</span><strong class="tabular">{{ platform.fleetStats().suspendedCount }}</strong><p class="book-muted">Paused access</p></div>
          <div class="stat"><span>Outlets / Seats</span><strong class="tabular">{{ platform.fleetStats().totalOutlets }} / {{ platform.fleetStats().totalUsers }}</strong><p class="book-muted">Across fleet</p></div>
          <div class="stat"><span>Live MRR</span><strong class="tabular">₹{{ platform.fleetStats().mrr | number:'1.0-0' }}</strong><p class="book-muted">Monthly recurring</p></div>
        </section>

        <div class="cat-pills" role="tablist" aria-label="Platform">
          <button type="button" role="tab" [class.is-active]="activeTab() === 'tenants'" [attr.aria-selected]="activeTab() === 'tenants'" (click)="openTab('tenants')">Restaurants ({{ platform.tenants().length }})</button>
          <button type="button" role="tab" [class.is-active]="activeTab() === 'admins'" [attr.aria-selected]="activeTab() === 'admins'" (click)="openTab('admins')">Admins ({{ platform.admins().length }})</button>
          <button type="button" role="tab" [class.is-active]="activeTab() === 'entitlements'" [attr.aria-selected]="activeTab() === 'entitlements'" (click)="openTab('entitlements')">Entitlements</button>
          <button type="button" role="tab" [class.is-active]="activeTab() === 'plans'" [attr.aria-selected]="activeTab() === 'plans'" (click)="openTab('plans')">Plans</button>
          <button type="button" role="tab" [class.is-active]="activeTab() === 'analytics'" [attr.aria-selected]="activeTab() === 'analytics'" (click)="openTab('analytics')">Analytics &amp; Audit</button>
        </div>

        @if (activeTab() === 'tenants') {
          <div class="book-filters">
            <label class="book-search">
              Search restaurants
              <input type="text" [(ngModel)]="searchQuery" placeholder="Name, slug, city, email, admin..." />
            </label>
            <label>
              Status
              <select [(ngModel)]="statusFilter">
                <option value="all">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Trial">Trial</option>
                <option value="Suspended">Suspended</option>
              </select>
            </label>
            <label>
              Plan
              <select [(ngModel)]="planFilter">
                <option value="all">All Plans</option>
                <option value="Starter">Starter</option>
                <option value="Growth">Growth</option>
                <option value="Enterprise">Enterprise</option>
              </select>
            </label>
            <button type="button" (click)="exportTenantsCsv()">Export CSV</button>
          </div>

          @if (selectedTenantIds().length > 0) {
            <div
              role="region"
              aria-label="Bulk fleet actions"
              style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; border: 1px solid var(--accent-primary); border-radius: 8px; background: var(--accent-tint);"
            >
              <strong class="tabular">{{ selectedTenantIds().length }} restaurant(s) selected</strong>
              <div class="book-row-actions">
                <button type="button" class="book-primary" (click)="bulkActivate()">Activate Selected</button>
                <button type="button" (click)="bulkExtendSelectedTrial()">Extend Trial +14d</button>
                <button type="button" (click)="bulkSuspend()">Suspend Selected</button>
                <button type="button" (click)="exportSelectedTenantsCsv()">Export Selected CSV</button>
                <button type="button" (click)="selectedTenantIds.set([])">Clear</button>
              </div>
            </div>
          }

          <div class="book-table-wrap">
            <table class="book-table">
              <thead>
                <tr>
                  <th style="width: 36px;">
                    <input
                      type="checkbox"
                      aria-label="Select all filtered restaurants"
                      [checked]="allFilteredSelected()"
                      (change)="toggleSelectAll()"
                    />
                  </th>
                  <th>Restaurant &amp; Primary Admin</th>
                  <th>Plan</th>
                  <th class="is-num">Outlets</th>
                  <th class="is-num">Users</th>
                  <th class="is-num">MRR</th>
                  <th>Status</th>
                  <th class="is-num">Actions</th>
                </tr>
              </thead>
              <tbody>
                @for (tenant of filteredTenants(); track tenant.id) {
                  <tr>
                    <td>
                      <input
                        type="checkbox"
                        [attr.aria-label]="'Select ' + tenant.name"
                        [checked]="isTenantSelected(tenant.id)"
                        (change)="toggleSelectTenant(tenant.id)"
                      />
                    </td>
                    <td>
                      <strong>{{ tenant.name }}</strong>
                      <div class="book-muted">{{ tenant.slug }} · {{ tenant.city }} · {{ tenant.format }}</div>
                      <div class="book-muted">{{ tenant.primaryAdminName || 'Admin' }} ({{ tenant.contactEmail }})</div>
                    </td>
                    <td>{{ tenant.plan }}</td>
                    <td class="is-num tabular">{{ tenant.outletsCount | number:'1.0-0' }}</td>
                    <td class="is-num tabular">{{ tenant.activeUsers | number:'1.0-0' }}</td>
                    <td class="is-num tabular">₹{{ tenant.mrr | number:'1.0-0' }}</td>
                    <td>
                      <span
                        class="sa-pill"
                        [class.is-active]="tenant.status === 'Active'"
                        [class.is-trial]="tenant.status === 'Trial'"
                        [class.is-suspended]="tenant.status === 'Suspended'"
                      >
                        {{ tenant.status }}
                      </span>
                      @if (tenant.status === 'Trial') {
                        @let left = trialCountdownLabel(tenant.trialEndsAt);
                        @if (left) {
                          <div class="book-muted tabular">{{ left }}</div>
                        }
                      }
                    </td>
                    <td class="book-row-actions">
                      <button type="button" (click)="selectedTenantId.set(tenant.id)">Manage</button>
                      <button type="button" (click)="previewTenant(tenant)">Preview</button>
                      <button type="button" (click)="toggleTenantStatus(tenant)">{{ tenant.status === 'Active' ? 'Suspend' : 'Activate' }}</button>
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="8" class="book-empty">No registered restaurants match those filters.</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <div class="book-cards">
            @for (tenant of filteredTenants(); track tenant.id) {
              <article class="book-card">
                <div class="book-card-top">
                  <strong>{{ tenant.name }}</strong>
                  <span
                    class="sa-pill"
                    [class.is-active]="tenant.status === 'Active'"
                    [class.is-trial]="tenant.status === 'Trial'"
                    [class.is-suspended]="tenant.status === 'Suspended'"
                  >
                    {{ tenant.status }}
                  </span>
                </div>
                <p class="book-muted">{{ tenant.slug }} · {{ tenant.city }} · {{ tenant.plan }}</p>
                <p class="book-muted">{{ tenant.primaryAdminName || 'Admin' }} · {{ tenant.contactEmail }}</p>
                <p class="tabular">{{ tenant.outletsCount | number:'1.0-0' }} outlets · {{ tenant.activeUsers | number:'1.0-0' }} staff · ₹{{ tenant.mrr | number:'1.0-0' }}/mo</p>
                <div class="book-row-actions">
                  <button type="button" (click)="selectedTenantId.set(tenant.id)">Manage</button>
                  <button type="button" (click)="previewTenant(tenant)">Preview</button>
                  <button type="button" (click)="toggleTenantStatus(tenant)">{{ tenant.status === 'Active' ? 'Suspend' : 'Activate' }}</button>
                </div>
              </article>
            } @empty {
              <p class="book-empty">No registered restaurants match those filters.</p>
            }
          </div>
        }

        @if (activeTab() === 'admins') {
          <div class="cat-pills" role="tablist" aria-label="Admin directory scope">
            <button type="button" role="tab" [class.is-active]="adminView() === 'tenants'" (click)="adminView.set('tenants')">
              Restaurant Admins ({{ platform.admins().length }})
            </button>
            <button type="button" role="tab" [class.is-active]="adminView() === 'platform'" (click)="adminView.set('platform')">
              Platform Team · Non-Operator ({{ platform.platformTeam().length }})
            </button>
          </div>

          @if (adminView() === 'tenants') {
            <div class="book-filters">
              <label class="book-search">
                Search restaurant admins
                <input type="text" [(ngModel)]="adminSearch" placeholder="Admin name, email, phone, restaurant..." />
              </label>
              <button type="button" (click)="exportAdminsCsv()">Export Admins CSV</button>
            </div>

            <div class="book-table-wrap">
              <table class="book-table">
                <thead>
                  <tr>
                    <th>Admin</th>
                    <th>Restaurant</th>
                    <th>Contact</th>
                    <th class="is-num">PIN</th>
                    <th>Status</th>
                    <th class="is-num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  @for (adm of filteredAdmins(); track adm.id) {
                    <tr>
                      <td>
                        <strong>{{ adm.name }}</strong>
                        <div class="book-muted">{{ adm.title }} {{ adm.isPrimary ? '· Primary' : '' }}</div>
                      </td>
                      <td>{{ tenantName(adm.tenantId) }}</td>
                      <td>
                        <div>{{ adm.email }}</div>
                        <div class="book-muted tabular">{{ adm.phone }}</div>
                      </td>
                      <td class="is-num tabular">{{ adm.pin }}</td>
                      <td>
                        <span class="sa-pill" [class.is-active]="adm.active" [class.is-suspended]="!adm.active">
                          {{ adm.active ? 'Active' : 'Disabled' }}
                        </span>
                      </td>
                      <td class="book-row-actions">
                        <button type="button" (click)="resetPin(adm.id)">Reset PIN</button>
                        <button type="button" (click)="platform.resetAdminPassword(adm.id)">Reset Pass</button>
                        <button type="button" (click)="platform.toggleAdminActive(adm.id)">{{ adm.active ? 'Disable' : 'Enable' }}</button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>

            <div class="book-cards">
              @for (adm of filteredAdmins(); track adm.id) {
                <article class="book-card">
                  <div class="book-card-top">
                    <strong>{{ adm.name }}</strong>
                    <span class="sa-pill" [class.is-active]="adm.active" [class.is-suspended]="!adm.active">{{ adm.active ? 'Active' : 'Disabled' }}</span>
                  </div>
                  <p class="book-muted">{{ tenantName(adm.tenantId) }} · {{ adm.title }}</p>
                  <p class="book-muted tabular">{{ adm.email }} · PIN {{ adm.pin }}</p>
                  <div class="book-row-actions">
                    <button type="button" (click)="resetPin(adm.id)">Reset PIN</button>
                    <button type="button" (click)="platform.resetAdminPassword(adm.id)">Reset Pass</button>
                    <button type="button" (click)="platform.toggleAdminActive(adm.id)">{{ adm.active ? 'Disable' : 'Enable' }}</button>
                  </div>
                </article>
              }
            </div>
          } @else {
            <section class="book-card">
              <div class="book-card-top" style="flex-wrap: wrap; gap: 10px;">
                <div>
                  <h2 style="margin: 0; font-size: 1rem;">Internal Platform Ops Team (Non-Operator)</h2>
                  <p class="book-muted" style="margin: 2px 0 0;">
                    Dedicated SaaS platform users stay completely separate from restaurant staff rosters, terminal PINs, and outlet seat quotas.
                  </p>
                </div>
              </div>
              <div class="sa-analytics-grid">
                <div class="sa-row" style="padding: 10px; border: 1px solid var(--border-hairline); border-radius: 8px; background: var(--bg-canvas);">
                  <div>
                    <strong>Platform Users (This List)</strong>
                    <div class="book-muted">Manage tenants, KYC, SaaS pricing, invoices, broadcast, and feature gates. Blocked from POS/KDS/Tables.</div>
                  </div>
                </div>
                <div class="sa-row" style="padding: 10px; border: 1px solid var(--border-hairline); border-radius: 8px; background: var(--bg-canvas);">
                  <div>
                    <strong>Restaurant Admins &amp; Staff</strong>
                    <div class="book-muted">Operate restaurant POS, kitchen, billing, and outlet setup. Blocked from Platform Super Admin controls.</div>
                  </div>
                </div>
              </div>
              @if (platErr()) {
                <p style="margin: 0; color: var(--status-danger-ink); font-size: 12.5px;">{{ platErr() }}</p>
              }
              <div class="sa-team-form">
                <label>Full Name<input [(ngModel)]="platName" placeholder="e.g. Kabir Joshi" /></label>
                <label>Work Email<input type="email" [(ngModel)]="platEmail" placeholder="kabir@hospitalityos.in" /></label>
                <label>Platform Role
                  <select [(ngModel)]="platRole">
                    <option value="Super Admin">Super Admin</option>
                    <option value="Onboarding Ops">Onboarding Ops</option>
                    <option value="Billing Ops">Billing Ops</option>
                    <option value="Support Ops">Support Ops</option>
                  </select>
                </label>
                <label>Title<input [(ngModel)]="platTitle" placeholder="e.g. Senior Billing Ops" /></label>
              </div>
              <div class="book-row-actions" style="justify-content: flex-end;">
                <button type="button" class="book-primary" (click)="addPlatformMember()">+ Add Platform User</button>
              </div>
            </section>

            <div class="book-table-wrap">
              <table class="book-table">
                <thead>
                  <tr>
                    <th>Operator</th>
                    <th>Email</th>
                    <th>Platform Role</th>
                    <th>Status</th>
                    <th class="is-num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  @for (member of platform.platformTeam(); track member.id) {
                    <tr>
                      <td>
                        <strong>{{ member.name }}</strong>
                        <div class="book-muted">{{ member.title }}</div>
                      </td>
                      <td>{{ member.email }}</td>
                      <td><span class="sa-pill">{{ member.role }}</span></td>
                      <td>
                        <span class="sa-pill" [class.is-active]="member.active" [class.is-suspended]="!member.active">
                          {{ member.active ? 'Active' : 'Disabled' }}
                        </span>
                      </td>
                      <td class="book-row-actions">
                        <button type="button" (click)="platform.switchActivePlatformOperator(member)">Switch Persona</button>
                        <button type="button" (click)="platform.togglePlatformOperatorActive(member.id)">{{ member.active ? 'Disable' : 'Enable' }}</button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>

            <div class="book-cards">
              @for (member of platform.platformTeam(); track member.id) {
                <article class="book-card">
                  <div class="book-card-top">
                    <strong>{{ member.name }}</strong>
                    <span class="sa-pill" [class.is-active]="member.active" [class.is-suspended]="!member.active">{{ member.active ? 'Active' : 'Disabled' }}</span>
                  </div>
                  <p class="book-muted">{{ member.role }} · {{ member.title }}</p>
                  <p class="book-muted">{{ member.email }}</p>
                  <div class="book-row-actions">
                    <button type="button" (click)="platform.switchActivePlatformOperator(member)">Switch Persona</button>
                    <button type="button" (click)="platform.togglePlatformOperatorActive(member.id)">{{ member.active ? 'Disable' : 'Enable' }}</button>
                  </div>
                </article>
              }
            </div>
          }
        }

        @if (activeTab() === 'analytics') {
          <section class="stat-grid" aria-label="Gateway and terminal telemetry" style="grid-template-columns: repeat(4, minmax(0, 1fr));">
            <div class="stat"><span>Online Outlets</span><strong class="tabular">{{ platform.gatewayHealth().onlineOutlets }} / {{ platform.gatewayHealth().totalOutletsCount }}</strong><p class="book-muted">Live storefront nodes</p></div>
            <div class="stat"><span>POS Terminals</span><strong class="tabular">{{ platform.gatewayHealth().totalTerminals }}</strong><p class="book-muted">Connected counters</p></div>
            <div class="stat"><span>Aggregator Sync</span><strong class="tabular">{{ platform.gatewayHealth().syncedOutlets }} outlets</strong><p class="book-muted">Swiggy / Zomato feeds</p></div>
            <div class="stat"><span>Webhook Alerts</span><strong class="tabular">{{ platform.gatewayHealth().degradedWebhooks }}</strong><p class="book-muted">Degraded endpoints</p></div>
          </section>

          <section class="sa-analytics-grid">
            <article class="book-card">
              <div class="book-card-top">
                <h2 style="margin: 0; font-size: 1rem;">Plan Distribution &amp; MRR</h2>
                <span class="sa-pill is-trial tabular">Trial Pipeline: ₹{{ platform.fleetStats().trialPipelineMrr | number:'1.0-0' }}/mo</span>
              </div>
              @for (item of platform.planBreakdown(); track item.plan) {
                <div style="margin-top: 8px;">
                  <div style="display: flex; justify-content: space-between; font-size: 13px;">
                    <strong>{{ item.plan }} ({{ item.count }} restaurants · {{ item.percent }}%)</strong>
                    <span class="tabular">₹{{ item.activeMrr | number:'1.0-0' }}/mo</span>
                  </div>
                  <div class="sa-bar-track"><div class="sa-bar-fill" [style.width.%]="item.percent"></div></div>
                </div>
              }
            </article>

            <article class="book-card">
              <h2 style="margin: 0; font-size: 1rem;">Restaurant Format Footprint</h2>
              <p class="book-muted" style="margin: 0;">Live segment mix across all registered properties.</p>
              @for (fmt of platform.formatBreakdown(); track fmt.format) {
                <div class="log">
                  <span>{{ fmt.format }}</span>
                  <strong class="tabular">{{ fmt.count }} {{ fmt.count === 1 ? 'property' : 'properties' }}</strong>
                </div>
              }
            </article>
          </section>

          <!-- Onboarding & KYC Queue + Global Broadcast -->
          <section class="sa-analytics-grid">
            <article class="book-card">
              <div class="book-card-top">
                <div>
                  <h2 style="margin: 0; font-size: 1rem;">Onboarding &amp; KYC Queue</h2>
                  <p class="book-muted" style="margin: 2px 0 0;">Trials and unverified properties awaiting activation or review.</p>
                </div>
                <span class="sa-pill is-trial tabular">{{ platform.pendingOnboarding().length }} Pending</span>
              </div>
              @for (item of platform.pendingOnboarding(); track item.id) {
                <div class="log" style="align-items: center;">
                  <div>
                    <strong>{{ item.name }}</strong>
                    <div class="book-muted">{{ item.status }} · KYC: {{ item.kycStatus }} · {{ item.contactEmail }}</div>
                  </div>
                  <div class="book-row-actions">
                    <button type="button" (click)="selectedTenantId.set(item.id)">Review</button>
                    <button type="button" class="book-primary" (click)="approveOnboarding(item.id)">Verify &amp; Activate</button>
                  </div>
                </div>
              } @empty {
                <p class="book-muted" style="margin: 0;">All registered restaurants are verified and active.</p>
              }
            </article>

            <article class="book-card">
              <div class="book-card-top">
                <div>
                  <h2 style="margin: 0; font-size: 1rem;">Global Platform Broadcast</h2>
                  <p class="book-muted" style="margin: 2px 0 0;">Show a live maintenance or release notice across tenant desks.</p>
                </div>
                <span class="sa-pill" [class.is-active]="draftNotice.enabled">{{ draftNotice.enabled ? 'Live' : 'Off' }}</span>
              </div>
              <div class="sa-broadcast-form">
                <label>Notice Title<input [(ngModel)]="draftNotice.title" /></label>
                <label>Severity
                  <select [(ngModel)]="draftNotice.severity">
                    <option value="info">Info Notice</option>
                    <option value="warning">Urgent Maintenance</option>
                  </select>
                </label>
                <label style="grid-column: 1 / -1;">Message<input [(ngModel)]="draftNotice.message" /></label>
              </div>
              <div class="book-row-actions" style="justify-content: space-between; align-items: center;">
                <label style="display: inline-flex; align-items: center; gap: 8px; font-size: 13px; cursor: pointer;">
                  <input type="checkbox" [(ngModel)]="draftNotice.enabled" /> Enable across all restaurant views
                </label>
                <button type="button" class="book-primary" (click)="platform.saveAnnouncement(draftNotice)">Save Broadcast</button>
              </div>
            </article>
          </section>

          <!-- Tenant Support & Escalations Queue -->
          <section class="book-card">
            <div class="book-card-top" style="flex-wrap: wrap; gap: 10px;">
              <div>
                <h2 style="margin: 0; font-size: 1rem;">Tenant Support &amp; Escalations Queue</h2>
                <p class="book-muted" style="margin: 2px 0 0;">Cross-tenant hardware, KYC, billing, and upgrade requests handled by Platform Ops.</p>
              </div>
              <div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center;">
                <div class="cat-pills" role="group" aria-label="Ticket status filter">
                  @for (st of ['All', 'Open', 'In Progress', 'Resolved']; track st) {
                    <button type="button" [class.is-active]="ticketFilter === st" (click)="ticketFilter = $any(st)">{{ st }}</button>
                  }
                </div>
                <button type="button" class="book-primary" (click)="showTicketForm.set(!showTicketForm())">
                  {{ showTicketForm() ? 'Cancel' : '+ Log Escalation' }}
                </button>
              </div>
            </div>
            @if (showTicketForm()) {
              <div style="padding: 12px; border: 1px solid var(--border-hairline); border-radius: 8px; background: var(--bg-canvas); display: flex; flex-direction: column; gap: 10px;">
                @if (tktErr()) {
                  <p style="margin: 0; color: var(--status-danger-ink); font-size: 12.5px;">{{ tktErr() }}</p>
                }
                <div class="sa-team-form">
                  <label>Restaurant
                    <select [(ngModel)]="tktTenantId">
                      @for (t of platform.tenants(); track t.id) {
                        <option [value]="t.id">{{ t.name }}</option>
                      }
                    </select>
                  </label>
                  <label>Category
                    <select [(ngModel)]="tktCategory">
                      <option value="Hardware">Hardware</option>
                      <option value="Billing">Billing</option>
                      <option value="KYC & Setup">KYC &amp; Setup</option>
                      <option value="Upgrade">Upgrade</option>
                    </select>
                  </label>
                  <label>Priority
                    <select [(ngModel)]="tktPriority">
                      <option value="High">High</option>
                      <option value="Normal">Normal</option>
                    </select>
                  </label>
                  <label>Assign To
                    <select [(ngModel)]="tktAssignee">
                      @for (m of platform.platformTeam(); track m.id) {
                        <option [value]="m.name">{{ m.name }} ({{ m.role }})</option>
                      }
                    </select>
                  </label>
                </div>
                <div class="sa-broadcast-form" style="grid-template-columns: 1fr auto;">
                  <label>Escalation Summary<input [(ngModel)]="tktSubject" placeholder="e.g. Thermal KOT printer disconnect at Tonk Road kitchen" /></label>
                  <button type="button" class="book-primary" style="align-self: end;" (click)="submitTicket()">Create Ticket</button>
                </div>
              </div>
            }
            @for (tkt of filteredTickets(); track tkt.id) {
              <div class="log" style="align-items: center;">
                <div>
                  <strong>{{ tkt.subject }}</strong>
                  <div class="book-muted">
                    {{ tenantName(tkt.tenantId) }} · {{ tkt.category }} · {{ tkt.priority }} priority · Assigned to {{ tkt.assignee }} · {{ tkt.createdAt }}
                  </div>
                </div>
                <div class="book-row-actions" style="align-items: center;">
                  <span
                    class="sa-pill"
                    [class.is-active]="tkt.status === 'Resolved'"
                    [class.is-trial]="tkt.status === 'In Progress'"
                    [class.is-suspended]="tkt.status === 'Open'"
                  >
                    {{ tkt.status }}
                  </span>
                  <button type="button" (click)="selectedTenantId.set(tkt.tenantId)">Inspect Tenant</button>
                  @if (tkt.status !== 'In Progress' && tkt.status !== 'Resolved') {
                    <button type="button" (click)="platform.updateTicketStatus(tkt.id, 'In Progress')">Start</button>
                  }
                  @if (tkt.status !== 'Resolved') {
                    <button type="button" class="book-primary" (click)="platform.updateTicketStatus(tkt.id, 'Resolved')">Resolve</button>
                  } @else {
                    <button type="button" (click)="platform.updateTicketStatus(tkt.id, 'Open')">Reopen</button>
                  }
                </div>
              </div>
            } @empty {
              <p class="book-muted" style="margin: 0;">No support tickets match this status filter.</p>
            }
          </section>

          <section class="book-card">
            <div class="book-card-top" style="flex-wrap: wrap; gap: 10px;">
              <div>
                <h2 style="margin: 0; font-size: 1rem;">Live Platform Audit Log</h2>
                <p class="book-muted" style="margin: 2px 0 0;">Automatically records restaurant provisioning, admin updates, status changes, and overrides.</p>
              </div>
              <button type="button" (click)="exportAuditCsv()">Export Audit CSV</button>
            </div>
            <div class="cat-pills" role="group" aria-label="Audit category filter">
              @for (cat of auditCategories; track cat) {
                <button type="button" [class.is-active]="auditCategory === cat" (click)="auditCategory = cat">{{ cat }}</button>
              }
            </div>
            <div class="book-filters">
              <label class="book-search">
                Filter audit log
                <input type="text" [(ngModel)]="auditSearch" placeholder="Action, restaurant, actor, source..." />
              </label>
            </div>
            @for (line of filteredAudit(); track line.id) {
              <div class="log">
                <div>
                  <strong>{{ line.action }}</strong>
                  <div class="book-muted">{{ line.target }} · by {{ line.actor }} · {{ line.category || 'Platform' }}</div>
                </div>
                <span class="book-muted tabular">{{ line.timestamp }} · {{ line.source }}</span>
              </div>
            } @empty {
              <p class="book-empty">No audit events match that filter.</p>
            }
          </section>
        }

        @if (activeTab() === 'plans') {
          @let validation = planValidation();
          <section class="book-card">
            <div class="book-card-top" style="flex-wrap: wrap; gap: 10px; align-items: center;">
              <div>
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <h2 style="margin: 0; font-size: 1rem;">SaaS Plan Pricing &amp; Quota Editor</h2>
                  @if (plansDirty()) {
                    <span class="sa-pill is-trial">Unsaved changes</span>
                  }
                </div>
                <p class="book-muted" style="margin: 2px 0 0;">Whole numbers only. Enter 0 or leave a quota blank for Unlimited. Tier prices and caps must ascend Starter → Growth → Enterprise.</p>
              </div>
              <div class="book-row-actions">
                @if (plansDirty()) {
                  <button type="button" (click)="discardPlanEdits()">Discard Changes</button>
                }
                <button type="button" (click)="confirmResetPlans()">Reset Defaults</button>
                <button
                  type="button"
                  class="book-primary"
                  [disabled]="!validation.valid || !plansDirty()"
                  (click)="saveDraftPlans()"
                >
                  Save Plan Pricing
                </button>
              </div>
            </div>
            @if (!validation.valid) {
              <div class="sa-error-banner" role="alert">
                <strong>Fix before saving:</strong> {{ validation.summary.join(' ') }}
              </div>
            }
          </section>

          <section class="plan-grid">
            @for (plan of draftPlans; track plan.id) {
              @let count = planSubscriberCount(plan.id);
              @let priceErr = planFieldErr(plan.id, 'monthlyPrice');
              @let outletErr = planFieldErr(plan.id, 'outletsCap');
              @let seatErr = planFieldErr(plan.id, 'staffSeatsCap');
              @let orderErr = planFieldErr(plan.id, 'monthlyOrdersCap');
              <article class="plan">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <p class="book-kicker" style="margin: 0;">{{ plan.id }}</p>
                  <span class="sa-pill tabular">{{ count }} {{ count === 1 ? 'tenant' : 'tenants' }}</span>
                </div>
                <h2 class="tabular" style="margin: 2px 0;">
                  @if (isValidPriceDisplay(plan.monthlyPrice)) {
                    ₹{{ plan.monthlyPrice | number:'1.0-0' }}
                  } @else {
                    ₹—
                  }
                  <span class="book-muted">/ month</span>
                </h2>
                <p class="book-muted sa-plan-tagline">{{ plan.tagline }}</p>

                <div class="sa-plan-fields">
                  <label>
                    Monthly ₹
                    <input
                      type="number"
                      min="0"
                      max="500000"
                      step="100"
                      [(ngModel)]="plan.monthlyPrice"
                      (keydown)="guardIntegerKey($event)"
                      (beforeinput)="guardIntegerBeforeInput($event)"
                      [class.is-invalid]="!!priceErr"
                      class="tabular"
                    />
                    @if (priceErr) {
                      <span class="sa-field-err">{{ priceErr }}</span>
                    }
                  </label>
                  <label>
                    Outlets Cap
                    <input
                      type="number"
                      min="0"
                      max="10000"
                      step="1"
                      [(ngModel)]="plan.outletsCap"
                      (keydown)="guardIntegerKey($event)"
                      (beforeinput)="guardIntegerBeforeInput($event)"
                      [class.is-invalid]="!!outletErr"
                      placeholder="Unlimited"
                      class="tabular"
                    />
                    @if (outletErr) {
                      <span class="sa-field-err">{{ outletErr }}</span>
                    }
                  </label>
                  <label>
                    Staff Seats
                    <input
                      type="number"
                      min="0"
                      max="50000"
                      step="1"
                      [(ngModel)]="plan.staffSeatsCap"
                      (keydown)="guardIntegerKey($event)"
                      (beforeinput)="guardIntegerBeforeInput($event)"
                      [class.is-invalid]="!!seatErr"
                      placeholder="Unlimited"
                      class="tabular"
                    />
                    @if (seatErr) {
                      <span class="sa-field-err">{{ seatErr }}</span>
                    }
                  </label>
                  <label>
                    Orders / Mo
                    <input
                      type="number"
                      min="0"
                      max="10000000"
                      step="100"
                      [(ngModel)]="plan.monthlyOrdersCap"
                      (keydown)="guardIntegerKey($event)"
                      (beforeinput)="guardIntegerBeforeInput($event)"
                      [class.is-invalid]="!!orderErr"
                      placeholder="Unlimited"
                      class="tabular"
                    />
                    @if (orderErr) {
                      <span class="sa-field-err">{{ orderErr }}</span>
                    }
                  </label>
                </div>

                <ul>
                  <li class="book-muted" style="font-weight: 600; text-transform: uppercase; font-size: 11px; letter-spacing: 0.05em;">
                    Included modules ({{ featuresFor(planKey(plan.id)).length }})
                  </li>
                  @for (feature of featuresFor(planKey(plan.id)); track feature.id) {
                    <li>✓ {{ feature.name }}</li>
                  }
                </ul>
              </article>
            }
          </section>

          <section class="book-card">
            <div class="book-card-top" style="flex-wrap: wrap; gap: 10px; align-items: center;">
              <div>
                <h2 style="margin: 0; font-size: 1rem;">Fleet SaaS Invoices &amp; Collections Ledger</h2>
                <p class="book-muted tabular" style="margin: 2px 0 0;">
                  Collected: <strong>₹{{ platform.billingMetrics().collectedRevenue | number:'1.0-0' }}</strong> ·
                  Outstanding: <strong>₹{{ platform.billingMetrics().outstandingRevenue | number:'1.0-0' }}</strong> ·
                  Paying Tenants: <strong>{{ platform.billingMetrics().paidRatio }}%</strong>
                </p>
              </div>
              <div class="book-row-actions">
                <button type="button" (click)="platform.generateMonthlyRenewalBatch()">+ Generate Monthly Cycle</button>
                <select [(ngModel)]="invoiceFilter" aria-label="Invoice status filter" class="sa-select">
                  <option value="all">All Invoices ({{ platform.invoices().length }})</option>
                  <option value="Pending">Pending ({{ platform.pendingInvoicesCount() }})</option>
                  <option value="Paid">Paid</option>
                </select>
                <button type="button" (click)="exportBillingCsv()">Export Billing CSV</button>
              </div>
            </div>
            <div class="sa-quick-bill book-row-actions">
              <select [(ngModel)]="invoiceTenantId" aria-label="Select restaurant to bill" class="sa-select">
                @for (t of platform.tenants(); track t.id) {
                  <option [value]="t.id">{{ t.name }} ({{ t.plan }} · ₹{{ platform.planPrice(t.plan) | number:'1.0-0' }})</option>
                }
              </select>
              <button type="button" (click)="issueQuickInvoice('Pending')">+ Issue Pending Invoice</button>
              <button type="button" class="book-primary" (click)="issueQuickInvoice('Paid')">+ Record Paid Invoice</button>
            </div>

            <div class="book-table-wrap">
              <table class="book-table">
                <thead>
                  <tr>
                    <th>Invoice #</th>
                    <th>Restaurant</th>
                    <th>Plan</th>
                    <th>Issued</th>
                    <th class="is-num">Amount</th>
                    <th>Status</th>
                    <th class="is-num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  @for (inv of filteredInvoices(); track inv.id) {
                    <tr>
                      <td class="tabular sa-nowrap"><strong>{{ inv.invoiceNumber }}</strong></td>
                      <td>{{ tenantName(inv.tenantId) }}</td>
                      <td>{{ inv.plan }}</td>
                      <td class="tabular sa-nowrap">{{ inv.issuedDate }}</td>
                      <td class="is-num tabular sa-nowrap">₹{{ inv.amount | number:'1.0-0' }}</td>
                      <td>
                        <span class="sa-pill" [class.is-active]="inv.status === 'Paid'" [class.is-trial]="inv.status === 'Pending'">
                          {{ inv.status }}
                        </span>
                      </td>
                      <td class="book-row-actions">
                        @if (inv.status === 'Pending') {
                          <button type="button" class="book-primary" (click)="platform.markInvoicePaid(inv.id)">Mark Paid</button>
                        }
                        <button type="button" (click)="selectedTenantId.set(inv.tenantId)">Open Tenant</button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>

            <div class="book-cards">
              @for (inv of filteredInvoices(); track inv.id) {
                <article class="book-card">
                  <div class="book-card-top">
                    <strong class="tabular">{{ inv.invoiceNumber }}</strong>
                    <span class="sa-pill" [class.is-active]="inv.status === 'Paid'" [class.is-trial]="inv.status === 'Pending'">{{ inv.status }}</span>
                  </div>
                  <p class="book-muted">{{ tenantName(inv.tenantId) }} · {{ inv.plan }} · {{ inv.issuedDate }}</p>
                  <p class="tabular">₹{{ inv.amount | number:'1.0-0' }}</p>
                  <div class="book-row-actions">
                    @if (inv.status === 'Pending') {
                      <button type="button" class="book-primary" (click)="platform.markInvoicePaid(inv.id)">Mark Paid</button>
                    }
                    <button type="button" (click)="selectedTenantId.set(inv.tenantId)">Open Tenant</button>
                  </div>
                </article>
              }
            </div>
          </section>
        }

        @if (activeTab() === 'entitlements') {
          <section class="book-card">
            <div class="book-card-top">
              <div>
                <h2>Feature matrix</h2>
                <p class="book-muted">A switch locks or opens that feature for the plan. Use the Restaurants drawer for per-tenant overrides.</p>
              </div>
              <button type="button" (click)="entitlements.resetEntitlements()">Reset defaults</button>
            </div>
          </section>
          <div class="matrix-scroll">
            <table class="matrix">
              <thead>
                <tr>
                  <th>Feature</th>
                  <th>Module</th>
                  <th>Starter</th>
                  <th>Growth</th>
                  <th>Enterprise</th>
                  <th>This plan</th>
                </tr>
              </thead>
              <tbody>
                @for (feature of entitlements.entitlements(); track feature.id) {
                  <tr>
                    <td>
                      <strong>{{ feature.name }}</strong>
                      <div class="book-muted">{{ feature.description }}</div>
                    </td>
                    <td>{{ feature.module }}</td>
                    <td><button type="button" class="toggle" [class.is-on]="feature.starter" [attr.aria-pressed]="feature.starter" [attr.aria-label]="'Starter ' + feature.name" (click)="entitlements.toggleFeatureForPlan(feature.id, 'starter')"><app-icon [name]="feature.starter ? 'check' : 'x'" [size]="14"></app-icon></button></td>
                    <td><button type="button" class="toggle" [class.is-on]="feature.growth" [attr.aria-pressed]="feature.growth" [attr.aria-label]="'Growth ' + feature.name" (click)="entitlements.toggleFeatureForPlan(feature.id, 'growth')"><app-icon [name]="feature.growth ? 'check' : 'x'" [size]="14"></app-icon></button></td>
                    <td><button type="button" class="toggle" [class.is-on]="feature.enterprise" [attr.aria-pressed]="feature.enterprise" [attr.aria-label]="'Enterprise ' + feature.name" (click)="entitlements.toggleFeatureForPlan(feature.id, 'enterprise')"><app-icon [name]="feature.enterprise ? 'check' : 'x'" [size]="14"></app-icon></button></td>
                    <td>{{ entitlements.isFeatureEnabled(feature.id) ? 'On' : 'Locked' }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="feature-cards">
            @for (feature of entitlements.entitlements(); track feature.id) {
              <article class="book-card">
                <div class="book-card-top"><strong>{{ feature.name }}</strong><span>{{ feature.module }}</span></div>
                <p class="book-muted">{{ feature.description }}</p>
                <p>{{ entitlements.isFeatureEnabled(feature.id) ? 'On this plan' : 'Locked on this plan' }}</p>
                <div class="book-row-actions">
                  <button type="button" (click)="entitlements.toggleFeatureForPlan(feature.id, 'starter')">Starter {{ feature.starter ? 'on' : 'off' }}</button>
                  <button type="button" (click)="entitlements.toggleFeatureForPlan(feature.id, 'growth')">Growth {{ feature.growth ? 'on' : 'off' }}</button>
                  <button type="button" (click)="entitlements.toggleFeatureForPlan(feature.id, 'enterprise')">Enterprise {{ feature.enterprise ? 'on' : 'off' }}</button>
                </div>
              </article>
            }
          </div>
        }
      </div>

      <app-super-admin-register-modal
        [open]="showRegisterModal()"
        (close)="showRegisterModal.set(false)"
        (created)="openTab('tenants')"
      ></app-super-admin-register-modal>

      <app-super-admin-tenant-drawer
        [tenant]="selectedTenant()"
        (close)="selectedTenantId.set(null)"
      ></app-super-admin-tenant-drawer>
    }
  `,
})
export class SuperAdminComponent implements OnInit {
  readonly hospitality = inject(HospitalityService);
  readonly entitlements = inject(EntitlementsService);
  readonly platform = inject(PlatformAdminService);
  readonly roleService = inject(RoleService);
  private readonly exportService = inject(ExportService);
  private readonly router = inject(Router);

  activeTab = signal<SuperAdminTab>('tenants');
  adminView = signal<'tenants' | 'platform'>('tenants');
  showRegisterModal = signal(false);
  selectedTenantId = signal<string | null>(null);
  selectedTenantIds = signal<string[]>([]);
  platErr = signal<string | null>(null);
  showTicketForm = signal(false);
  tktErr = signal<string | null>(null);

  searchQuery = '';
  statusFilter: 'all' | Tenant['status'] = 'all';
  planFilter: 'all' | Tenant['plan'] = 'all';
  adminSearch = '';
  auditSearch = '';
  auditCategory: 'All' | NonNullable<PlatformAuditEntry['category']> = 'All';
  ticketFilter: 'All' | PlatformTicket['status'] = 'All';
  invoiceFilter: 'all' | 'Paid' | 'Pending' = 'all';
  invoiceTenantId = 'ten-1';
  readonly auditCategories: ('All' | NonNullable<PlatformAuditEntry['category']>)[] = [
    'All',
    'Provisioning',
    'Billing & Plans',
    'Admin Security',
    'Support',
    'Platform',
  ];

  platName = '';
  platEmail = '';
  platRole: PlatformOpsRole = 'Support Ops';
  platTitle = '';

  tktTenantId = 'ten-1';
  tktSubject = '';
  tktCategory: PlatformTicket['category'] = 'Hardware';
  tktPriority: PlatformTicket['priority'] = 'Normal';
  tktAssignee = 'Tanvi Deshmukh';

  draftPlans: PlatformPlanConfig[] = [];
  draftNotice: PlatformAnnouncement = { enabled: false, title: '', message: '', severity: 'info' };

  filteredAudit(): PlatformAuditEntry[] {
    const q = (this.auditSearch || this.hospitality.searchQuery()).trim().toLowerCase();
    return this.platform.auditLog().filter((entry) => {
      if (this.auditCategory !== 'All' && (entry.category || 'Platform') !== this.auditCategory) return false;
      if (!q) return true;
      return (
        entry.action.toLowerCase().includes(q) ||
        entry.target.toLowerCase().includes(q) ||
        entry.actor.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q)
      );
    });
  }

  filteredTickets(): PlatformTicket[] {
    const q = this.hospitality.searchQuery().trim().toLowerCase();
    return this.platform.tickets().filter((tkt) => {
      if (this.ticketFilter !== 'All' && tkt.status !== this.ticketFilter) return false;
      if (!q) return true;
      return (
        tkt.subject.toLowerCase().includes(q) ||
        tkt.assignee.toLowerCase().includes(q) ||
        tkt.category.toLowerCase().includes(q) ||
        this.tenantName(tkt.tenantId).toLowerCase().includes(q)
      );
    });
  }

  filteredInvoices() {
    const q = this.hospitality.searchQuery().trim().toLowerCase();
    return this.platform.invoices().filter((inv) => {
      if (this.invoiceFilter !== 'all' && inv.status !== this.invoiceFilter) return false;
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.plan.toLowerCase().includes(q) ||
        this.tenantName(inv.tenantId).toLowerCase().includes(q)
      );
    });
  }

  readonly selectedTenant = computed(() => {
    const id = this.selectedTenantId();
    if (!id) return null;
    return this.platform.tenants().find((t) => t.id === id) || null;
  });

  filteredTenants(): Tenant[] {
    const q = (this.searchQuery || this.hospitality.searchQuery()).trim().toLowerCase();
    return this.platform.tenants().filter((t) => {
      if (this.statusFilter !== 'all' && t.status !== this.statusFilter) return false;
      if (this.planFilter !== 'all' && t.plan !== this.planFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        (t.slug || '').toLowerCase().includes(q) ||
        (t.city || '').toLowerCase().includes(q) ||
        t.legalEntity.toLowerCase().includes(q) ||
        t.contactEmail.toLowerCase().includes(q) ||
        (t.primaryAdminName || '').toLowerCase().includes(q)
      );
    });
  }

  filteredAdmins() {
    const q = (this.adminSearch || this.hospitality.searchQuery()).trim().toLowerCase();
    return this.platform.admins().filter((a) => {
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        a.phone.toLowerCase().includes(q) ||
        this.tenantName(a.tenantId).toLowerCase().includes(q)
      );
    });
  }

  constructor() {
    effect(() => {
      this.draftPlans = this.platform.planConfigs().map((p) => ({ ...p }));
      this.draftNotice = { ...this.platform.announcement() };
    });
  }

  ngOnInit() {
    this.syncTab(this.router.url);
    this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) this.syncTab(event.urlAfterRedirects);
    });
  }

  title(): string {
    if (this.activeTab() === 'admins') return 'Admins & Platform Team';
    if (this.activeTab() === 'entitlements') return 'Entitlements';
    if (this.activeTab() === 'plans') return 'Plans & Billing';
    if (this.activeTab() === 'analytics') return 'Ops, KYC & Audit';
    return 'Registered Restaurants';
  }

  switchToLogin() {
    this.router.navigateByUrl('/login');
  }

  addPlatformMember() {
    this.platErr.set(null);
    const res = this.platform.addPlatformOperator({
      name: this.platName,
      email: this.platEmail,
      role: this.platRole,
      title: this.platTitle,
    });
    if (!res.success) {
      this.platErr.set(res.error || 'Could not add platform user.');
      return;
    }
    this.platName = '';
    this.platEmail = '';
    this.platTitle = '';
  }

  exportAdminsCsv() {
    this.exportService.downloadCsv(
      'platform-restaurant-admins',
      ['Name', 'Restaurant', 'Email', 'Phone', 'Title', 'PIN', 'Active'],
      this.filteredAdmins().map((a) => [a.name, this.tenantName(a.tenantId), a.email, a.phone, a.title, a.pin, a.active ? 'Active' : 'Disabled'])
    );
  }

  exportBillingCsv() {
    this.exportService.downloadCsv(
      'platform-saas-invoices',
      ['Invoice', 'Restaurant', 'Plan', 'Amount', 'Status', 'Issued Date'],
      this.filteredInvoices().map((i) => [i.invoiceNumber, this.tenantName(i.tenantId), i.plan, i.amount, i.status, i.issuedDate])
    );
  }

  issueQuickInvoice(status: 'Paid' | 'Pending') {
    if (!this.invoiceTenantId) return;
    this.platform.recordInvoice(this.invoiceTenantId, status);
  }

  isTenantSelected(id: string): boolean {
    return this.selectedTenantIds().includes(id);
  }

  toggleSelectTenant(id: string) {
    const curr = this.selectedTenantIds();
    this.selectedTenantIds.set(curr.includes(id) ? curr.filter((x) => x !== id) : [...curr, id]);
  }

  allFilteredSelected(): boolean {
    const rows = this.filteredTenants();
    return rows.length > 0 && rows.every((t) => this.selectedTenantIds().includes(t.id));
  }

  toggleSelectAll() {
    const rows = this.filteredTenants();
    this.selectedTenantIds.set(this.allFilteredSelected() ? [] : rows.map((t) => t.id));
  }

  bulkActivate() {
    this.platform.bulkUpdateStatus(this.selectedTenantIds(), 'Active');
    this.selectedTenantIds.set([]);
  }

  bulkSuspend() {
    this.platform.bulkUpdateStatus(this.selectedTenantIds(), 'Suspended');
    this.selectedTenantIds.set([]);
  }

  bulkExtendSelectedTrial() {
    this.platform.bulkExtendTrial(this.selectedTenantIds(), 14);
    this.selectedTenantIds.set([]);
  }

  exportSelectedTenantsCsv() {
    const chosen = new Set(this.selectedTenantIds());
    const rows = this.platform.tenants().filter((t) => chosen.has(t.id));
    this.exportService.downloadCsv(
      'selected-restaurants',
      ['Name', 'Slug', 'City', 'Plan', 'Status', 'Outlets', 'Users', 'MRR', 'Email'],
      rows.map((t) => [t.name, t.slug || '', t.city || '', t.plan, t.status, t.outletsCount, t.activeUsers, t.mrr, t.contactEmail])
    );
  }

  trialCountdownLabel(trialEndsAt?: string): string | null {
    const days = this.platform.trialDaysRemaining(trialEndsAt);
    if (days === null) return null;
    if (days < 0) return 'Expired trial';
    if (days === 0) return 'Ends today';
    return `${days}d left`;
  }

  submitTicket() {
    this.tktErr.set(null);
    const res = this.platform.createTicket({
      tenantId: this.tktTenantId,
      subject: this.tktSubject,
      category: this.tktCategory,
      priority: this.tktPriority,
      assignee: this.tktAssignee,
    });
    if (!res.success) {
      this.tktErr.set(res.error || 'Could not log escalation.');
      return;
    }
    this.tktSubject = '';
    this.showTicketForm.set(false);
  }

  tenantName(tenantId: string): string {
    return this.platform.tenants().find((t) => t.id === tenantId)?.name || tenantId;
  }

  planKey(id: PlatformPlanConfig['id']): 'starter' | 'growth' | 'enterprise' {
    return id.toLowerCase() as 'starter' | 'growth' | 'enterprise';
  }

  planSubscriberCount(id: PlatformPlanConfig['id']): number {
    return this.platform.tenants().filter((t) => t.plan === id).length;
  }

  planValidation() {
    return this.platform.validatePlanConfigs(this.draftPlans);
  }

  planFieldErr(planId: PlatformPlanConfig['id'], field: string): string | null {
    return this.planValidation().fieldErrors[`${planId}.${field}`] || null;
  }

  isValidPriceDisplay(val: unknown): boolean {
    return val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val)) && Number(val) >= 0;
  }

  plansDirty(): boolean {
    const saved = this.platform.planConfigs();
    if (saved.length !== this.draftPlans.length) return false;
    const normCap = (v: unknown) => (v === null || v === undefined || v === '' || Number(v) === 0 ? null : Number(v));
    return this.draftPlans.some((d, i) => {
      const s = saved[i];
      const rawPrice: unknown = d.monthlyPrice;
      const priceChanged = rawPrice === null || rawPrice === undefined || rawPrice === '' || Number(rawPrice) !== s.monthlyPrice;
      return (
        priceChanged ||
        normCap(d.outletsCap) !== normCap(s.outletsCap) ||
        normCap(d.staffSeatsCap) !== normCap(s.staffSeatsCap) ||
        normCap(d.monthlyOrdersCap) !== normCap(s.monthlyOrdersCap)
      );
    });
  }

  guardIntegerKey(event: KeyboardEvent) {
    if (['-', '+', 'e', 'E', '.'].includes(event.key)) {
      event.preventDefault();
    }
  }

  guardIntegerBeforeInput(event: InputEvent) {
    if (event.data && /[^0-9]/.test(event.data)) {
      event.preventDefault();
    }
  }

  saveDraftPlans() {
    this.platform.savePlanConfigs(this.draftPlans);
  }

  discardPlanEdits() {
    this.draftPlans = this.platform.planConfigs().map((p) => ({ ...p }));
  }

  confirmResetPlans() {
    if (confirm('Reset Starter, Growth, and Enterprise pricing & quotas back to platform defaults? Active tenant MRRs will recalculate.')) {
      this.platform.resetPlanConfigs();
    }
  }

  approveOnboarding(tenantId: string) {
    this.platform.verifyTenantKyc(tenantId, 'Verified');
    this.platform.updateTenant(tenantId, { status: 'Active' });
  }

  featuresFor(plan: 'starter' | 'growth' | 'enterprise'): FeatureEntitlement[] {
    return this.entitlements.entitlements().filter((feature) => feature[plan]);
  }

  openTab(tab: SuperAdminTab) {
    this.activeTab.set(tab);
    this.router.navigateByUrl(`/super-admin/${tab}`);
  }

  toggleTenantStatus(tenant: Tenant) {
    const next = tenant.status === 'Active' ? 'Suspended' : 'Active';
    this.platform.updateTenant(tenant.id, { status: next });
  }

  previewTenant(tenant: Tenant) {
    this.platform.previewAsTenant(tenant);
    this.router.navigateByUrl('/dashboard');
  }

  resetPin(adminId: string) {
    const nextPin = String(Math.floor(4000 + Math.random() * 5000));
    this.platform.resetAdminPin(adminId, nextPin);
  }

  exportTenantsCsv() {
    this.exportService.downloadCsv(
      'platform-restaurants',
      ['Name', 'Slug', 'City', 'Format', 'Plan', 'Status', 'Outlets', 'Users', 'MRR', 'Primary Admin', 'Email'],
      this.filteredTenants().map((t) => [
        t.name,
        t.slug || '',
        t.city || '',
        t.format || '',
        t.plan,
        t.status,
        t.outletsCount,
        t.activeUsers,
        t.mrr,
        t.primaryAdminName || '',
        t.contactEmail,
      ])
    );
  }

  exportAuditCsv() {
    this.exportService.downloadCsv(
      'platform-audit-log',
      ['Timestamp', 'Actor', 'Action', 'Target', 'Source'],
      this.filteredAudit().map((a) => [a.timestamp, a.actor, a.action, a.target, a.source])
    );
  }

  private syncTab(url: string) {
    const path = url.split('?')[0];
    if (path.endsWith('/admins')) this.activeTab.set('admins');
    else if (path.endsWith('/entitlements')) this.activeTab.set('entitlements');
    else if (path.endsWith('/plans')) this.activeTab.set('plans');
    else if (path.endsWith('/analytics')) this.activeTab.set('analytics');
    else this.activeTab.set('tenants');
  }
}
