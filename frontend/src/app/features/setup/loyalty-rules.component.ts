import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { PermissionService } from '../../core/auth/permission.service';
import { LoyaltyRules, LoyaltyRulesService } from '../../core/tenant/loyalty-rules.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

interface Draft { enabled: boolean; spend: string; }

function toDraft(r: LoyaltyRules): Draft { return { enabled: r.enabled, spend: String(r.spendPerPointMinor / 100) }; }

/** Reads the form into rules the API accepts, or the reason it cannot. */
export function readLoyaltyRules(d: Draft): Omit<LoyaltyRules, 'configured'> | string {
  const spend = /^\d{1,7}(\.\d{1,2})?$/.test(d.spend.trim()) ? Math.round(Number(d.spend.trim()) * 100) : 0;
  if (spend < 100 || spend > 100_000_000) return 'Enter the spend for one point in rupees, from 1 to 10,00,000.';
  return { enabled: d.enabled, spendPerPointMinor: spend };
}

/** Billing settings card: whether customers earn loyalty points, and how much spend gives one. Only the owner edits it. */
@Component({
  selector: 'app-loyalty-rules',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="book-card desk-form" aria-labelledby="loyalty-rules">
      <h2 id="loyalty-rules">Loyalty points</h2>
      <p class="book-note">Customers linked to a bill collect points across all your outlets.</p>
      @if (error()) { <p class="desk-alert is-error" role="alert">{{ error() }}</p> }
      @if (success()) { <p class="desk-alert" role="status">Loyalty points saved.</p> }
      @if (loading()) { <p role="status">Loading loyalty points…</p> }
      @else if (saved(); as s) {
        @if (!s.configured) {
          <p class="desk-alert" role="status">Loyalty points need a database update before they work. No points are given until then.</p>
        } @else if (draft(); as d) {
          <label class="desk-checkbox">
            <input type="checkbox" data-rule="enabled" [checked]="d.enabled" [disabled]="!canEdit() || saving()" (change)="edit({ enabled: $any($event.target).checked })" />
            <strong>Give points on bills</strong>
            <span class="book-note">Points are added when a bill is settled. Bills settled before you turn this on get none.</span>
          </label>
          <label>Spend for 1 point (₹)
            <input class="desk-input" data-rule="spend" inputmode="decimal" [value]="d.spend" [disabled]="!canEdit() || saving()" (input)="edit({ spend: $any($event.target).value })" />
          </label>
          <p class="book-note">Counts the bill after discount and before GST. Any amount left as Due Amount earns nothing, and neither do Swiggy and Zomato orders. An approved void, comp or refund takes points back.</p>
          @if (problem(); as p) { <p role="alert">{{ p }}</p> }
          @if (canEdit()) {
            <div class="book-actions">
              <button type="button" (click)="cancel()" [disabled]="saving() || !dirty()">Cancel</button>
              <button type="button" class="book-primary" data-action="save-loyalty" (click)="save()" [disabled]="saving() || !dirty() || !!problem()">{{ saving() ? 'Saving…' : 'Save changes' }}</button>
            </div>
          } @else { <p class="book-note">Only the owner can change these.</p> }
        }
      } @else {
        <div class="book-actions"><button type="button" (click)="load()">Retry</button></div>
      }
    </section>
  `
})
export class LoyaltyRulesComponent implements OnInit {
  private readonly api = inject(LoyaltyRulesService);
  private readonly permissions = inject(PermissionService);
  readonly canEdit = computed(() => (this.permissions.permissions() as readonly string[]).includes('tenant:manage'));
  readonly saved = signal<LoyaltyRules | null>(null);
  readonly draft = signal<Draft | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly success = signal(false);
  readonly problem = computed(() => { const d = this.draft(); if (!d) return null; const r = readLoyaltyRules(d); return typeof r === 'string' ? r : null; });
  readonly dirty = computed(() => {
    const s = this.saved(), d = this.draft();
    if (!s || !d) return false;
    const next = readLoyaltyRules(d);
    return typeof next === 'string' || (Object.keys(next) as (keyof typeof next)[]).some(k => next[k] !== s[k]);
  });

  ngOnInit(): void { void this.load(); }

  async load(): Promise<void> {
    if (this.loading() || this.saving()) return;
    this.loading.set(true); this.error.set(null); this.success.set(false);
    try { this.show(await this.api.get()); }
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
    this.show(s); this.error.set(null); this.success.set(false);
  }

  async save(): Promise<void> {
    const d = this.draft();
    if (!d || this.saving() || !this.dirty() || !this.canEdit()) return;
    const value = readLoyaltyRules(d);
    if (typeof value === 'string') return;
    this.saving.set(true); this.error.set(null); this.success.set(false);
    try { this.show(await this.api.save(value)); this.success.set(true); }
    catch (e) { this.error.set(extractApiErrorMessage(e)); }
    finally { this.saving.set(false); }
  }

  private show(r: LoyaltyRules): void { this.saved.set(r); this.draft.set(toDraft(r)); }
}
