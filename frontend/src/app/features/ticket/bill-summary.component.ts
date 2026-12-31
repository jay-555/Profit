import { CurrencyPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface QuoteLine { menuItemId: string | null; unitMinor: number; quantity: number; }
interface Quote { subtotalMinor: number; taxMinor: number; roundingMinor: number; totalMinor: number; }

/**
 * The total of the order panel, with tax. How it is paid is chosen in the payment dialog.
 * The total comes from a server question that saves nothing. When it cannot be answered the total before tax is shown and said so.
 */
@Component({
  selector: 'app-bill-summary',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bs-top">
      <small aria-live="polite">
        @if (quote(); as q) {
          Items {{ q.subtotalMinor / 100 | currency:'INR' }} · Tax {{ q.taxMinor / 100 | currency:'INR' }}@if (q.roundingMinor) { · Round off {{ q.roundingMinor / 100 | currency:'INR' }} }
        } @else if (failed()) { Before tax. Tax is added on the bill. } @else { Working out tax… }
      </small>
      <div class="bs-total tk-total"><span>{{ label() }}</span><strong>{{ totalMinor() / 100 | currency:'INR' }}</strong></div>
    </div>
  `,
  styles: [`
    :host { display: grid; gap: 6px; padding: 8px 10px; border-radius: 10px; background: var(--ink-primary, #171933); color: #fff; }
    .bs-top { display: grid; gap: 2px; }
    small { opacity: .8; }
    .bs-total { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
    .bs-total strong { font-size: 1.5rem; font-variant-numeric: tabular-nums; }
  `],
})
export class BillSummaryComponent {
  private readonly http = inject(HttpClient);

  /** What the amount is, such as "Table total". The label also says whether tax is in it. */
  readonly name = input('Total');
  readonly outletId = input.required<string>();
  readonly tenantId = input.required<string>();
  /** The running order, or '' before the first KOT. */
  readonly sessionId = input('');
  /** Dishes on the screen that are not sent yet. */
  readonly lines = input<readonly QuoteLine[]>([]);
  /** The screen's own total before tax, shown until the server answers or when it cannot. */
  readonly beforeTaxMinor = input(0);
  /** Changes whenever the running order does, so the total is asked for again. */
  readonly revision = input('');

  private readonly answer = signal<{ key: string; quote: Quote | null } | null>(null);
  private readonly key = computed(() => JSON.stringify([this.tenantId(), this.outletId(), this.sessionId(), this.lines(), this.revision()]));
  private readonly empty = computed(() => !this.sessionId() && !this.lines().length);
  /** Only an answer about what is on the screen now is shown; an older one never stands in for it. */
  readonly quote = computed<Quote | null>(() => this.empty() ? { subtotalMinor: 0, taxMinor: 0, roundingMinor: 0, totalMinor: 0 }
    : this.answer()?.key === this.key() ? this.answer()!.quote : null);
  readonly failed = computed(() => !this.empty() && this.answer()?.key === this.key() && !this.answer()!.quote);
  readonly label = computed(() => `${this.name()}, ${this.quote() ? 'with' : 'before'} tax`);
  readonly totalMinor = computed(() => this.quote()?.totalMinor ?? this.beforeTaxMinor());

  constructor() {
    effect(onCleanup => {
      const key = this.key();
      if (this.empty()) return;
      // A short wait, so a run of taps on dishes asks once.
      const timer = setTimeout(() => untracked(() => void this.ask(key)), 250);
      onCleanup(() => clearTimeout(timer));
    });
  }

  private get headers() { return { 'X-Tenant-Id': this.tenantId(), 'X-Outlet-Id': this.outletId() }; }

  private async ask(key: string) {
    let quote: Quote | null = null;
    try {
      const body = { sessionId: this.sessionId() || null, lines: this.lines() };
      const r = await firstValueFrom(this.http.post<Quote>(environment.apiBaseUrl + '/tenants/current/billing/quote', body, { headers: this.headers }).pipe(timeout(10000)));
      if (r && [r.subtotalMinor, r.taxMinor, r.roundingMinor, r.totalMinor].every(Number.isSafeInteger)) quote = r;
    } catch { /* the total before tax is shown instead */ }
    if (key === this.key()) this.answer.set({ key, quote });
  }
}
