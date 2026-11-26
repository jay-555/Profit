import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HospitalityService } from '../../services/hospitality.service';
import { RoleService } from '../../services/role.service';
import { IconComponent } from '../shared/icon.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';
import { ToastService } from '../../services/toast.service';
import { formatIn } from '../../in-number';

@Component({
  selector: 'app-loyalty',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent, RoleGuardGateComponent],
  styles: [`
    :host { display: block; min-width: 0; max-width: 100%; }
    .guest-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .guest-stat { padding: 12px; border: 1px solid var(--border-hairline); border-radius: 8px; background: var(--bg-surface); }
    .guest-stat span { display: block; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); }
    @media (max-width: 768px) { .guest-stats { grid-template-columns: 1fr 1fr; } }
    .book-page { min-width: 0; max-width: 100%; }
    .tier-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    .tier-card {
      display: flex; flex-direction: column; gap: 8px; padding: 16px; min-height: 220px;
      background: var(--bg-surface); border: 1px solid var(--border-hairline); border-radius: 10px;
      border-top: 3px solid var(--ink-muted);
    }
    .tier-card.is-gold { border-top-color: var(--accent-primary); background: #F8F1EA; }
    .tier-card.is-platinum { border-top-color: var(--ink-primary); }
    .tier-card h2 { margin: 0; font-size: 1.35rem; letter-spacing: -0.02em; }
    .tier-card ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
    .tier-card li { display: flex; gap: 8px; align-items: flex-start; }
    .tier-kicker { margin: 0; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-muted); }
    .book-drawer label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--ink-secondary); }
    .book-drawer input, .book-drawer select {
      min-height: 40px; padding: 8px 10px; border-radius: var(--radius-sm); border: 1px solid var(--border-hairline);
      background: var(--bg-surface); color: var(--ink-primary); color-scheme: light; font: inherit;
    }
    .redeem { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; }
    .redeem label { flex: 1 1 180px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--ink-secondary); }
    .redeem input {
      min-height: 40px; padding: 8px 10px; border-radius: var(--radius-sm); border: 1px solid var(--border-hairline);
      background: var(--bg-surface); color: var(--ink-primary); color-scheme: light; font: inherit;
    }
    @media (max-width: 1024px) { .tier-grid { grid-template-columns: 1fr; } }
  `],
  template: `
    @if (!roleService.isManager()) {
      <app-role-guard-gate requiredRole="General Manager"></app-role-guard-gate>
    } @else {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">{{ activeCoupons() | number:'1.0-0' }} live codes · {{ redemptions() | number:'1.0-0' }} redemptions on file</p>
            <h1 class="book-title">Loyalty</h1>
          </div>
          <div class="book-actions">
            <button type="button" class="book-primary" (click)="openCoupon($event)">New code</button>
          </div>
        </header>

        <section class="guest-stats" aria-label="Programme">
          <div class="guest-stat"><span>Members</span><strong class="tabular">{{ hospitality.customers().length | number:'1.0-0' }}</strong></div>
          <div class="guest-stat"><span>Points on books</span><strong class="tabular">{{ pointsOnBooks() | number:'1.0-0' }}</strong></div>
          <div class="guest-stat"><span>Redeemed codes</span><strong class="tabular">{{ redemptions() | number:'1.0-0' }}</strong></div>
          <div class="guest-stat"><span>Active codes</span><strong class="tabular">{{ activeCoupons() | number:'1.0-0' }}</strong></div>
        </section>

        <section>
          <h2 class="book-title" style="font-size: 1.35rem">Membership</h2>
          <div class="tier-grid">
            <article class="tier-card">
              <p class="tier-kicker">Entry</p>
              <h2>Silver</h2>
              <p class="book-muted">0 – 1,000 lifetime dining points</p>
              <ul>
                <li><app-icon name="check" [size]="16"></app-icon><span>Earn 1 point per ₹10 spent</span></li>
                <li><app-icon name="check" [size]="16"></app-icon><span>Birthday dessert voucher</span></li>
                <li><app-icon name="check" [size]="16"></app-icon><span>Digital bill receipts via WhatsApp</span></li>
              </ul>
            </article>
            <article class="tier-card is-gold">
              <p class="tier-kicker">House tier</p>
              <h2>Gold</h2>
              <p class="book-muted">1,001 – 3,000 lifetime dining points</p>
              <ul>
                <li><app-icon name="check" [size]="16"></app-icon><span>Earn 1.5 points per ₹10 spent</span></li>
                <li><app-icon name="check" [size]="16"></app-icon><span>Priority table reservation booking</span></li>
                <li><app-icon name="check" [size]="16"></app-icon><span>Complimentary mocktail on arrival</span></li>
              </ul>
            </article>
            <article class="tier-card is-platinum">
              <p class="tier-kicker">Kept table</p>
              <h2>Platinum</h2>
              <p class="book-muted">3,001+ lifetime dining points</p>
              <ul>
                <li><app-icon name="check" [size]="16"></app-icon><span>Earn 2.0 points per ₹10 spent</span></li>
                <li><app-icon name="check" [size]="16"></app-icon><span>Guaranteed table even during peak rush</span></li>
                <li><app-icon name="check" [size]="16"></app-icon><span>Chef's tasting menu preview</span></li>
              </ul>
            </article>
          </div>
        </section>

        <section class="book-card">
          <h2 class="book-title" style="font-size: 1.35rem">Record a redemption</h2>
          <p class="book-muted">Logs a use and does not change a bill.</p>
          <form class="redeem" (submit)="$event.preventDefault(); redeem()">
            <label>
              Code
              <input [(ngModel)]="redeemCode" name="redeem" placeholder="FESTIVE15" class="tabular" />
            </label>
            <button type="submit" class="book-primary">Record redemption</button>
          </form>
        </section>

        @if (hospitality.coupons().length === 0) {
          <p class="book-empty">No codes yet. Publish one for the register.</p>
        } @else {
          <div class="book-table-wrap">
            <table class="book-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Offer</th>
                  <th class="is-num">Value</th>
                  <th class="is-num">Min spend</th>
                  <th>Until</th>
                  <th class="is-num">Used</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (coupon of hospitality.coupons(); track coupon.id) {
                  <tr>
                    <td class="tabular">{{ coupon.code }}</td>
                    <td>{{ coupon.description }}</td>
                    <td class="is-num tabular">@if (coupon.discountType === 'percentage') { {{ coupon.discountValue | number:'1.0-0' }}% } @else { ₹{{ coupon.discountValue | number:'1.0-0' }} }</td>
                    <td class="is-num tabular">₹{{ coupon.minSpend | number:'1.0-0' }}</td>
                    <td>{{ coupon.validUntil }}</td>
                    <td class="is-num tabular">{{ coupon.usageCount | number:'1.0-0' }}</td>
                    <td>{{ coupon.isActive ? 'Active' : 'Paused' }}</td>
                    <td class="book-row-actions"><button type="button" (click)="copyCode(coupon.code)">Copy</button></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="book-cards">
            @for (coupon of hospitality.coupons(); track coupon.id) {
              <article class="book-card">
                <div class="book-card-top">
                  <strong class="tabular">{{ coupon.code }}</strong>
                  <span>{{ coupon.isActive ? 'Active' : 'Paused' }}</span>
                </div>
                <p>{{ coupon.description }}</p>
                <p class="tabular">@if (coupon.discountType === 'percentage') { {{ coupon.discountValue | number:'1.0-0' }}% off } @else { ₹{{ coupon.discountValue | number:'1.0-0' }} off } · min ₹{{ coupon.minSpend | number:'1.0-0' }} · {{ coupon.usageCount | number:'1.0-0' }} used</p>
                <div class="book-row-actions"><button type="button" (click)="copyCode(coupon.code)">Copy</button></div>
              </article>
            }
          </div>
        }

        @if (showCouponModal()) {
          <div class="book-scrim" (click)="closeCoupon(true)">
            <form id="coupon-editor" class="book-drawer" role="dialog" aria-modal="true" aria-labelledby="coupon-title" (click)="$event.stopPropagation()" (submit)="$event.preventDefault(); createCoupon()">
              <div class="book-card-top">
                <h2 id="coupon-title">New code</h2>
                <button type="button" (click)="closeCoupon(true)" aria-label="Close coupon editor">
                  <app-icon name="x" [size]="16"></app-icon>
                </button>
              </div>
              <label>Code<input [(ngModel)]="newCode" name="code" class="tabular" placeholder="JAIPUR20" required /></label>
              <div class="floor-pair">
                <label>
                  Type
                  <select [(ngModel)]="newType" name="type">
                    <option value="percentage">Percent</option>
                    <option value="fixed">Rupees</option>
                  </select>
                </label>
                <label>Value<input type="number" min="1" [(ngModel)]="newValue" name="value" /></label>
              </div>
              <div class="floor-pair">
                <label>Minimum spend<input type="number" min="0" [(ngModel)]="newMinSpend" name="min" /></label>
                <label>Valid until<input [(ngModel)]="newExpiry" name="expiry" /></label>
              </div>
              <label>Description<input [(ngModel)]="newDescription" name="description" /></label>
              <div class="book-row-actions">
                <button type="button" (click)="closeCoupon(true)">Cancel</button>
                <button type="submit" class="book-primary">Publish</button>
              </div>
            </form>
          </div>
        }
      </div>
    }
  `,
})
export class LoyaltyComponent {
  public roleService = inject(RoleService);
  public hospitality = inject(HospitalityService);
  private toast = inject(ToastService);

  showCouponModal = signal(false);
  redeemCode = '';
  newCode = '';
  newType: 'percentage' | 'fixed' = 'percentage';
  newValue = 20;
  newMinSpend = 800;
  newExpiry = '2026-12-31';
  newDescription = '';
  private trigger: HTMLElement | null = null;

  readonly pointsOnBooks = computed(() => this.hospitality.customers().reduce((sum, guest) => sum + guest.loyaltyPoints, 0));
  readonly redemptions = computed(() => this.hospitality.coupons().reduce((sum, coupon) => sum + coupon.usageCount, 0));
  readonly activeCoupons = computed(() => this.hospitality.coupons().filter((coupon) => coupon.isActive).length);

  copyCode(code: string) {
    navigator.clipboard?.writeText(code);
    this.toast.success('Coupon Copied', `Code ${code} copied to clipboard.`);
  }

  redeem() {
    if (this.hospitality.redeemCoupon(this.redeemCode)) this.redeemCode = '';
  }

  openCoupon(event: Event) {
    this.trigger = event.currentTarget as HTMLElement;
    this.showCouponModal.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('#coupon-editor input')?.focus(), 50);
  }

  closeCoupon(restore: boolean) {
    this.showCouponModal.set(false);
    if (restore) setTimeout(() => this.trigger?.focus(), 0);
  }

  createCoupon() {
    if (!this.newCode) {
      this.toast.error('Validation Error', 'Coupon code is required');
      return;
    }
    this.hospitality.addCoupon({
      code: this.newCode.toUpperCase(),
      description: this.newDescription || `Special promotional offer: ${formatIn(this.newValue)}${this.newType === 'percentage' ? '%' : '₹'} off.`,
      discountType: this.newType,
      discountValue: this.newValue,
      minSpend: this.newMinSpend,
      validUntil: this.newExpiry,
    });
    this.newCode = '';
    this.closeCoupon(true);
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent) {
    if (!this.showCouponModal()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeCoupon(true);
      return;
    }
    if (event.key !== 'Tab') return;
    const root = document.getElementById('coupon-editor');
    if (!root) return;
    const nodes = [...root.querySelectorAll<HTMLElement>('button, input, select')].filter((node) => !node.hasAttribute('disabled'));
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
