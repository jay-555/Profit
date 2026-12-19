import { CurrencyPipe } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, map, of, startWith, switchMap, timer } from 'rxjs';
import { ActiveBill, ActiveBillPage, OrderScope } from '../../core/models/order.models';
import { OrdersService } from '../../core/tenant/orders.service';

const statuses: Record<string,string> = {
  draft: 'Draft', 'awaiting-kitchen': 'Awaiting kitchen', 'in-kitchen': 'In kitchen',
  ready: 'Ready', served: 'Served', 'payment-due': 'Payment due', 'partially-paid': 'Part-paid',
  paid: 'Paid', billing: 'Billing started'
};

@Component({
  selector: 'app-active-bills',
  standalone: true,
  imports: [CurrencyPipe, RouterLink],
  templateUrl: './active-bills.component.html',
  styleUrl: './active-bills.component.css'
})
export class ActiveBillsComponent {
  readonly scope = input.required<OrderScope>();
  readonly canReadBilling = input(false);
  readonly canFindCustomers = input(false);
  private readonly orders = inject(OrdersService);
  readonly query = signal('');
  readonly paymentDue = signal(false);
  private readonly cursors = signal<(string | null)[]>([null]);
  private readonly revision = signal(0);
  private readonly request = computed(() => ({
    scope: this.scope(), query: this.query().trim(), due: this.canReadBilling() && this.paymentDue(),
    cursor: this.cursors().at(-1) ?? null, revision: this.revision()
  }));
  private readonly response = toSignal(toObservable(this.request).pipe(switchMap(request => timer(request.query ? 200 : 0).pipe(
    switchMap(() => this.orders.activeBills(request.scope, request.query, request.due, request.cursor)),
    map((page: ActiveBillPage) => {
      if (!Array.isArray(page?.rows) || (page.nextCursor !== null && typeof page.nextCursor !== 'string'))
        throw new Error('Invalid active bills response');
      return {request, page, failed: false};
    }),
    catchError(() => of({request, page: null, failed: true})),
    startWith({request, page: null, failed: false})
  ))));
  readonly current = computed(() => {
    const result = this.response();
    return result?.request === this.request() ? result : null;
  });
  readonly canGoBack = computed(() => this.cursors().length > 1);

  search(query: string) { this.cursors.set([null]); this.query.set(query); }
  filter(due: boolean) { this.cursors.set([null]); this.paymentDue.set(due); }
  refresh() { this.cursors.set([null]); this.revision.update(value => value + 1); }
  next() {
    const cursor = this.current()?.page?.nextCursor;
    if (cursor) this.cursors.update(pages => [...pages, cursor]);
  }
  previous() { if (this.canGoBack()) this.cursors.update(pages => pages.slice(0, -1)); }
  label(status: string) { return statuses[status] ?? 'Open'; }
  paymentAction(row: ActiveBill) {
    return this.canReadBilling() && (row.status === 'payment-due' || row.status === 'partially-paid');
  }
}
