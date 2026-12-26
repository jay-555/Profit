import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { PermissionService } from '../../core/auth/permission.service';
import { BillRules, BillRulesService } from '../../core/tenant/bill-rules.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

interface Draft { roundToRupee: boolean; percent: string; cap: string; dues?: boolean | null; }

function toDraft(r: BillRules): Draft {
  return { roundToRupee: r.roundToRupee, percent: String(r.cashierDiscountLimitBps / 100), cap: r.cashierDiscountCapMinor === null ? '' : String(r.cashierDiscountCapMinor / 100), dues: typeof r.duesEnabled === 'boolean' ? r.duesEnabled : null };
}

/** Reads the form into rules the API accepts, or the reason it cannot. */
export function readRules(d: Draft): Omit<BillRules, 'configured'> | string {
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(d.percent.trim())) return 'Enter the cashier limit as a percentage, such as 10.';
  const bps = Math.round(Number(d.percent.trim()) * 100);
  if (bps > 10000) return 'The cashier limit cannot be more than 100%.';
  let cap: number | null = null;
  if (d.cap.trim()) {
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(d.cap.trim())) return 'Enter the rupee cap as an amount, such as 200, or leave it empty.';
    cap = Math.round(Number(d.cap.trim()) * 100);
  }
  // Dues are sent only when the server knows them, so an older database still saves the other rules.
  return { roundToRupee: d.roundToRupee, cashierDiscountLimitBps: bps, cashierDiscountCapMinor: cap, ...(d.dues === null || d.dues === undefined ? {} : { duesEnabled: d.dues }) };
}

/**
 * Billing settings card: round-off to the nearest rupee, and how much discount a cashier may give on a bill.
 * Owners edit it; everyone else who can bill sees it read-only.
 */
@Component({
  selector: 'app-bill-rules',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <section class="book-card desk-form" aria-labelledby="bill-rules">
      <h2 id="bill-rules">Round-off &amp; discounts</h2>
      <p class="book-note">Applies to every new bill in all outlets. Bills already printed keep their amounts.</p>
      @if (error()) { <p class="desk-alert is-error" role="alert">{{ error() }}</p> }
      @if (success()) { <p class="desk-alert" role="status">Bill rules saved.</p> }
      @if (loading()) { <p role="status">Loading bill rules…</p> }
      @else if (saved(); as s) {
        @if (!s.configured) {
          <p class="desk-alert" role="status">These settings need a database update before they work. Bills are not rounded and discounts have no limit until then.</p>
        } @else if (draft(); as d) {
          <label class="desk-checkbox">
            <input type="checkbox" data-rule="round" [checked]="d.roundToRupee" [disabled]="!canEdit() || saving()" (change)="edit({ roundToRupee: $any($event.target).checked })" />
            <strong>Round bills to the nearest rupee</strong>
            <span class="book-note">₹409.49 becomes ₹409 and ₹409.50 becomes ₹410. The round-off is shown on the bill.</span>
          </label>
          <label>Cashier discount limit (% of the bill)
            <input class="desk-input" data-rule="percent" inputmode="decimal" [value]="d.percent" [disabled]="!canEdit() || saving()" (input)="edit({ percent: $any($event.target).value })" />
          </label>
          <label>Largest cashier discount in rupees (optional)
            <input class="desk-input" data-rule="cap" inputmode="decimal" placeholder="No rupee cap" [value]="d.cap" [disabled]="!canEdit() || saving()" (input)="edit({ cap: $any($event.target).value })" />
          </label>
          <p class="book-note">Set 0 to stop cashiers giving discounts by hand. Your coupons still work for everyone, and you (and roles with discount rights) have no limit.</p>
          @if (d.dues !== null && d.dues !== undefined) {
            <label class="desk-checkbox">
              <input type="checkbox" data-rule="dues" [checked]="d.dues" [disabled]="!canEdit() || saving()" (change)="edit({ dues: $any($event.target).checked })" />
              <strong>Allow Due Amount on bills</strong>
              <span class="book-note">A cashier can settle a bill with part or all of it left as Due Amount against the table's customer. Collect it later from Billing, Due Amount.</span>
            </label>
          }
          @if (problem(); as p) { <p role="alert">{{ p }}</p> }
          @if (canEdit()) {
            <div class="book-actions">
              <button type="button" (click)="cancel()" [disabled]="saving() || !dirty()">Cancel</button>
              <button type="button" class="book-primary" data-action="save-rules" (click)="save()" [disabled]="saving() || !dirty() || !!problem()">{{ saving() ? 'Saving…' : 'Save changes' }}</button>
            </div>
          } @else { <p class="book-note">Only the owner can change these.</p> }
        }
      } @else {
        <div class="book-actions"><button type="button" (click)="load()">Retry</button></div>
      }
    </section>
  `
})
export class BillRulesComponent implements OnInit {
  private readonly api = inject(BillRulesService);
  private readonly permissions = inject(PermissionService);
  readonly canEdit = computed(() => (this.permissions.permissions() as readonly string[]).includes('tenant:manage'));
  readonly saved = signal<BillRules | null>(null);
  readonly draft = signal<Draft | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly success = signal(false);
  readonly problem = computed(() => { const d = this.draft(); if (!d) return null; const r = readRules(d); return typeof r === 'string' ? r : null; });
  readonly dirty = computed(() => {
    const s = this.saved(), d = this.draft();
    if (!s || !d) return false;
    const a = toDraft(s);
    return a.roundToRupee !== d.roundToRupee || Number(a.percent) !== Number(d.percent) || a.cap.trim() !== d.cap.trim() || (a.dues ?? null) !== (d.dues ?? null);
  });

  ngOnInit(): void { void this.load(); }

  async load(): Promise<void> {
    if (this.loading() || this.saving()) return;
    this.loading.set(true); this.error.set(null); this.success.set(false);
    try { const r = await this.api.get(); this.saved.set(r); this.draft.set(toDraft(r)); }
    catch (e) { this.saved.set(null); this.error.set(extractApiErrorMessage(e)); }
    finally { this.loading.set(false); }
  }

  edit(change: Partial<Draft>): void {
    if (this.saving()) return;
    this.draft.update(d => d ? { ...d, ...change } : d);
    this.success.set(false);
  }

  cancel(): void {
    const s = this.saved();
    if (this.saving() || !s) return;
    this.draft.set(toDraft(s)); this.error.set(null); this.success.set(false);
  }

  async save(): Promise<void> {
    const d = this.draft();
    if (!d || this.saving() || !this.dirty() || !this.canEdit()) return;
    const value = readRules(d);
    if (typeof value === 'string') return;
    this.saving.set(true); this.error.set(null); this.success.set(false);
    try { const r = await this.api.save(value); this.saved.set(r); this.draft.set(toDraft(r)); this.success.set(true); }
    catch (e) { this.error.set(extractApiErrorMessage(e)); }
    finally { this.saving.set(false); }
  }
}
