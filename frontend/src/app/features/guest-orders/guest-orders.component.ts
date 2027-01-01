import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { GuestOrdersService, WaitingGuestOrder } from '../../core/tenant/guest-orders.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { ToastService } from '../../shared/ui/toast.service';

export const DECLINE_REASONS = ['A dish you chose is sold out.', 'The kitchen is closed.', 'Please order with a staff member.'];

/** Orders guests sent from their table's QR code. Staff accept each one before the kitchen sees it. */
@Component({
  selector: 'app-guest-orders',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, OperationsHeaderComponent, PageStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guest-orders.component.html',
  styleUrl: './guest-orders.component.css'
})
export class GuestOrdersComponent {
  readonly desk = inject(GuestOrdersService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly toast = inject(ToastService);

  readonly reasons = DECLINE_REASONS;
  readonly outletName = computed(() => this.outlets.selected()?.name ?? '');
  /** The order being sent to the server. */
  readonly busy = signal<string | null>(null);
  /** The order whose decline reason is being chosen. */
  readonly declining = signal<string | null>(null);
  readonly reason = signal('');
  readonly errors = signal<Record<string, string>>({});

  waitedMinutes(order: WaitingGuestOrder): number {
    return Math.max(0, Math.floor(((this.desk.checkedAt() ?? Date.now()) - Date.parse(order.createdAt)) / 60_000));
  }

  dish(line: WaitingGuestOrder['lines'][number]): string {
    return line.variantName ? `${line.itemName} (${line.variantName})` : line.itemName;
  }

  startDecline(order: WaitingGuestOrder): void {
    this.reason.set('');
    this.declining.set(order.id);
  }

  accept(order: WaitingGuestOrder, print: boolean): Promise<void> {
    return this.decide(order, () => this.desk.accept(order.id, print), `Table ${order.tableLabel}: order sent to the kitchen.`);
  }

  decline(order: WaitingGuestOrder): Promise<void> {
    const reason = this.reason().trim();
    if (!reason) return Promise.resolve();
    return this.decide(order, () => this.desk.decline(order.id, reason), `Table ${order.tableLabel}: order declined.`);
  }

  private async decide(order: WaitingGuestOrder, send: () => Promise<void>, done: string): Promise<void> {
    if (this.busy()) return;
    this.busy.set(order.id);
    this.errors.update(errors => ({ ...errors, [order.id]: '' }));
    try {
      await send();
      this.declining.set(null);
      this.toast.success(done);
    } catch (error) {
      const info = error instanceof HttpErrorResponse ? error.error as { detail?: string } | null : null;
      await this.desk.refresh();
      if (this.desk.orders().some(row => row.id === order.id)) {
        const message = info?.detail || 'No answer from the server. Try again. The order is never sent to the kitchen twice.';
        this.errors.update(errors => ({ ...errors, [order.id]: message }));
      } else {
        // The card is gone: someone else decided first, it expired, or the first tap worked and only the answer was lost.
        this.toast.info(`Table ${order.tableLabel}: ${info?.detail || 'this order is no longer waiting. Open the table to check it.'}`, 10_000);
      }
    } finally {
      this.busy.set(null);
    }
  }
}
