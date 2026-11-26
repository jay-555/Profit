import { Component, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { HospitalityService } from '../../services/hospitality.service';
import { EntitlementsService, PLAN_LIMITS } from '../../services/entitlements.service';
import { formatIn } from '../../in-number';
import { FeatureEntitlement, Tenant } from '../../models/hospitality.model';
import { RoleService } from '../../services/role.service';
import { IconComponent } from '../shared/icon.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';

@Component({
  selector: 'app-super-admin',
  standalone: true,
  imports: [CommonModule, IconComponent, RoleGuardGateComponent],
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
    .toggle { min-width: 44px; min-height: 44px; border-radius: 8px; border: 1px solid var(--border-hairline); background: var(--bg-canvas); color: var(--ink-primary); }
    .toggle.is-on { background: #E7F6EE; color: #14532D; border-color: #BBF7D0; }
    .plan-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    .plan { padding: 16px; border: 1px solid var(--border-hairline); border-radius: 10px; background: var(--bg-surface); }
    .plan ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
    .log { display: flex; justify-content: space-between; gap: 12px; padding: 10px 0; border-top: 1px solid var(--border-hairline); }
    .feature-cards { display: none; }
    @media (max-width: 1024px) {
      .stat-grid, .plan-grid { grid-template-columns: 1fr 1fr; }
      .matrix-scroll { display: none; }
      .feature-cards { display: flex; flex-direction: column; gap: 10px; }
    }
    @media (max-width: 640px) { .stat-grid, .plan-grid { grid-template-columns: 1fr; } }
  `],
  template: `
    @if (!roleService.isManager()) {
      <app-role-guard-gate requiredRole="General Manager"></app-role-guard-gate>
    } @else if (!hospitality.isSuperAdmin()) {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">Restaurant desk</p>
            <h1 class="book-title">Platform</h1>
          </div>
          <div class="book-actions">
            <button type="button" class="book-primary" (click)="hospitality.toggleSuperAdmin()">Open platform desk</button>
          </div>
        </header>
        <p class="book-empty">Tenants, plans, and feature switches stay on the platform desk.</p>
      </div>
    } @else {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">Platform desk · {{ roleService.currentUser().name }}</p>
            <h1 class="book-title">{{ title() }}</h1>
          </div>
          <div class="book-actions">
            <button type="button" (click)="hospitality.toggleSuperAdmin()">Restaurant view</button>
          </div>
        </header>

        <div class="cat-pills" role="tablist" aria-label="Platform">
          <button type="button" role="tab" [class.is-active]="activeTab() === 'entitlements'" [attr.aria-selected]="activeTab() === 'entitlements'" (click)="openTab('entitlements')">Entitlements</button>
          <button type="button" role="tab" [class.is-active]="activeTab() === 'tenants'" [attr.aria-selected]="activeTab() === 'tenants'" (click)="openTab('tenants')">Tenants {{ hospitality.tenants().length | number:'1.0-0' }}</button>
          <button type="button" role="tab" [class.is-active]="activeTab() === 'plans'" [attr.aria-selected]="activeTab() === 'plans'" (click)="openTab('plans')">Plans</button>
          <button type="button" role="tab" [class.is-active]="activeTab() === 'analytics'" [attr.aria-selected]="activeTab() === 'analytics'" (click)="openTab('analytics')">Analytics</button>
        </div>

        @if (activeTab() === 'analytics') {
          <p class="book-muted">Demonstration figures. Not counted from the tenant list below.</p>
          <section class="stat-grid" aria-label="Fleet">
            <div class="stat"><span>Tenants</span><strong class="tabular">48</strong><p class="book-muted">+4 this month</p></div>
            <div class="stat"><span>Paying</span><strong class="tabular">44</strong><p class="book-muted">91.6% paying</p></div>
            <div class="stat"><span>MRR</span><strong class="tabular">₹3,42,000</strong><p class="book-muted">18.2% run-rate</p></div>
            <div class="stat"><span>Outlets</span><strong class="tabular">142</strong><p class="book-muted">12 cities</p></div>
            <div class="stat"><span>Users</span><strong class="tabular">890</strong><p class="book-muted">Captains, chefs, managers</p></div>
            <div class="stat"><span>Trials</span><strong class="tabular">4</strong><p class="book-muted">14-day trials</p></div>
          </section>
          <section class="book-card">
            <h2>Audit</h2>
            @for (line of audit; track line.event) {
              <div class="log">
                <span>{{ line.event }}</span>
                <span class="book-muted">{{ line.source }}</span>
              </div>
            }
          </section>
        }

        @if (activeTab() === 'plans') {
          <section class="plan-grid">
            @for (plan of plans; track plan.id) {
              <article class="plan">
                <p class="book-kicker">{{ plan.name }}</p>
                <h2 class="tabular">₹{{ plan.price | number:'1.0-0' }} <span class="book-muted">/ month</span></h2>
                <p class="book-muted">{{ planLimits(plan.id) }}</p>
                <ul>
                  @for (feature of featuresFor(plan.id); track feature.id) {
                    <li>{{ feature.name }}</li>
                  }
                </ul>
              </article>
            }
          </section>
        }

        @if (activeTab() === 'entitlements') {
          <section class="book-card">
            <div class="book-card-top">
              <div>
                <h2>Feature matrix</h2>
                <p class="book-muted">A switch locks or opens that feature for the plan. The live column follows the restaurant's current plan.</p>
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

        @if (activeTab() === 'tenants') {
          <div class="book-table-wrap">
            <table class="book-table">
              <thead>
                <tr>
                  <th>Tenant</th>
                  <th>Plan</th>
                  <th class="is-num">Outlets</th>
                  <th class="is-num">Staff</th>
                  <th class="is-num">MRR</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (tenant of hospitality.tenants(); track tenant.id) {
                  <tr>
                    <td>
                      <div>{{ tenant.name }}</div>
                      <div class="book-muted">{{ tenant.legalEntity }} · {{ tenant.contactEmail }}</div>
                    </td>
                    <td>{{ tenant.plan }}</td>
                    <td class="is-num tabular">{{ tenant.outletsCount | number:'1.0-0' }}</td>
                    <td class="is-num tabular">{{ tenant.activeUsers | number:'1.0-0' }}</td>
                    <td class="is-num tabular">₹{{ tenant.mrr | number:'1.0-0' }}</td>
                    <td>{{ tenant.status }}</td>
                    <td class="book-row-actions"><button type="button" (click)="toggleTenantStatus(tenant)">{{ tenant.status === 'Active' ? 'Suspend' : 'Activate' }}</button></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="book-cards">
            @for (tenant of hospitality.tenants(); track tenant.id) {
              <article class="book-card">
                <div class="book-card-top"><strong>{{ tenant.name }}</strong><span>{{ tenant.status }}</span></div>
                <p class="book-muted">{{ tenant.legalEntity }} · {{ tenant.plan }}</p>
                <p class="tabular">{{ tenant.outletsCount | number:'1.0-0' }} outlets · {{ tenant.activeUsers | number:'1.0-0' }} staff · ₹{{ tenant.mrr | number:'1.0-0' }} / month</p>
                <div class="book-row-actions"><button type="button" (click)="toggleTenantStatus(tenant)">{{ tenant.status === 'Active' ? 'Suspend' : 'Activate' }}</button></div>
              </article>
            }
          </div>
        }
      </div>
    }
  `,
})
export class SuperAdminComponent implements OnInit {
  activeTab = signal<'entitlements' | 'tenants' | 'plans' | 'analytics'>('entitlements');
  readonly plans = [
    { id: 'starter' as const, name: 'Starter', price: 2499 },
    { id: 'growth' as const, name: 'Growth', price: 6999 },
    { id: 'enterprise' as const, name: 'Enterprise', price: 18999 },
  ];
  readonly audit = [
    { event: '[2026-11-24 13:14:02] SuperAdmin Lucky Jain toggled feature feat-kds -> ENABLED for Growth Tier', source: 'IP: 103.24.188.12 (Jaipur, IN)' },
    { event: '[2026-11-24 12:48:19] Order #HOS-2481 settled for ₹1,265 via UPI (Ref: 432890123)', source: 'POS-TERMINAL-01' },
    { event: '[2026-11-24 11:30:45] Tenant The Royal Amber Group upgraded subscription to Growth Plan', source: 'Gateway: Razorpay Subscriptions' },
    { event: '[2026-11-24 09:15:00] Daily Night Audit & Housekeeping Reset completed across 32 Rooms', source: 'PMS-CRON-ENGINE' },
  ];

  constructor(
    public hospitality: HospitalityService,
    public entitlements: EntitlementsService,
    public roleService: RoleService,
    private router: Router
  ) {}

  ngOnInit() {
    this.syncTab(this.router.url);
    this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) this.syncTab(event.urlAfterRedirects);
    });
  }

  title(): string {
    if (this.activeTab() === 'tenants') return 'Tenants';
    if (this.activeTab() === 'plans') return 'Plans';
    if (this.activeTab() === 'analytics') return 'Analytics';
    return 'Entitlements';
  }

  planLimits(id: 'starter' | 'growth' | 'enterprise'): string {
    const plan = id === 'starter' ? 'Starter' : id === 'growth' ? 'Growth' : 'Enterprise';
    const limits = PLAN_LIMITS[plan];
    const cap = (value: number | null) => (value == null ? 'Unlimited' : formatIn(value, 0, 0));
    return `${cap(limits.outlets)} outlets · ${cap(limits.staffSeats)} staff seats · ${cap(limits.monthlyOrders)} orders a month`;
  }

  featuresFor(plan: 'starter' | 'growth' | 'enterprise'): FeatureEntitlement[] {
    return this.entitlements.entitlements().filter((feature) => feature[plan]);
  }

  openTab(tab: 'entitlements' | 'tenants' | 'plans' | 'analytics') {
    this.router.navigateByUrl(`/super-admin/${tab}`);
  }

  toggleTenantStatus(tenant: Tenant) {
    const next = tenant.status === 'Active' ? 'Suspended' : 'Active';
    this.hospitality.setTenantStatus(tenant.id, next);
  }

  private syncTab(url: string) {
    const path = url.split('?')[0];
    if (path.endsWith('/tenants')) this.activeTab.set('tenants');
    else if (path.endsWith('/plans')) this.activeTab.set('plans');
    else if (path.endsWith('/analytics')) this.activeTab.set('analytics');
    else this.activeTab.set('entitlements');
  }
}
