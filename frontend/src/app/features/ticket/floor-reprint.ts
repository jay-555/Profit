import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Receipt, validReceipt } from '../orders/bill-receipt.component';
import { recordReprint } from '../orders/record-reprint';
import { PrintTarget, ReceiptPrinter } from './bill-settle';

export type ReprintOutcome = 'printed' | 'blocked' | 'no_bill' | 'failed';

/** Words for the floor after a reprint from a table tile. */
export const REPRINT_MESSAGE: Record<ReprintOutcome, string> = {
  printed: 'Bill sent to the printer.',
  blocked: 'Printing could not start on this device, so nothing printed. Tap Reprint again.',
  no_bill: 'This table has no printed bill yet. Open it and tap Print bill.',
  failed: 'The bill could not be printed. Open the table and use Print bill again.',
};

/**
 * Prints a table's issued bill again, from the floor. The print window must be opened in the tap (pass it as `target`),
 * so the browser allows it. Reading the bill never changes it.
 */
export async function reprintSessionBill(http: HttpClient, printer: ReceiptPrinter, target: PrintTarget | null,
  scope: { tenantId: string; outletId: string }, sessionId: string): Promise<ReprintOutcome> {
  if (!target) return 'blocked';
  const options = { headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId } };
  const base = environment.apiBaseUrl + '/tenants/current/billing/';
  try {
    const status = await firstValueFrom(http.get<{ status: string; billId: string | null }>(
      base + 'sessions/' + encodeURIComponent(sessionId) + '/bill-request', options).pipe(timeout(15000)));
    if (!status?.billId || !['issued', 'settled'].includes(status.status)) { printer.close(target); return 'no_bill'; }
    const receipt = await firstValueFrom(http.get<Receipt>(base + 'bills/' + encodeURIComponent(status.billId) + '/receipt', options).pipe(timeout(15000)));
    if (!validReceipt(receipt, status.billId, receipt?.bill?.totals?.totalMinor)) throw new Error('receipt');
    printer.print(target, receipt);
    recordReprint(http, scope, status.billId);
    return 'printed';
  } catch {
    printer.close(target);
    return 'failed';
  }
}
