import { Component, ChangeDetectionStrategy, computed, effect, ElementRef, DestroyRef, inject, input, output, signal, untracked } from '@angular/core';
import { paymentLabels } from './payment-labels';
import { VerifiedPaymentComponent } from './verified-payment.component';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';
import { OrderScope } from '../../core/models/order.models';
import { PaymentPreferences } from '../../core/tenant/payment-preferences.service';

const methods = ['cash', 'upi', 'debit_card', 'credit_card'] as const;
type Method = typeof methods[number];
const labels: Record<Method, string> = { cash: 'Cash', upi: 'UPI', debit_card: 'Debit card', credit_card: 'Credit card' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const minor = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 100000000000;
interface Attempt {
  operationId: string;
  expectedVersion: number;
  method: Method;
  amountMinor: number;
  cashTenderedMinor: number | null;
}
export interface Payment {
  note?: string | null;
  tipMinor?: number;
  id: string;
  billId: string;
  operationId: string;
  method: number;
  amountMinor: number;
  cashTenderedMinor: number | null;
  changeMinor: number;
  remainingMinor: number;
  resultingBillVersion: number;
  recordedBy: string;
  recordedAt: string;
}
export interface Ledger {
  reservedMinor?: number;
  receivedMinor?: number | null;
  creditMinor?: number;
  refundedMinor?: number;
  refundsEnabled?: boolean;
  billId: string;
  currency: string;
  status: string;
  version: number;
  totalMinor: number;
  paidMinor: number;
  remainingMinor: number;
  payments: Payment[];
}
export function parseTender(value: string): number | null {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, part = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(part.padEnd(2, '0'));
  return minor(result) ? result : null;
}
function validAttempt(a: Attempt): boolean {
  return !!a &&
    uuid.test(a.operationId) &&
    Number.isSafeInteger(a.expectedVersion) &&
    a.expectedVersion >= 0 &&
    methods.includes(a.method) &&
    minor(a.amountMinor) &&
    a.amountMinor > 0 &&
    (a.method === 'cash'
      ? minor(a.cashTenderedMinor) && a.cashTenderedMinor >= a.amountMinor
      : a.cashTenderedMinor === null);
}
function validPayment(p: Payment, id: string): boolean {
  return !!p &&
    uuid.test(p.id) &&
    p.billId === id &&
    uuid.test(p.operationId) &&
    Number.isInteger(p.method) &&
    p.method >= 0 &&
    p.method < paymentLabels.length &&
    minor(p.amountMinor) &&
    p.amountMinor > 0 &&
    minor(p.changeMinor) &&
    minor(p.remainingMinor) &&
    Number.isSafeInteger(p.resultingBillVersion) &&
    p.resultingBillVersion > 0 &&
    uuid.test(p.recordedBy) &&
    typeof p.recordedAt === 'string' &&
    Number.isFinite(Date.parse(p.recordedAt)) &&
    (p.method === 0
      ? minor(p.cashTenderedMinor) && p.cashTenderedMinor >= p.amountMinor && minor(p.tipMinor ?? 0) && p.changeMinor === p.cashTenderedMinor - p.amountMinor - (p.tipMinor ?? 0)
      : p.cashTenderedMinor === null && p.changeMinor === 0);
}
function matches(p: Payment, a: Attempt, id: string, actor: string): boolean {
  return validPayment(p, id) &&
    p.operationId === a.operationId &&
    p.recordedBy === actor &&
    p.method === methods.indexOf(a.method) &&
    p.amountMinor === a.amountMinor &&
    p.cashTenderedMinor === a.cashTenderedMinor &&
    p.resultingBillVersion === a.expectedVersion + 1;
}
// Allocate leftover paise to the first shares. No share is zero.
export function equalShares(balance: number, count: number): number[] {
  if (!minor(balance) || !Number.isInteger(count) || count < 2 || count > 12 || balance < count) return [];
  const base = Math.floor(balance / count);
  return Array.from({ length: count }, (_, i) => base + (i < balance % count ? 1 : 0));
}

function consistentPayments(ledger: Ledger): boolean {
  let remaining = ledger.totalMinor;
  let lastVersion = 0;
  for (const p of ledger.payments) {
    remaining -= p.amountMinor;
    if (p.resultingBillVersion <= lastVersion || p.resultingBillVersion > ledger.version ||
        p.remainingMinor !== remaining) return false;
    lastVersion = p.resultingBillVersion;
  }
  return remaining === ledger.remainingMinor;
}

export function validLedger(l: Ledger, id: string, total: number): boolean {
  return !!l &&
    l.billId === id &&
    l.currency === 'INR' &&
    l.totalMinor === total &&
    minor(l.totalMinor) &&
    minor(l.paidMinor) &&
    minor(l.remainingMinor) && minor(l.reservedMinor ?? 0) && (l.reservedMinor ?? 0) <= l.remainingMinor &&
    l.paidMinor + l.remainingMinor === total &&
    Number.isSafeInteger(l.version) &&
    l.version >= 0 &&
    Array.isArray(l.payments) &&
    l.payments.length <= 1000 &&
    l.payments.every(p => validPayment(p, id)) &&
    new Set(l.payments.map(p => p.operationId)).size === l.payments.length &&
    new Set(l.payments.map(p => p.id)).size === l.payments.length && consistentPayments(l) &&
    ((l.status === 'issued' && l.paidMinor === 0 && !l.payments.length) ||
      (l.status === 'paid' && l.remainingMinor === 0 && l.paidMinor > 0) ||
      // A free bill is paid without a payment.
      (l.status === 'paid' && l.totalMinor === 0 && l.version === 1 && !l.payments.length) ||
      (l.status === 'partially_paid' && l.paidMinor > 0 && l.remainingMinor > 0));
}

@Component({
  selector: 'app-payment-recording',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, VerifiedPaymentComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './payment-recording.component.html',
  styleUrl: './payment-recording.component.css'
})
export class PaymentRecordingComponent {
  readonly splitCount = signal(1);
  readonly shares = computed(() => equalShares(this.available(), this.splitCount()));
  readonly counts = Array.from({length: 11}, (_, index) => index + 2);
  readonly locked = computed(() => this.review() || this.busy() || this.disabled() || this.loading() || this.staleTotal());
  readonly staleTotal = signal(false);
  private openedTotal: number | null = null;
  private openedVersion: number | null = null;
  readonly balanceAfter = computed(() => {
    const amount = this.requestedAmountMinor();
    const ledger = this.ledger();
    return ledger && amount !== null ? ledger.remainingMinor - amount : null;
  });

  selectShares(count: number) {
    const ledger = this.ledger();
    if (!ledger || this.locked() || !this.eligible()) return;
    const next = count === 1 ? this.available() : equalShares(this.available(), count)[0];
    if (!next) return;
    this.splitCount.set(count);
    this.amountText.set((next / 100).toFixed(2));
    this.tender.set('');
  }

  editAmount(value: string) {
    if (this.locked()) return;
    this.splitCount.set(1);
    this.amountText.set(value);
    this.tender.set('');
  }
  readonly scope = input.required<OrderScope & { userId: string }>();
  readonly billId = input.required<string>();
  readonly totalMinor = input.required<number>();
  readonly disabled = input(false);
  readonly canCollect = input(false);
  readonly accessDenied = signal(false);
  readonly sessionBill = input(false);
  readonly ledgerChanged = output<Ledger | null>();
  readonly ledgerVersion = output<number>();
  readonly ledger = signal<Ledger | null>(null);
  readonly preferences = signal<PaymentPreferences | null>(null);
  readonly method = signal<Method | null>(null);
  readonly amountText = signal('');
  readonly tender = signal('');
  readonly review = signal(false);
  readonly attempt = signal<Attempt | null>(null);
  readonly busy = signal(false);
  readonly loading = signal(false);
  readonly blocked = signal(false);
  readonly error = signal('');
  readonly labels = labels;
  private readonly http = inject(HttpClient);
  private readonly key = computed(() => {
    const s = this.scope();
    return ['hos_payment_v1', s.userId, s.tenantId, s.outletId, this.billId()].join(':');
  });
  private readonly base = environment.apiBaseUrl + '/tenants/current';
  private generation = 0;
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private focusFrame: number | undefined;

  private focusButton(selector: string) {
    if (this.focusFrame !== undefined) cancelAnimationFrame(this.focusFrame);
    this.focusFrame = requestAnimationFrame(() => {
      this.focusFrame = undefined;
      const root: HTMLElement = this.host.nativeElement;
      const button = root.querySelector<HTMLButtonElement>(selector);
      if (button && !button.disabled && button.getClientRects().length) button.focus();
    });
  }

  acceptNewTotal() {
    const ledger = this.ledger();
    if (!ledger) return;
    this.openedTotal = ledger.totalMinor;
    this.openedVersion = ledger.version;
    this.staleTotal.set(false);
    this.review.set(false);
    this.amountText.set(ledger.remainingMinor > 0 ? (ledger.remainingMinor / 100).toFixed(2) : '');
  }

  beginReview() {
    if (!this.valid() || this.busy() || this.disabled() || this.staleTotal()) return;
    this.review.set(true);
    this.focusButton('[data-payment-confirm]');
  }

  backFromReview() {
    if (this.busy()) return;
    this.review.set(false);
    this.focusButton('[data-payment-review]');
  }

  readonly enabled = computed(() => {
    const p = this.preferences();
    if (p?.available) return methods.filter(m=>m==='cash' && p.cash);
    return p ? methods.filter((_, i) => [p.cash, p.upi, p.debitCard, p.creditCard][i]) : [];
  });

  readonly eligible = computed(() => {
    const l = this.ledger();
    return this.canCollect() &&
      !this.accessDenied() &&
      !this.blocked() &&
      !this.loading() &&
      !!l &&
      (l.status === 'issued' || (l.status === 'partially_paid' && (this.sessionBill() || l.paidMinor > 0))) &&
      this.available() > 0 &&
      this.enabled().length > 0;
  });

  readonly requestedAmountMinor = computed(() => {
    const l = this.ledger();
    const parsed = parseTender(this.amountText());
    if (!l || parsed === null || parsed <= 0 || parsed > this.available()) return null;
    return parsed;
  });

  readonly change = computed(() => {
    const t = parseTender(this.tender());
    const amt = this.requestedAmountMinor();
    return this.method() === 'cash' && t !== null && amt !== null && t >= amt ? t - amt : null;
  });

  readonly valid = computed(() =>
    this.eligible() &&
    this.requestedAmountMinor() !== null &&
    this.method() !== null &&
    this.enabled().includes(this.method()!) &&
    (this.method() !== 'cash' || this.change() !== null)
  );

  exactCash() {
    const amt = this.requestedAmountMinor();
    if (this.method() !== 'cash' || amt === null || !this.eligible() || this.review() || this.busy() || this.disabled()) return;
    this.tender.set((amt / 100).toFixed(2));
  }

  methodLabel(i: number) {
    return paymentLabels[i];
  }

  choose(m: Method) {
    if (!this.review() && !this.busy() && this.enabled().includes(m)) {
      this.method.set(m);
      if (m !== 'cash') this.tender.set('');
    }
  }

  headers() {
    const s = this.scope();
    return { 'X-Tenant-Id': s.tenantId, 'X-Outlet-Id': s.outletId };
  }

  attemptUrl() { return this.base + '/billing/bills/' + this.billId() + '/payment-attempts'; }

  readonly available = computed(() => Math.max(0,(this.ledger()?.remainingMinor ?? 0) - (this.ledger()?.reservedMinor ?? 0)));

  private url() {
    return this.base + '/billing/bills/' + this.billId() + '/payments';
  }

  private read(key: string): Attempt | null {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const a = JSON.parse(raw) as Attempt;
    if (!validAttempt(a)) throw Error('Invalid recovery');
    return a;
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.focusFrame !== undefined) cancelAnimationFrame(this.focusFrame);
    });
    effect(cleanup => {
      const key = this.key();
      this.totalMinor();
      this.canCollect();
      untracked(() => {
        this.generation++;
        this.openedTotal = null;
        this.openedVersion = null;
        this.staleTotal.set(false);
        this.ledger.set(null);
        this.preferences.set(null);
        this.method.set(null);
        this.splitCount.set(1);
        this.amountText.set('');
        this.tender.set('');
        this.review.set(false);
        this.busy.set(false);
        this.loading.set(false);
        this.blocked.set(false);
        this.accessDenied.set(false);
        this.error.set('');
        this.attempt.set(null);
        try {
          this.attempt.set(this.read(key));
        } catch {
          this.blocked.set(true);
          this.error.set('Payment recovery storage invalid or unavailable. Recording blocked.');
        }
        void this.refresh();
      });
      cleanup(() => {
        this.generation++;
      });
    });
  }

  async refresh() {
    if (this.busy() || this.loading()) return;
    const seq = ++this.generation, key = this.key(), id = this.billId(), total = this.totalMinor(), headers = this.headers(), actor = this.scope().userId;
    const prior = this.ledger();
    this.loading.set(true);
    this.ledgerChanged.emit(null);
    this.ledger.set(null);
    this.preferences.set(null);
    this.review.set(false);
    if (!this.blocked()) this.error.set('');
    try {
      const l = await firstValueFrom(this.http.get<Ledger>(this.url(), { headers }).pipe(timeout(15000)));
      if (seq !== this.generation || key !== this.key()) return;
      if (!validLedger(l, id, total)) throw Error('Invalid ledger');
      this.ledger.set(l);
      this.ledgerChanged.emit(l);
      this.ledgerVersion.emit(l.version);
      const a = this.attempt();
      const recorded = a && l.payments.find(p => matches(p, a, id, actor));
      if (this.openedTotal === null) {
        this.openedTotal = l.totalMinor;
        this.openedVersion = l.version;
      } else if (recorded) {
        this.openedTotal = l.totalMinor;
        this.openedVersion = l.version;
        this.staleTotal.set(false);
      } else if (this.openedTotal !== l.totalMinor || this.openedVersion !== l.version) {
        this.staleTotal.set(true);
        this.review.set(false);
      }
      if (recorded) {
        if (this.read(key)?.operationId === recorded.operationId) localStorage.removeItem(key);
        this.attempt.set(null);
        this.method.set(null);
        this.amountText.set('');
        this.tender.set('');
        this.splitCount.set(recorded.resultingBillVersion === l.version
          ? Math.max(1, this.splitCount() - 1) : 1);
      } else if (prior?.version !== l.version) {
        this.splitCount.set(1);
      }
      const keptMethod = this.method();
      const keptAmount = this.amountText();
      const keptTender = this.tender();
      const next = this.shares()[0] ?? this.available();
      if (!keptAmount || l.reservedMinor) this.amountText.set(next > 0 ? (next / 100).toFixed(2) : '');
      if (keptMethod !== 'cash') this.tender.set('');
      if (['issued', 'partially_paid'].includes(l.status) && l.remainingMinor > 0 && !this.blocked() && this.canCollect()) {
        const p = await firstValueFrom(this.http.get<PaymentPreferences>(this.base + '/payment-preferences/collection', { headers }).pipe(timeout(15000)));
        if (seq !== this.generation || key !== this.key()) return;
        if (!p || ![p.cash, p.upi, p.debitCard, p.creditCard].every(v => typeof v === 'boolean')) throw Error('Invalid preferences');
        this.preferences.set(p);
        this.accessDenied.set(false);
        if (keptMethod && this.enabled().includes(keptMethod)) this.method.set(keptMethod);
        else if (!this.method() || !this.enabled().includes(this.method()!)) this.method.set(null);
        if (keptMethod === 'cash') this.tender.set(keptTender);
      }
    } catch (e) {
      if (seq === this.generation && key === this.key()) {
        if (e instanceof HttpErrorResponse && (e.status === 401 || e.status === 403)) {
          this.accessDenied.set(true);
          this.ledgerChanged.emit(null);
          this.ledger.set(null);
          this.preferences.set(null);
          this.method.set(null);
          this.tender.set('');
          this.review.set(false);
        }
        const info = extractApiErrorInfo(e);
        this.error.set(
          info.status === 0
            ? 'Payment ledger or methods unavailable. Refresh before recording; do not collect again for an uncertain payment.'
            : info.message
        );
      }
    } finally {
      if (seq === this.generation) this.loading.set(false);
    }
  }

  async submit() {
    if (!this.canCollect() || this.accessDenied() || this.busy() || this.loading() || this.disabled() || this.blocked()) return;
    const key = this.key(), seq = this.generation, id = this.billId(), actor = this.scope().userId, headers = this.headers(), url = this.url();
    let a: Attempt | null;
    try {
      a = this.read(key);
      if (a && a.operationId !== this.attempt()?.operationId) {
        this.attempt.set(a);
        this.review.set(false);
        this.error.set('Another tab started a payment. Refresh the ledger before continuing.');
        await this.refresh();
        return;
      }
      if (!a) {
        const l = this.ledger(), m = this.method(), amt = this.requestedAmountMinor();
        if (this.staleTotal() || !this.review() || !this.valid() || !l || !m || amt === null) return;
        a = {
          operationId: crypto.randomUUID(),
          expectedVersion: l.version,
          method: m,
          amountMinor: amt,
          cashTenderedMinor: m === 'cash' ? parseTender(this.tender()) : null
        };
        if (!validAttempt(a)) return;
        localStorage.setItem(key, JSON.stringify(a));
      }
    } catch {
      this.blocked.set(true);
      this.error.set('Cannot save payment recovery. No request sent.');
      return;
    }
    this.attempt.set(a);
    this.ledgerChanged.emit(null);
    this.busy.set(true);
    this.review.set(false);
    this.error.set('');
    try {
      const p = await firstValueFrom(this.http.post<Payment>(url, a, { headers }).pipe(timeout(15000)));
      if (!matches(p, a, id, actor)) throw Error('Unverified payment');
      // Recovery cleared when authoritative ledger confirms the payment in refresh().
    } catch (e) {
      if (seq === this.generation && key === this.key()) {
        if (e instanceof HttpErrorResponse && (e.status === 401 || e.status === 403)) {
          this.accessDenied.set(true);
          this.ledger.set(null);
          this.preferences.set(null);
          this.method.set(null);
          this.tender.set('');
          this.review.set(false);
        }
        const info = extractApiErrorInfo(e);
        this.error.set(
          info.status === 0
            ? 'Payment outcome uncertain. Recover the same payment; do not collect again.'
            : `${info.message} Use Recover payment if already charged.`
        );
      }
    } finally {
      if (seq === this.generation && key === this.key()) {
        this.busy.set(false);
        await this.refresh();
      }
    }
  }
}
