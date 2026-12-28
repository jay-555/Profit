import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ModalComponent } from '../../shared/ui/modal.component';
import { pendingOnDevice } from './pending-items';
import { SendQueue } from './send-queue';
import { TableBillComponent, TableBillScope } from './table-bill.component';
import { CART_STORAGE } from './ticket-cart';

/** The order a quick bill is for. `label` is what staff call it: "Table T2" or "Takeaway token 4". */
export interface QuickBillOrder { sessionId: string; label: string; tableId: string | null; type: 'dine-in' | 'takeaway' | 'delivery'; }

/**
 * Prints a bill without leaving the page: the final total and one Print button, over the floor, the order screen or
 * Active bills. It is the ticket's own Bill & Settle screen in its short form, so the bill rules live in one place.
 * More options carries on with the same bill in the full screen.
 */
@Component({
  selector: 'app-quick-bill',
  standalone: true,
  imports: [ModalComponent, RouterLink, TableBillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-modal [open]="true" [heading]="'Bill · ' + order().label" [size]="wide() ? 'wide' : 'normal'" (closed)="dismiss()">
      <app-table-bill [quick]="!full()" [scope]="scope()" [session]="order().sessionId" [tableId]="order().tableId" [pendingItems]="pending()"
        [takeaway]="order().type === 'takeaway'" [delivery]="order().type === 'delivery'"
        (more)="full.set(true)" (printed)="printed.emit()" (settled)="settled.emit()" (leave)="left.emit()" />
      @if (bill()?.stage() === 'blocked') {
        @if (orderLink()) { <p><a class="qb-open" [routerLink]="['/ticket/session', order().sessionId]" [queryParams]="{ outlet: scope().outletId }">Open order</a></p> }
        @else { <p><button type="button" class="qb-open" (click)="dismiss()">Back to order</button></p> }
      }
    </app-modal>
  `,
  styles: [`
    .qb-open { display: inline-flex; align-items: center; min-height: 44px; padding: 0; border: 0; background: none; font: inherit; cursor: pointer; font-weight: 600; color: var(--accent-primary, #3B3FB0); }
  `],
})
export class QuickBillComponent implements OnInit {
  readonly scope = input.required<TableBillScope>();
  readonly order = input.required<QuickBillOrder>();
  /** Offers a way to the order when it cannot be billed yet. Off on the order screen itself. */
  readonly orderLink = input(true);
  readonly closed = output<void>();
  readonly printed = output<void>();
  readonly settled = output<void>();
  /** The bill was settled in the full screen and its confirmation is finished. */
  readonly left = output<void>();

  private readonly storage = inject(CART_STORAGE);
  private readonly queue = inject(SendQueue);
  readonly bill = viewChild(TableBillComponent);
  readonly full = signal(false);
  readonly pending = signal(0);
  /** A split or settled bill has no short form, so it always gets the room of the full screen. */
  readonly wide = computed(() => this.full() || ['split', 'paid', 'old'].includes(this.bill()?.stage() ?? ''));

  ngOnInit() { this.pending.set(pendingOnDevice(this.storage, this.queue, this.scope(), this.order().sessionId)); }

  dismiss() {
    const bill = this.bill();
    // The bill is being made and sent to the printer; closing now would leave it issued but not on paper.
    if (bill?.printing()) return;
    if (bill?.justSettled()) { bill.leaveNow(); return; }
    this.closed.emit();
  }
}
