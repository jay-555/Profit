import { paymentCodeLabel, paymentName } from '../orders/payment-labels';
import { Injectable, computed, signal } from '@angular/core';
import type { Receipt } from '../orders/bill-receipt.component';
import { discountLabel, writeCreditNote, writeReceipt } from '../orders/receipt-print';
import type { CreditNote } from '../billing/credit-note';

/** One line of the bill as the Bill & Settle screen shows it, from either the preview or the issued receipt. */
export interface BillViewLine { id: string; name: string; quantity: number; unitMinor: number; totalMinor: number; extras: string[]; }
export interface BillViewTax { label: string; amountMinor: number; }
export interface BillView {
  lines: BillViewLine[];
  subtotalMinor: number; discountMinor: number; serviceMinor: number; taxableMinor: number;
  taxes: BillViewTax[]; taxMinor: number; roundingMinor: number; totalMinor: number;
  billNumber: string | null; issuedAt: string | null; couponCode: string | null;
  /** "Coupon SAVE10", "VIP discount", "Loyalty points (120 used)" or "Discount". */
  discountLabel: string;
  /** The bill was given free. */
  complimentary?: boolean;
}

interface SourceLine {
  orderItemId: string; itemName: string; variantName?: string | null; quantity: number; unitMinor?: number; totalMinor: number;
  modifiers?: { groupName: string; optionName: string }[]; taxComponents?: { code: string | number; rateBps: number; amountMinor: number }[];
}
interface SourceTotals { subtotalMinor?: number; discountMinor?: number; serviceMinor?: number; taxableMinor: number; taxMinor: number; roundingMinor: number; totalMinor: number; }

const TAX_CODES = ['CGST', 'SGST', 'IGST'];
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Builds what the bill screen shows. Tax is split by code and rate (CGST 2.5%, SGST 2.5%) when the lines carry it. */
export function billView(lines: SourceLine[], totals: SourceTotals, billNumber: string | null = null, issuedAt: string | null = null, couponCode: string | null = null, tagName: string | null = null, pointsUsed: number | null = null, complimentary = false): BillView {
  const taxes = new Map<string, number>();
  for (const l of lines) for (const t of l.taxComponents ?? []) {
    const code = typeof t.code === 'number' ? TAX_CODES[t.code] ?? 'GST' : t.code;
    const key = `${code} ${t.rateBps / 100}%`;
    taxes.set(key, (taxes.get(key) ?? 0) + n(t.amountMinor));
  }
  const split = [...taxes].map(([label, amountMinor]) => ({ label, amountMinor }));
  const taxMinor = n(totals.taxMinor);
  return {
    lines: lines.map(l => ({
      id: l.orderItemId, name: l.itemName + (l.variantName ? ` (${l.variantName})` : ''), quantity: l.quantity,
      unitMinor: n(l.unitMinor) || (l.quantity ? Math.round(n(l.totalMinor) / l.quantity) : 0), totalMinor: n(l.totalMinor),
      extras: (l.modifiers ?? []).map(m => `${m.groupName}: ${m.optionName}`),
    })),
    subtotalMinor: n(totals.subtotalMinor),
    discountMinor: n(totals.discountMinor), serviceMinor: n(totals.serviceMinor), taxableMinor: n(totals.taxableMinor),
    // Only trust the split when it adds up to the bill's tax; otherwise show one GST line.
    taxes: split.length && split.reduce((s, t) => s + t.amountMinor, 0) === taxMinor ? split : [{ label: 'GST', amountMinor: taxMinor }],
    taxMinor, roundingMinor: n(totals.roundingMinor), totalMinor: n(totals.totalMinor), billNumber, issuedAt,
    couponCode: couponCode?.trim() || null, discountLabel: discountLabel(couponCode?.trim(), tagName?.trim(), pointsUsed, complimentary),
    ...(complimentary ? { complimentary } : {}),
  };
}

/** Reads rupees typed by the cashier ("1300" or "1300.50") as paise, or null. */
export function rupeesToMinor(value: string): number | null {
  const v = value.trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(v)) return null;
  const [whole, part = ''] = v.split('.');
  return Number(whole) * 100 + Number(part.padEnd(2, '0'));
}

/** Note amounts a guest is likely to hand over for a bill, above the exact amount: the next ₹50, ₹100, ₹500 and ₹2,000. */
export function quickNotes(dueMinor: number, max = 3): number[] {
  if (!Number.isSafeInteger(dueMinor) || dueMinor <= 0) return [];
  const out = new Set<number>();
  for (const step of [5000, 10000, 50000, 200000]) {
    const next = Math.ceil(dueMinor / step) * step;
    if (next > dueMinor) out.add(next);
  }
  return [...out].sort((a, b) => a - b).slice(0, max);
}

/** Where the receipt is printed: a hidden frame on this page (or, in older code paths, a window). */
export interface PrintTarget { window: Window; frame?: HTMLIFrameElement; }

/**
 * Prints receipts from a hidden frame on the page, so no pop-up window opens and pop-up blockers never stop a receipt.
 * Chrome started with --kiosk-printing sends it straight to the default printer with no dialog (silent printing).
 * Call open() in the tap itself, before any server call, then print() once the receipt has arrived.
 */
@Injectable({ providedIn: 'root' })
export class ReceiptPrinter {
  open(): PrintTarget | null {
    try {
      const frame = document.createElement('iframe');
      frame.title = 'Receipt'; frame.tabIndex = -1; frame.setAttribute('aria-hidden', 'true');
      frame.setAttribute('data-receipt-frame', '');
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
      document.body.appendChild(frame);
      const w = frame.contentWindow;
      if (!w) { frame.remove(); return null; }
      return { window: w, frame };
    } catch { return null; }
  }
  print(target: PrintTarget, receipt: Receipt, sample = false): void {
    writeReceipt(target.window, receipt, receipt.paperWidth, undefined, sample);
    this.send(target);
  }
  /** The slip for dishes given back, with the seller's details from the bill's receipt. */
  printCreditNote(target: PrintTarget, receipt: Receipt, note: CreditNote): void {
    writeCreditNote(target.window, receipt, note, receipt.paperWidth);
    this.send(target);
  }
  private send(target: PrintTarget): void {
    const frame = target.frame;
    if (frame) {
      // Chrome blocks on print(); the frame goes once printing is done (or after a minute if the event never comes).
      const remove = () => frame.remove();
      target.window.addEventListener('afterprint', () => setTimeout(remove, 500), { once: true });
      setTimeout(remove, 60000);
    }
    target.window.focus(); target.window.print();
  }
  close(target: PrintTarget | null): void {
    try { if (target?.frame) target.frame.remove(); else target?.window.close(); } catch { /* already gone */ }
  }
}

// ---- cash taking, shared by the table and takeaway Bill & Settle screens ----

/** A cash payment sent (or about to be sent). Same shape and storage key as the payment panel, so either can finish it. */
export interface CashAttempt { operationId: string; expectedVersion: number; method: 'cash'; amountMinor: number; cashTenderedMinor: number;
  /** Set when the cash is sent with the settle in one step; kept so a retry settles with the same id. */
  settleOperationId?: string;
  /** Change the guest left as a tip (one-step settle only). */
  tipMinor?: number;
  /** Part of the bill left due against the table's customer (one-step settle only). With no cash, amountMinor is 0. */
  dueMinor?: number;
  /** The due's own retry id when there is cash too; with no cash the due uses operationId. */
  dueOperationId?: string; }
/** Cash takes the whole bill; Due leaves what the cash does not cover owing by the customer. */
export type PayMode = 'cash' | 'due';
/** One recorded payment as the bill dialog lists it. Extra fields are present on the live ledger. */
export interface CashPaymentLine {
  operationId: string;
  method?: number | string;
  amountMinor?: number;
  remainingMinor?: number;
  cashTenderedMinor?: number | null;
  changeMinor?: number;
  tipMinor?: number;
  note?: string | null;
  recordedAt?: string;
}
/** What the cash desk needs from a bill's payment ledger. */
export interface CashLedger { reservedMinor?: number; cashEnabled?: boolean; billId: string; status: string; version: number; totalMinor: number; paidMinor: number; remainingMinor: number; payments: CashPaymentLine[]; }

/** Staff-facing name for a ledger payment method. */
export function paymentMethodLabel(method: number | string | undefined, note?: string | null): string {
  if (typeof method === 'number') return paymentName(method, note);
  const label = method ? paymentCodeLabel(method) : 'Payment';
  return label === method ? 'Payment' : note?.trim() ? `${label}: ${note.trim()}` : label;
}
export type CashOutcome =
  | { kind: 'recorded'; ledger: CashLedger; changeMinor: number | null; tipMinor?: number; dueMinor?: number }
  | { kind: 'refused' } | { kind: 'unknown' } | { kind: 'storage' } | { kind: 'invalid' };

const PRINT_PREF = 'hos_print_on_settle_v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const minorAmount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 100000000000;
export function validCashAttempt(a: CashAttempt | null): a is CashAttempt {
  if (!a || !UUID.test(a.operationId) || !Number.isSafeInteger(a.expectedVersion) || a.expectedVersion < 0 || a.method !== 'cash'
    || !minorAmount(a.amountMinor) || !minorAmount(a.cashTenderedMinor)) return false;
  if (a.settleOperationId !== undefined && (!UUID.test(a.settleOperationId) || a.settleOperationId === a.operationId)) return false;
  const tip = a.tipMinor ?? 0, due = a.dueMinor ?? 0;
  if (!minorAmount(tip) || !minorAmount(due)) return false;
  // Tips and dues only travel with the one-step settle.
  if ((tip > 0 || due > 0) && a.settleOperationId === undefined) return false;
  if (a.amountMinor === 0) return due > 0 && tip === 0 && a.cashTenderedMinor === 0 && a.dueOperationId === undefined;
  if (a.cashTenderedMinor < a.amountMinor + tip) return false;
  if (due === 0) return a.dueOperationId === undefined;
  return !!a.dueOperationId && UUID.test(a.dueOperationId) && a.dueOperationId !== a.operationId && a.dueOperationId !== a.settleOperationId;
}
export function validCashLedger(l: CashLedger | null, billId: string): l is CashLedger {
  return !!l && l.billId === billId && minorAmount(l.totalMinor) && minorAmount(l.paidMinor) && minorAmount(l.remainingMinor)
    && Number.isSafeInteger(l.version) && Array.isArray(l.payments);
}
/** A 4xx answer means the server looked at the payment and refused it, so nothing was recorded. */
function refusedStatus(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}
/** The storage key the payment panel uses for a payment in progress. */
export function cashAttemptKey(scope: { userId: string; tenantId: string; outletId: string }, billId: string) {
  return ['hos_payment_v1', scope.userId, scope.tenantId, scope.outletId, billId].join(':');
}

/**
 * What the cashier has typed and what the bill still owes, plus the one way cash is recorded: save the attempt, send it,
 * then read the ledger to see whether it landed. A missing answer keeps the attempt so the next tap sends the same one.
 */
export class CashDesk {
  readonly ledger = signal<CashLedger | null>(null);
  readonly tender = signal('');
  readonly recovery = signal<CashAttempt | null>(null);
  readonly printOnSettle = signal(CashDesk.readPrintPref());
  /** Cash for the whole bill, or Due for what the cash does not cover. */
  readonly mode = signal<PayMode>('cash');
  /** Rupees of the change the guest left as a tip. */
  readonly tip = signal('');

  /** Amount of this bill to take in cash now. Empty means the remaining balance. */
  readonly amount = signal('');
  readonly dueMinor = computed(() => this.ledger()?.remainingMinor ?? 0);
  readonly amountText = computed(() => {
    const a = this.recovery();
    return a ? (a.amountMinor / 100).toFixed(2) : this.amount();
  });
  /** Paise applied to the bill by this cash payment, or null when the typed amount is not valid. */
  readonly amountMinor = computed(() => {
    const a = this.recovery();
    if (a) return a.amountMinor;
    const remaining = this.dueMinor();
    const typed = this.amount().trim();
    const parsed = typed ? rupeesToMinor(typed) : remaining;
    return parsed !== null && parsed > 0 && parsed <= remaining ? parsed : null;
  });
  readonly partPayment = computed(() => {
    const amount = this.amountMinor();
    return amount !== null && amount < this.dueMinor();
  });
  readonly balanceAfter = computed(() => {
    const amount = this.amountMinor();
    return amount === null ? null : this.dueMinor() - amount;
  });
  readonly tenderText = computed(() => { const a = this.recovery(); return a ? (a.cashTenderedMinor / 100).toFixed(2) : this.tender(); });
  readonly tenderedMinor = computed(() => this.recovery()?.cashTenderedMinor ?? rupeesToMinor(this.tender()));
  readonly tipText = computed(() => { const a = this.recovery(); return a ? ((a.tipMinor ?? 0) ? ((a.tipMinor ?? 0) / 100).toFixed(2) : '') : this.tip(); });
  /** The tip in paise: 0 when empty, null when what was typed is not an amount. */
  readonly tipMinor = computed(() => { const a = this.recovery(); if (a) return a.tipMinor ?? 0; const t = this.tip().trim(); return t ? rupeesToMinor(t) : 0; });
  readonly changeMinor = computed(() => {
    const a = this.recovery();
    if (a) return a.cashTenderedMinor - a.amountMinor - (a.tipMinor ?? 0);
    if (this.mode() === 'due') return null;
    const t = this.tenderedMinor(), d = this.amountMinor(), tip = this.partPayment() ? 0 : this.tipMinor();
    return t !== null && d !== null && tip !== null && d > 0 && t >= d + tip ? t - d - tip : null;
  });
  readonly shortMinor = computed(() => {
    if (this.mode() === 'due' || this.recovery()) return null;
    const t = this.tenderedMinor(), d = this.amountMinor(), tip = this.partPayment() ? 0 : (this.tipMinor() ?? 0);
    return t !== null && d !== null && d > 0 && t < d + tip ? d + tip - t : null;
  });
  /** In Due mode: the cash paid now (empty means none) and what is left owing. Null when the cash is not a valid part. */
  readonly cashNowMinor = computed(() => { const t = this.tender().trim(); return t ? rupeesToMinor(t) : 0; });
  readonly owedMinor = computed(() => {
    const a = this.recovery();
    if (a) return a.dueMinor ?? 0;
    if (this.mode() !== 'due') return 0;
    const now = this.cashNowMinor(), d = this.dueMinor();
    return now !== null && d > 0 && now < d ? d - now : null;
  });
  readonly noteOptions = computed(() => { const d = this.amountMinor() ?? this.dueMinor(); return d > 0 ? [d, ...quickNotes(d)] : []; });
  /** Enough cash typed to settle (or, in Due mode, a valid part with the rest owing), or nothing left to collect. */
  readonly covered = computed(() => {
    const l = this.ledger();
    if (!l) return false;
    if (l.remainingMinor === 0) return l.status === 'paid';
    if (this.recovery()) return true;
    if (this.mode() === 'due') return (this.owedMinor() ?? 0) > 0;
    return this.changeMinor() !== null;
  });

  setTender(amountMinor: number) { this.tender.set((amountMinor / 100).toFixed(amountMinor % 100 ? 2 : 0)); }
  setAmount(amountMinor: number) { if (this.recovery()) return; this.amount.set((amountMinor / 100).toFixed(amountMinor % 100 ? 2 : 0)); }
  prefillAmount(amountMinor: number) {
    if (this.recovery()) return;
    this.amount.set(amountMinor > 0 ? (amountMinor / 100).toFixed(amountMinor % 100 ? 2 : 0) : '');
  }
  setMode(mode: PayMode) { if (this.recovery()) return; this.mode.set(mode); this.tender.set(''); this.tip.set(''); this.amount.set(''); }
  /** The whole change becomes the tip. */
  keepChangeAsTip() {
    const t = this.tenderedMinor(), d = this.dueMinor();
    if (this.recovery() || this.mode() !== 'cash' || t === null || t <= d) return;
    const tip = t - d; this.tip.set((tip / 100).toFixed(tip % 100 ? 2 : 0));
  }
  setPrintOnSettle(on: boolean) {
    this.printOnSettle.set(on);
    try { localStorage.setItem(PRINT_PREF, on ? '1' : '0'); } catch { /* the choice only lasts for this screen */ }
  }
  private static readPrintPref() { try { return localStorage.getItem(PRINT_PREF) !== '0'; } catch { return true; } }

  /** Shows a payment this device started but never saw confirmed, or forgets it once the ledger holds it. */
  restore(key: string, ledger: CashLedger) {
    let a: CashAttempt | null = null;
    try { a = JSON.parse(localStorage.getItem(key) ?? 'null') as CashAttempt | null; } catch { a = null; }
    if (!validCashAttempt(a)) { this.recovery.set(null); return; }
    if (ledger.payments?.some(p => p.operationId === a!.operationId)) { this.forget(key); return; }
    this.recovery.set(a);
  }
  private forget(key: string) { try { localStorage.removeItem(key); } catch { /* checked again on the next open */ } this.recovery.set(null); }

  /**
   * Records the cash for the whole balance. `read` failing is left to the caller: the attempt stays saved.
   * With `settleOperationId`, a new attempt is marked as sent together with the settle (see `oneStep`).
   */
  async record(key: string, send: (a: CashAttempt) => Promise<unknown>, read: () => Promise<CashLedger>, settleOperationId?: string): Promise<CashOutcome> {
    const current = this.ledger();
    if (!current || current.remainingMinor <= 0) return { kind: 'invalid' };
    const attempt: CashAttempt = this.recovery() ?? this.newAttempt(current, settleOperationId);
    if (!validCashAttempt(attempt)) return { kind: 'invalid' };
    try { localStorage.setItem(key, JSON.stringify(attempt)); } catch { return { kind: 'storage' }; }
    this.recovery.set(attempt);
    try { await send(attempt); }
    catch (e) {
      if (refusedStatus(e)) { this.forget(key); return { kind: 'refused' }; }
      // No clear answer: the ledger says whether it landed.
    }
    const ledger = await read();
    if (!validCashLedger(ledger, current.billId)) throw new Error('ledger');
    this.ledger.set(ledger);
    if (!ledger.payments.some(p => p.operationId === attempt.operationId)) return { kind: 'unknown' };
    this.forget(key); this.tender.set(''); this.tip.set(''); this.amount.set(''); this.mode.set('cash');
    return { kind: 'recorded', ledger, changeMinor: attempt.amountMinor ? attempt.cashTenderedMinor - attempt.amountMinor - (attempt.tipMinor ?? 0) : null,
      tipMinor: attempt.tipMinor ?? 0, dueMinor: attempt.dueMinor ?? 0 };
  }

  /** What the cashier typed, as an attempt. Tips and dues are only added for the one-step settle. */
  private newAttempt(current: CashLedger, settleOperationId?: string): CashAttempt {
    const base = { operationId: crypto.randomUUID(), expectedVersion: current.version, method: 'cash' as const, ...(settleOperationId ? { settleOperationId } : {}) };
    if (this.mode() === 'due') {
      const owed = this.owedMinor() ?? -1, now = this.cashNowMinor() ?? -1;
      return { ...base, amountMinor: now, cashTenderedMinor: now, dueMinor: owed, ...(now > 0 ? { dueOperationId: crypto.randomUUID() } : {}) };
    }
    const amount = this.amountMinor() ?? -1;
    const tip = amount < current.remainingMinor ? 0 : (this.tipMinor() ?? -1);
    return { ...base, amountMinor: amount, cashTenderedMinor: this.tenderedMinor() ?? -1, ...(tip ? { tipMinor: tip } : {}) };
  }
}
