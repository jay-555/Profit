import { Injectable, computed, signal } from '@angular/core';
import type { Receipt } from '../orders/bill-receipt.component';
import { writeReceipt } from '../orders/receipt-print';

/** One line of the bill as the Bill & Settle screen shows it, from either the preview or the issued receipt. */
export interface BillViewLine { id: string; name: string; quantity: number; unitMinor: number; totalMinor: number; extras: string[]; }
export interface BillViewTax { label: string; amountMinor: number; }
export interface BillView {
  lines: BillViewLine[];
  subtotalMinor: number; discountMinor: number; serviceMinor: number; taxableMinor: number;
  taxes: BillViewTax[]; taxMinor: number; roundingMinor: number; totalMinor: number;
  billNumber: string | null; issuedAt: string | null;
}

interface SourceLine {
  orderItemId: string; itemName: string; variantName?: string | null; quantity: number; unitMinor?: number; totalMinor: number;
  modifiers?: { groupName: string; optionName: string }[]; taxComponents?: { code: string | number; rateBps: number; amountMinor: number }[];
}
interface SourceTotals { subtotalMinor?: number; discountMinor?: number; serviceMinor?: number; taxableMinor: number; taxMinor: number; roundingMinor: number; totalMinor: number; }

const TAX_CODES = ['CGST', 'SGST', 'IGST'];
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Builds what the bill screen shows. Tax is split by code and rate (CGST 2.5%, SGST 2.5%) when the lines carry it. */
export function billView(lines: SourceLine[], totals: SourceTotals, billNumber: string | null = null, issuedAt: string | null = null): BillView {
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
  print(target: PrintTarget, receipt: Receipt): void {
    writeReceipt(target.window, receipt, receipt.paperWidth);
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
  settleOperationId?: string; }
/** What the cash desk needs from a bill's payment ledger. */
export interface CashLedger { billId: string; status: string; version: number; totalMinor: number; paidMinor: number; remainingMinor: number; payments: { operationId: string }[]; }
export type CashOutcome =
  | { kind: 'recorded'; ledger: CashLedger; changeMinor: number | null }
  | { kind: 'refused' } | { kind: 'unknown' } | { kind: 'storage' } | { kind: 'invalid' };

const PRINT_PREF = 'hos_print_on_settle_v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const minorAmount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 100000000000;
export function validCashAttempt(a: CashAttempt | null): a is CashAttempt {
  return !!a && UUID.test(a.operationId) && Number.isSafeInteger(a.expectedVersion) && a.expectedVersion >= 0 && a.method === 'cash'
    && minorAmount(a.amountMinor) && a.amountMinor > 0 && minorAmount(a.cashTenderedMinor) && a.cashTenderedMinor >= a.amountMinor
    && (a.settleOperationId === undefined || (UUID.test(a.settleOperationId) && a.settleOperationId !== a.operationId));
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

  readonly dueMinor = computed(() => this.ledger()?.remainingMinor ?? 0);
  readonly tenderText = computed(() => { const a = this.recovery(); return a ? (a.cashTenderedMinor / 100).toFixed(2) : this.tender(); });
  readonly tenderedMinor = computed(() => this.recovery()?.cashTenderedMinor ?? rupeesToMinor(this.tender()));
  readonly changeMinor = computed(() => { const t = this.tenderedMinor(), d = this.dueMinor(); return t !== null && d > 0 && t >= d ? t - d : null; });
  readonly shortMinor = computed(() => { const t = this.tenderedMinor(), d = this.dueMinor(); return t !== null && d > 0 && t < d ? d - t : null; });
  readonly noteOptions = computed(() => { const d = this.dueMinor(); return d > 0 ? [d, ...quickNotes(d)] : []; });
  /** Enough cash typed to settle, or nothing left to collect. */
  readonly covered = computed(() => { const l = this.ledger(); return !!l && (l.remainingMinor === 0 ? l.status === 'paid' : this.changeMinor() !== null); });

  setTender(amountMinor: number) { this.tender.set((amountMinor / 100).toFixed(amountMinor % 100 ? 2 : 0)); }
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
    const attempt: CashAttempt = this.recovery() ?? { operationId: crypto.randomUUID(), expectedVersion: current.version, method: 'cash',
      amountMinor: current.remainingMinor, cashTenderedMinor: this.tenderedMinor() ?? -1, ...(settleOperationId ? { settleOperationId } : {}) };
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
    this.forget(key); this.tender.set('');
    return { kind: 'recorded', ledger, changeMinor: attempt.cashTenderedMinor - attempt.amountMinor };
  }
}
