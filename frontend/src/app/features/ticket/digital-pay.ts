import { computed, signal } from '@angular/core';
import { PaymentPreferences } from '../../core/tenant/payment-preferences.service';
import { CashLedger, rupeesToMinor, validCashLedger } from './bill-settle';

/** Methods confirmed outside this app and recorded on the bill. Debit and credit stay distinct on the ledger. */
export const DIGITAL_METHODS = ['upi', 'debit_card', 'credit_card', 'other'] as const;
export type DigitalMethod = typeof DIGITAL_METHODS[number];
export type PayMethod = 'cash' | 'card' | 'upi' | 'other' | 'due';

export interface DigitalAttempt {
  operationId: string;
  expectedVersion: number;
  method: DigitalMethod;
  amountMinor: number;
  cashTenderedMinor: null;
  /** Charged on top of the amount; it never pays the bill. */
  tipMinor?: number;
  /** What an Other payment was, such as "Paytm wallet". */
  note?: string;
}

export type DigitalOutcome =
  | { kind: 'recorded'; ledger: CashLedger; tipMinor: number }
  | { kind: 'refused' } | { kind: 'unknown' } | { kind: 'storage' } | { kind: 'invalid' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const minorAmount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 100000000000;

/** The longest note the server keeps for an Other payment. */
export const NOTE_MAX = 40;
/** What an Other payment was, trimmed, or null when it is missing or too long. */
export function payNote(text: string | null | undefined): string | null {
  const note = (text ?? '').trim();
  return note && note.length <= NOTE_MAX ? note : null;
}
/** The tip typed in rupees as paise: 0 when empty, null when it is not an amount. */
export function tipMinorOf(text: string | null | undefined): number | null {
  return (text ?? '').trim() ? rupeesToMinor(text!) : 0;
}
/** Tips on card, UPI and Other need the same server update as Other itself. */
export function tipsOffered(prefs: PaymentPreferences | null): boolean { return typeof prefs?.other === 'boolean'; }

export function validDigitalAttempt(a: DigitalAttempt | null): a is DigitalAttempt {
  return !!a && UUID.test(a.operationId) && Number.isSafeInteger(a.expectedVersion) && a.expectedVersion >= 0
    && DIGITAL_METHODS.includes(a.method) && minorAmount(a.amountMinor) && a.amountMinor > 0 && a.cashTenderedMinor === null
    && (a.tipMinor === undefined || minorAmount(a.tipMinor))
    && (a.method === 'other' ? !!a.note && payNote(a.note) === a.note : a.note === undefined);
}

export function cardMethods(prefs: PaymentPreferences | null): Array<'debit_card' | 'credit_card'> {
  if (!prefs) return [];
  return [...(prefs.debitCard ? ['debit_card' as const] : []), ...(prefs.creditCard ? ['credit_card' as const] : [])];
}

export function enabledPayMethods(prefs: PaymentPreferences | null, dues: boolean): PayMethod[] {
  const methods: PayMethod[] = [];
  if (!prefs || prefs.cash) methods.push('cash');
  if (cardMethods(prefs).length) methods.push('card');
  if (prefs?.upi) methods.push('upi');
  if (prefs?.other === true) methods.push('other');
  if (dues) methods.push('due');
  return methods;
}

function refusedStatus(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/**
 * Amount, optional tip and reference, and retry id for a UPI, card or Other payment. The attempt is saved under the same key as cash
 * and the payment panel, so a lost response is finished with the same operation id and is never recorded twice.
 */
export class DigitalDesk {
  readonly amount = signal('');
  readonly reference = signal('');
  /** Rupees charged on top as a tip. */
  readonly tip = signal('');
  /** What an Other payment was. */
  readonly note = signal('');
  readonly recovery = signal<DigitalAttempt | null>(null);
  readonly ledger = signal<CashLedger | null>(null);

  readonly remainingMinor = computed(() => this.ledger()?.remainingMinor ?? 0);
  readonly amountText = computed(() => {
    const a = this.recovery();
    return a ? (a.amountMinor / 100).toFixed(2) : this.amount();
  });
  readonly amountMinor = computed(() => {
    const a = this.recovery();
    if (a) return a.amountMinor;
    const parsed = rupeesToMinor(this.amount());
    const remaining = this.remainingMinor();
    return parsed !== null && parsed > 0 && parsed <= remaining ? parsed : null;
  });
  readonly balanceAfter = computed(() => {
    const amount = this.amountMinor();
    return amount === null ? null : this.remainingMinor() - amount;
  });
  readonly tipText = computed(() => { const a = this.recovery(); return a ? (a.tipMinor ? (a.tipMinor / 100).toFixed(2) : '') : this.tip(); });
  readonly tipMinor = computed(() => this.recovery() ? this.recovery()!.tipMinor ?? 0 : tipMinorOf(this.tip()));
  readonly noteText = computed(() => this.recovery()?.note ?? this.note());
  /** What the guest is charged: the amount and the tip. */
  readonly chargeMinor = computed(() => {
    const amount = this.amountMinor(), tip = this.tipMinor();
    return amount === null || tip === null ? null : amount + tip;
  });
  readonly ready = computed(() => !!this.recovery() || this.chargeMinor() !== null);

  prefill(remainingMinor: number) {
    if (this.recovery()) return;
    this.amount.set(remainingMinor > 0 ? (remainingMinor / 100).toFixed(remainingMinor % 100 ? 2 : 0) : '');
  }

  setAmount(amountMinor: number) {
    if (this.recovery()) return;
    this.amount.set((amountMinor / 100).toFixed(amountMinor % 100 ? 2 : 0));
  }

  restore(key: string, ledger: CashLedger) {
    this.ledger.set(ledger);
    let a: DigitalAttempt | null = null;
    try { a = JSON.parse(localStorage.getItem(key) ?? 'null') as DigitalAttempt | null; } catch { a = null; }
    if (!validDigitalAttempt(a)) { this.recovery.set(null); return; }
    if (ledger.payments?.some(p => p.operationId === a!.operationId)) { this.forget(key); return; }
    this.recovery.set(a);
    this.amount.set((a.amountMinor / 100).toFixed(2));
  }

  private forget(key: string) {
    try { localStorage.removeItem(key); } catch { /* checked again on the next open */ }
    this.recovery.set(null);
  }

  async record(key: string, method: DigitalMethod, send: (a: DigitalAttempt) => Promise<unknown>, read: () => Promise<CashLedger>): Promise<DigitalOutcome> {
    const current = this.ledger();
    if (!current || current.remainingMinor <= 0) return { kind: 'invalid' };
    const attempt = this.recovery() ?? this.newAttempt(current, method);
    if (!validDigitalAttempt(attempt) || attempt.amountMinor > current.remainingMinor) return { kind: 'invalid' };
    try { localStorage.setItem(key, JSON.stringify(attempt)); } catch { return { kind: 'storage' }; }
    this.recovery.set(attempt);
    try { await send(attempt); }
    catch (e) {
      if (refusedStatus(e)) { this.forget(key); return { kind: 'refused' }; }
    }
    const ledger = await read();
    if (!validCashLedger(ledger, current.billId)) throw new Error('ledger');
    this.ledger.set(ledger);
    if (!ledger.payments.some(p => p.operationId === attempt.operationId)) return { kind: 'unknown' };
    this.forget(key); this.amount.set(''); this.reference.set(''); this.tip.set(''); this.note.set('');
    return { kind: 'recorded', ledger, tipMinor: attempt.tipMinor ?? 0 };
  }

  private newAttempt(current: CashLedger, method: DigitalMethod): DigitalAttempt {
    const tip = this.tipMinor() ?? -1;
    return {
      operationId: crypto.randomUUID(), expectedVersion: current.version, method,
      amountMinor: this.amountMinor() ?? -1, cashTenderedMinor: null,
      ...(tip ? { tipMinor: tip } : {}), ...(method === 'other' ? { note: payNote(this.note()) ?? '' } : {}),
    };
  }
}
