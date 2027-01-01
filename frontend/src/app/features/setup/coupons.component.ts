import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { OutletCouponsService, OutletCoupon } from '../../core/tenant/outlet-coupons.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { rupeesToMinor } from '../ticket/bill-settle';

export interface CouponDraft { code: string; kind: 'fixed' | 'percentage'; amount: string; minimum: string; }

/** Reads the owner form into the API units: percentage as basis points, rupees as paise. */
export function readCoupon(d: CouponDraft): { code: string; kind: 'fixed' | 'percentage'; value: number; minSubtotalMinor: number } | string {
  const code = d.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,32}$/.test(code)) return 'Enter a coupon code of 2 to 32 letters or digits.';
  if (d.kind === 'percentage') {
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(d.amount.trim())) return 'Enter a percentage such as 10 or 12.5.';
    const bps = Math.round(Number(d.amount.trim()) * 100);
    if (bps <= 0 || bps > 10000) return 'Enter a percentage between 0.01 and 100.';
    const min = d.minimum.trim() ? rupeesToMinor(d.minimum) : 0;
    if (min === null) return 'Enter the minimum bill in rupees, or leave it empty.';
    return { code, kind: 'percentage', value: bps, minSubtotalMinor: min };
  }
  const value = rupeesToMinor(d.amount);
  if (value === null || value <= 0) return 'Enter the discount in rupees, such as 50.';
  const min = d.minimum.trim() ? rupeesToMinor(d.minimum) : 0;
  if (min === null) return 'Enter the minimum bill in rupees, or leave it empty.';
  return { code, kind: 'fixed', value, minSubtotalMinor: min };
}

export function couponValueLabel(c: OutletCoupon): string {
  return c.kind === 'percentage'
    ? (c.value / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + '% off'
    : '₹' + (c.value / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' off';
}

/** Owners create, list and disable coupons for the selected outlet. */
@Component({
  selector: 'app-coupons-setup',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ops-page">
      <p class="book-kicker"><a routerLink="/setup">Setup</a></p>
      <h1>Coupons</h1>
      <p class="book-note">Coupons belong to the selected outlet. Cashiers can apply an active coupon on the bill even when they cannot give a manual discount.</p>
      @if (!outletId()) { <p class="book-note" role="status">Select an outlet to manage its coupons.</p> }
      @else if (loading()) { <p role="status">Loading coupons…</p> }
      @else if (unavailable()) { <p class="desk-alert" role="status">Coupons need a database update before they can be managed.</p> }
      @else {
        @if (error()) { <p class="desk-alert is-error" role="alert">{{ error() }}</p> }
        @if (success()) { <p class="desk-alert" role="status">{{ success() }}</p> }
        @if (canEdit()) {
          <section class="book-card desk-form" aria-labelledby="new-coupon">
            <h2 id="new-coupon">New coupon</h2>
            <label>Code
              <input class="desk-input" data-coupon="code" maxlength="32" autocomplete="off" [value]="draft().code" (input)="edit({ code: $any($event.target).value })" />
            </label>
            <label>Type
              <select class="desk-input" data-coupon="kind" [value]="draft().kind" (change)="edit({ kind: $any($event.target).value })">
                <option value="percentage">Percentage</option>
                <option value="fixed">Rupees off</option>
              </select>
            </label>
            <label>{{ draft().kind === 'percentage' ? 'Percentage off' : 'Rupees off' }}
              <input class="desk-input" data-coupon="amount" inputmode="decimal" [value]="draft().amount" (input)="edit({ amount: $any($event.target).value })" />
            </label>
            <label>Minimum bill in rupees (optional)
              <input class="desk-input" data-coupon="minimum" inputmode="decimal" placeholder="No minimum" [value]="draft().minimum" (input)="edit({ minimum: $any($event.target).value })" />
            </label>
            @if (problem(); as p) { <p role="alert">{{ p }}</p> }
            <div class="book-actions">
              <button type="button" class="book-primary" data-action="create-coupon" [disabled]="saving()" (click)="create()">{{ saving() ? 'Saving…' : 'Create coupon' }}</button>
            </div>
          </section>
        } @else {
          <p class="book-note">Only the owner can create or disable coupons.</p>
        }
        <section class="book-card" aria-labelledby="coupon-list">
          <h2 id="coupon-list">Outlet coupons</h2>
          @if (!coupons().length) { <p class="book-note">No coupons for this outlet yet.</p> }
          <ul class="coupon-list">
            @for (c of coupons(); track c.id) {
              <li>
                <strong>{{ c.code }}</strong>
                <span>{{ valueLabel(c) }}</span>
                <span>Min ₹{{ (c.minSubtotalMinor / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }) }}</span>
                <span>{{ c.active ? 'Active' : 'Disabled' }}</span>
                @if (canEdit() && c.active) {
                  <button type="button" [attr.data-action]="'disable-' + c.code" [disabled]="saving()" (click)="disable(c)">Disable</button>
                }
              </li>
            }
          </ul>
        </section>
      }
    </div>
  `,
  styles: [`
    .coupon-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
    .coupon-list li { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; min-height: 44px; }
  `],
})
export class CouponsSetupComponent {
  private readonly api = inject(OutletCouponsService);
  private readonly permissions = inject(PermissionService);
  readonly outlet = inject(OutletSelectionService);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly unavailable = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly coupons = signal<OutletCoupon[]>([]);
  readonly draft = signal<CouponDraft>({ code: '', kind: 'percentage', amount: '', minimum: '' });
  readonly outletId = computed(() => this.outlet.selected()?.id ?? '');
  readonly canEdit = computed(() => this.permissions.hasPermission('tenant:manage'));
  readonly problem = computed(() => {
    const d = this.draft();
    if (!d.code.trim() && !d.amount.trim() && !d.minimum.trim()) return '';
    const read = readCoupon(d);
    return typeof read === 'string' ? read : '';
  });
  valueLabel = couponValueLabel;

  constructor() {
    effect(() => {
      const id = this.outletId();
      untracked(() => { if (id) void this.load(); });
    });
  }

  edit(part: Partial<CouponDraft>) { this.draft.update(d => ({ ...d, ...part })); this.success.set(''); }

  async load() {
    const outletId = this.outletId();
    if (!outletId) return;
    if (!this.coupons().length && !this.unavailable()) this.loading.set(true);
    this.error.set('');
    try {
      const page = await this.api.list(outletId);
      this.unavailable.set(!page.available);
      this.coupons.set(page.coupons ?? []);
    } catch (e) { this.error.set(extractApiErrorMessage(e)); }
    finally { this.loading.set(false); }
  }

  async create() {
    const outletId = this.outletId();
    const read = readCoupon(this.draft());
    if (!outletId || !this.canEdit()) return;
    if (typeof read === 'string') { this.error.set(read); return; }
    this.saving.set(true); this.error.set(''); this.success.set('');
    try {
      await this.api.create(outletId, read);
      this.draft.set({ code: '', kind: 'percentage', amount: '', minimum: '' });
      this.success.set('Coupon ' + read.code + ' created.');
      await this.load();
    } catch (e) { this.error.set(extractApiErrorMessage(e)); }
    finally { this.saving.set(false); }
  }

  async disable(coupon: OutletCoupon) {
    const outletId = this.outletId();
    if (!outletId || !this.canEdit() || !coupon.active) return;
    this.saving.set(true); this.error.set(''); this.success.set('');
    try {
      await this.api.disable(outletId, coupon.id);
      this.success.set('Coupon ' + coupon.code + ' disabled.');
      await this.load();
    } catch (e) { this.error.set(extractApiErrorMessage(e)); }
    finally { this.saving.set(false); }
  }
}
