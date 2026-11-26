import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { EntitlementsService } from '../../services/entitlements.service';
import { formatIn } from '../../in-number';
import { RoleService } from '../../services/role.service';
import { IconComponent } from '../shared/icon.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';
import { ToastService } from '../../services/toast.service';

interface InvoiceRow {
  number: string;
  period: string;
  plan: string;
  amount: number;
  status: string;
}

@Component({
  selector: 'app-billing',
  standalone: true,
  imports: [CommonModule, IconComponent, RoleGuardGateComponent],
  styles: [`
    :host { display: block; min-width: 0; max-width: 100%; }
    .book-page { min-width: 0; max-width: 100%; }
    .plan-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    .plan {
      display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 16px;
      background: var(--bg-surface); border: 1px solid var(--border-hairline); border-radius: 10px;
    }
    .plan.is-current { border-color: var(--accent-primary); background: #F8F1EA; }
    .plan h2 { margin: 0; font-size: 1.35rem; }
    .plan ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
    .plan li { display: flex; gap: 8px; align-items: flex-start; }
    .plan li.is-off { color: var(--ink-muted); }
    .plan button, .ledger {
      min-height: 44px; padding: 0 12px; border-radius: var(--radius-pill);
      border: 1px solid var(--border-hairline); background: var(--bg-surface); color: var(--ink-secondary); font: inherit; cursor: pointer;
    }
    .ledger { display: inline-flex; align-items: center; border-radius: 999px; background: #E7F6EE; color: #14532D; border-color: #BBF7D0; cursor: default; }
    .usage { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    .track { height: 8px; border-radius: 999px; background: var(--bg-muted); overflow: hidden; }
    .track i { display: block; height: 100%; background: var(--accent-primary); }
    .usage-top { display: flex; justify-content: space-between; gap: 8px; }
    @media (max-width: 1024px) {
      .plan-grid, .usage { grid-template-columns: 1fr; }
    }
  `],
  template: `
    @if (!roleService.isManager()) {
      <app-role-guard-gate requiredRole="General Manager"></app-role-guard-gate>
    } @else {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">Active subscription · next renewal 14 Dec 2026</p>
            <h1 class="book-title">Billing</h1>
          </div>
          <div class="book-actions">
            @if (entitlements.currentPlan() !== 'Enterprise') {
              <button type="button" class="book-primary" (click)="upgradeToEnterprise()">Upgrade to Enterprise</button>
            } @else {
              <span class="ledger">Enterprise is active</span>
            }
          </div>
        </header>

        <section class="book-card">
          <p class="book-kicker">Current tier · renews by UPI autopay</p>
          <h2>{{ entitlements.currentPlan() }}</h2>
          <p>Dining, the kitchen pass, stock, and guest rewards for the Jaipur outlets.</p>
          <p class="book-muted">Demonstration figures. Not counted from this outlet's book.</p>
          <div class="usage" aria-label="Usage">
            <div>
              <div class="usage-top"><span>Licensed outlets</span><strong class="tabular">{{ demoUsage.outlets | number:'1.0-0' }} of {{ capLabel(entitlements.limitsFor().outlets) }}</strong></div>
              <div class="track"><i [style.width.%]="meter(demoUsage.outlets, entitlements.limitsFor().outlets)"></i></div>
            </div>
            <div>
              <div class="usage-top"><span>Staff seats</span><strong class="tabular">{{ demoUsage.staffSeats | number:'1.0-0' }} of {{ capLabel(entitlements.limitsFor().staffSeats) }}</strong></div>
              <div class="track"><i [style.width.%]="meter(demoUsage.staffSeats, entitlements.limitsFor().staffSeats)"></i></div>
            </div>
            <div>
              <div class="usage-top"><span>Dining orders this month</span><strong class="tabular">{{ demoUsage.monthlyOrders | number:'1.0-0' }} of {{ capLabel(entitlements.limitsFor().monthlyOrders) }}</strong></div>
              <div class="track"><i [style.width.%]="meter(demoUsage.monthlyOrders, entitlements.limitsFor().monthlyOrders)"></i></div>
            </div>
          </div>
        </section>

        <section class="plan-grid" aria-label="Plans">
          <article class="plan" [class.is-current]="entitlements.currentPlan() === 'Starter'">
            <p class="book-kicker">{{ entitlements.currentPlan() === 'Starter' ? 'Active' : 'Entry' }}</p>
            <h2>Starter</h2>
            <p class="tabular">₹2,499 <span class="book-muted">/ month</span></p>
            <p>A single café that needs a fast register.</p>
            <ul>
              <li><app-icon name="check" [size]="16"></app-icon><span>High-speed POS terminal</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Menu and variants</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Daily sales report</span></li>
              <li class="is-off"><app-icon name="x" [size]="16"></app-icon><span>Kitchen display</span></li>
              <li class="is-off"><app-icon name="x" [size]="16"></app-icon><span>Inventory</span></li>
              <li class="is-off"><app-icon name="x" [size]="16"></app-icon><span>Hotel rooms</span></li>
            </ul>
            <button type="button" (click)="changePlan('Starter')">{{ entitlements.currentPlan() === 'Starter' ? 'Current tier' : 'Move to Starter' }}</button>
          </article>
          <article class="plan" [class.is-current]="entitlements.currentPlan() === 'Growth'">
            <p class="book-kicker">{{ entitlements.currentPlan() === 'Growth' ? 'Current plan' : 'For several outlets' }}</p>
            <h2>Growth</h2>
            <p class="tabular">₹6,999 <span class="book-muted">/ month</span></p>
            <p>Up to five outlets, the pass, and the front desk.</p>
            <ul>
              <li><app-icon name="check" [size]="16"></app-icon><span>Everything in Starter</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Live kitchen display</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Stock and wastage</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Guest book and coupons</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Hotel front desk</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Five licensed outlets</span></li>
            </ul>
            <button type="button" class="book-primary" (click)="changePlan('Growth')">{{ entitlements.currentPlan() === 'Growth' ? 'Current tier' : 'Switch to Growth' }}</button>
          </article>
          <article class="plan" [class.is-current]="entitlements.currentPlan() === 'Enterprise'">
            <p class="book-kicker">{{ entitlements.currentPlan() === 'Enterprise' ? 'Active' : 'Group' }}</p>
            <h2>Enterprise</h2>
            <p class="tabular">₹18,999 <span class="book-muted">/ month</span></p>
            <p>Hotel groups and a full night audit.</p>
            <ul>
              <li><app-icon name="check" [size]="16"></app-icon><span>Everything in Growth</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Unlimited outlets</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Folio and night audit</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Accounting webhooks</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Role audit</span></li>
              <li><app-icon name="check" [size]="16"></app-icon><span>Named account manager</span></li>
            </ul>
            <button type="button" class="book-primary" (click)="changePlan('Enterprise')">{{ entitlements.currentPlan() === 'Enterprise' ? 'Current tier' : 'Upgrade to Enterprise' }}</button>
          </article>
        </section>

        <section>
          <h2 class="book-title" style="font-size: 1.35rem">Invoices</h2>
          <div class="book-table-wrap">
            <table class="book-table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Period</th>
                  <th>Plan</th>
                  <th class="is-num">Amount</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (invoice of invoices; track invoice.number) {
                  <tr>
                    <td class="tabular">{{ invoice.number }}</td>
                    <td>{{ invoice.period }}</td>
                    <td>{{ invoice.plan }}</td>
                    <td class="is-num tabular">₹{{ invoice.amount | number:'1.2-2' }}</td>
                    <td>{{ invoice.status }}</td>
                    <td class="book-row-actions"><button type="button" (click)="downloadReceipt(invoice.number)">Download</button></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="book-cards">
            @for (invoice of invoices; track invoice.number) {
              <article class="book-card">
                <div class="book-card-top"><strong class="tabular">{{ invoice.number }}</strong><span>{{ invoice.status }}</span></div>
                <p>{{ invoice.plan }}</p>
                <p class="book-muted">{{ invoice.period }} · ₹{{ invoice.amount | number:'1.2-2' }}</p>
                <div class="book-row-actions"><button type="button" (click)="downloadReceipt(invoice.number)">Download</button></div>
              </article>
            }
          </div>
        </section>
      </div>
    }
  `,
})
export class BillingComponent {
  /** Labelled demonstration usage. The caps come from PLAN_LIMITS. */
  readonly demoUsage = { outlets: 3, staffSeats: 14, monthlyOrders: 1842 };
  readonly invoices: InvoiceRow[] = [
    { number: 'INV-2026-11-042', period: '14 Nov 2026 – 13 Dec 2026', plan: 'Growth Plan (5 Outlets)', amount: 6999, status: 'Paid' },
    { number: 'INV-2026-10-039', period: '14 Oct 2026 – 13 Nov 2026', plan: 'Growth Plan (5 Outlets)', amount: 6999, status: 'Paid' },
  ];

  constructor(
    public entitlements: EntitlementsService,
    public roleService: RoleService,
    private toast: ToastService
  ) {}

  capLabel(limit: number | null): string {
    return limit == null ? 'Unlimited' : formatIn(limit, 0, 0);
  }

  meter(used: number, limit: number | null): number {
    if (!limit) return 100;
    return Math.min(100, Math.round((used / limit) * 100));
  }

  upgradeToEnterprise() {
    this.entitlements.setPlan('Enterprise');
    this.toast.success('Upgraded to Enterprise', 'Enterprise features, PMS Folio, and multi-unit governance unlocked!');
  }

  changePlan(plan: 'Starter' | 'Growth' | 'Enterprise') {
    this.entitlements.setPlan(plan);
    this.toast.success('Plan Updated', `HospitalityOS tier changed to ${plan}.`);
  }

  downloadReceipt(invNum: string) {
    this.toast.info('Downloading Invoice', `Generated official tax invoice PDF for ${invNum}.`);
  }
}
