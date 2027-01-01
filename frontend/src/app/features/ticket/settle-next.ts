import { Injectable } from '@angular/core';

/**
 * Opens the payment dialog on an order's own screen after its first KOT was sent from the new order screen.
 * Kept in memory only, and taken once: a reload or a later visit does not open it. It never pays by itself.
 */
@Injectable({ providedIn: 'root' })
export class SettleNextStore {
  private session: string | null = null;
  keep(session: string) { this.session = session; }
  take(session: string): boolean {
    if (this.session !== session) return false;
    this.session = null;
    return true;
  }
}
