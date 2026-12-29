import { Injectable } from '@angular/core';
import { PayChoice } from './bill-summary.component';

/** A one-tap Settle & Save: how the guest is paying, and the total staff saw when they tapped (null if it was not known). */
export interface PayNow { choice: PayChoice; shownMinor: number | null; }

/**
 * Carries a one-tap Settle & Save from the new order screen to the order's own screen.
 * Kept in memory only, and taken once: a reload or a later visit never pays by itself.
 */
@Injectable({ providedIn: 'root' })
export class PayNowStore {
  private next: { session: string; pay: PayNow } | null = null;
  keep(session: string, pay: PayNow) { this.next = { session, pay }; }
  take(session: string): PayNow | null {
    if (this.next?.session !== session) return null;
    const pay = this.next.pay;
    this.next = null;
    return pay;
  }
}
