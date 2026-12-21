import { Injectable } from '@angular/core';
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

/** A window the receipt is printed in. */
export interface PrintTarget { window: Window; }

/**
 * Opens the print window. It must be opened in the tap itself (before any server call), or the browser blocks the pop-up;
 * the receipt is written into it once the server answers.
 */
@Injectable({ providedIn: 'root' })
export class ReceiptPrinter {
  open(): PrintTarget | null {
    const w = window.open('', '_blank', 'width=480,height=720');
    if (!w) return null;
    w.document.title = 'Preparing receipt…';
    const p = w.document.createElement('p'); p.textContent = 'Preparing receipt…'; w.document.body.appendChild(p);
    return { window: w };
  }
  print(target: PrintTarget, receipt: Receipt): void {
    writeReceipt(target.window, receipt, receipt.paperWidth);
    target.window.focus(); target.window.print();
  }
  close(target: PrintTarget | null): void { try { target?.window.close(); } catch { /* already closed */ } }
}
