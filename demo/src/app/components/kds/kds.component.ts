import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HospitalityService } from '../../services/hospitality.service';
import { EntitlementsService } from '../../services/entitlements.service';
import { RoleService } from '../../services/role.service';
import { KITCHEN_STATIONS, Order, OrderItem, OrderStatus } from '../../models/hospitality.model';

interface PassTicket {
  id: string;
  order: Order;
  batchId: string;
  items: OrderItem[];
}
import { IconComponent } from '../shared/icon.component';
import { LockedFeatureComponent } from '../shared/locked-feature.component';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-kds',
  standalone: true,
  imports: [CommonModule, IconComponent, LockedFeatureComponent],
  template: `
    @if (!entitlements.isFeatureEnabled('feat-kds')) {
      <app-locked-feature
        featureTitle="Kitchen Display System (KDS)"
        planRequirement="Growth"
        description="Streamline kitchen communications with real-time digital Kanban bump screens, prep timers and multi-station routing."
      ></app-locked-feature>
    } @else {
      <div class="kds-bleed">
        <div class="kds-shell">
          <header class="kds-bar">
            <div>
              <p class="kds-kicker">Hot line · {{ roleService.currentUser().name }}</p>
              <h1 class="kds-title">Kitchen pass</h1>
            </div>
            <div class="kds-stations" role="tablist" aria-label="Kitchen station">
              @for (station of stations; track station) {
                <button
                  type="button"
                  role="tab"
                  [attr.aria-selected]="selectedStation() === station"
                  [class.is-active]="selectedStation() === station"
                  (click)="selectedStation.set(station)"
                >
                  {{ station }}
                </button>
              }
            </div>
            <div class="kds-clock tabular" aria-label="Service clock">
              {{ clock() }}
              <span>Service clock</span>
            </div>
          </header>

          <div class="kds-board">
            @for (column of columns(); track column.id) {
              <section class="kds-col" [class.is-new]="column.id === 'new'" [class.is-prep]="column.id === 'prep'" [class.is-ready]="column.id === 'ready'" [attr.aria-label]="column.title">
                <div class="kds-col-head">
                  <span class="kds-col-label">
                    @if (column.id === 'ready') {
                      <app-icon name="check" [size]="16"></app-icon>
                    }
                    {{ column.title }}
                  </span>
                  <span class="kds-col-count tabular">{{ column.tickets.length }}</span>
                </div>
                <div class="kds-col-body">
                  @for (ticket of column.tickets; track ticket.id) {
                    <article class="kds-ticket" [class.is-late]="isLate(ticket.order)">
                      <div class="kds-ticket-top">
                        <div class="kds-table">{{ ticket.order.tableNumber || channelLabel(ticket.order) }}</div>
                        <div class="kds-age tabular">{{ ticket.order.elapsedMinutes || 0 }}m</div>
                      </div>
                      <div class="kds-kot tabular">{{ ticket.order.orderNumber }}</div>
                      @if (isLate(ticket.order)) {
                        <div class="kds-late">
                          <app-icon name="clock" [size]="16"></app-icon>
                          <span>Late · past {{ ticket.order.prepTimeMinutes }}m</span>
                        </div>
                      }
                      <ul class="kds-lines">
                        @for (item of ticket.items; track item.id) {
                          <li>
                            <span class="kds-qty tabular">{{ item.quantity | number:'1.0-0' }}</span>
                            <span>
                              {{ item.name }}
                              @if (item.variant) {
                                <span class="kds-note">{{ item.variant }}</span>
                              }
                              @if (item.instructions) {
                                <span class="kds-note">{{ item.instructions }}</span>
                              }
                            </span>
                          </li>
                        }
                      </ul>
                      <button type="button" class="kds-bump" (click)="moveOrder(ticket.order.id, ticket.batchId, column.next)">{{ column.action }}</button>
                    </article>
                  } @empty {
                    <p class="kds-empty">{{ selectedStation() === 'All Stations' ? column.empty : 'Nothing for this station' }}</p>
                  }
                </div>
              </section>
            }

            <aside class="kds-col is-86" aria-label="86 list">
              <div class="kds-col-head">
                <span>86 list</span>
                <span class="kds-col-count tabular">{{ soldOutItems().length }}</span>
              </div>
              <div class="kds-col-body">
                <button type="button" class="kds-restore" (click)="open86()">86 a dish</button>
                @for (item of soldOutItems(); track item.id) {
                  <div class="kds-86-item">
                    <div>
                      <div class="kds-86-name">{{ item.name }}</div>
                      <div class="kds-86-meta">Sold out</div>
                    </div>
                    <button type="button" class="kds-restore" (click)="toggle86(item.id, item.name, item.isAvailable)">Restore</button>
                  </div>
                } @empty {
                  <p class="kds-empty">No dishes are 86’d</p>
                }
              </div>
            </aside>
          </div>
        </div>

        @if (show86Modal()) {
          <div class="kds-scrim" (click)="close86()">
            <div id="kds-86" class="kds-dialog" role="dialog" aria-modal="true" aria-labelledby="kds-86-title" (click)="$event.stopPropagation()">
              <div class="kds-dialog-head">
                <h2 id="kds-86-title">86 a dish</h2>
                <button type="button" (click)="close86()" aria-label="Close 86 list">
                  <app-icon name="x" [size]="16"></app-icon>
                </button>
              </div>
              <div class="kds-dialog-list">
                @for (item of hospitality.menuItems(); track item.id) {
                  <div class="kds-86-row">
                    <span>{{ item.name }}</span>
                    <button type="button" (click)="toggle86(item.id, item.name, item.isAvailable)">
                      {{ item.isAvailable ? '86' : 'Restore' }}
                    </button>
                  </div>
                }
              </div>
            </div>
          </div>
        }
      </div>
    }
  `,
})
export class KdsComponent implements OnInit, OnDestroy {
  public hospitality = inject(HospitalityService);
  public entitlements = inject(EntitlementsService);
  public roleService = inject(RoleService);
  private toast = inject(ToastService);

  show86Modal = signal(false);
  selectedStation = signal<string>('All Stations');
  clock = signal(this.formatClock());
  private timer = 0;

  readonly stations = ['All Stations', ...KITCHEN_STATIONS];
  readonly orders = this.hospitality.filteredOrders;

  readonly soldOutItems = computed(() => this.hospitality.menuItems().filter((item) => !item.isAvailable));

  readonly passTickets = computed(() => {
    const tickets: PassTicket[] = [];
    for (const order of this.orders()) {
      if (order.paymentStatus === 'paid' || order.status === 'completed' || order.status === 'cancelled') continue;
      for (const batch of this.hospitality.kotBatches(order)) {
        if (batch.status === 'served' || batch.status === 'completed' || batch.status === 'cancelled') continue;
        const items = this.visibleItems(batch.items);
        if (!items.length) continue;
        tickets.push({ id: `${order.id}:${batch.id}`, order, batchId: batch.id, items });
      }
    }
    return tickets;
  });

  readonly columns = computed(() => {
    const tickets = this.passTickets();
    return [
      { id: 'new', title: 'New', action: 'Start', next: 'preparing' as OrderStatus, tickets: tickets.filter((ticket) => this.batchStatus(ticket) === 'pending' || this.batchStatus(ticket) === 'accepted'), empty: 'Pass is clear' },
      { id: 'prep', title: 'Preparing', action: 'Ready', next: 'ready' as OrderStatus, tickets: tickets.filter((ticket) => this.batchStatus(ticket) === 'preparing'), empty: 'Nothing on the fire' },
      { id: 'ready', title: 'Ready', action: 'Served', next: 'served' as OrderStatus, tickets: tickets.filter((ticket) => this.batchStatus(ticket) === 'ready'), empty: 'Nothing waiting' },
    ];
  });

  ngOnInit() {
    this.timer = window.setInterval(() => this.clock.set(this.formatClock()), 30000);
  }

  ngOnDestroy() {
    window.clearInterval(this.timer);
  }

  visibleItems(items: OrderItem[]): OrderItem[] {
    const station = this.selectedStation();
    if (station === 'All Stations') return items;
    return items.filter((item) => this.itemStation(item.menuItemId) === station);
  }

  private batchStatus(ticket: PassTicket): OrderStatus {
    return this.hospitality.kotBatches(ticket.order).find((batch) => batch.id === ticket.batchId)?.status || 'pending';
  }

  isLate(order: Order): boolean {
    return (order.elapsedMinutes || 0) > (order.prepTimeMinutes || 0);
  }

  channelLabel(order: Order): string {
    if (order.type === 'dine-in') return 'Dine-in';
    if (order.type === 'takeaway') return 'Takeaway';
    if (order.type === 'delivery') return 'Delivery';
    return 'Parcel';
  }

  moveOrder(orderId: string, batchId: string, nextStatus: OrderStatus) {
    this.hospitality.bumpKotBatch(orderId, batchId, nextStatus);
  }

  toggle86(itemId: string, itemName: string, currentlyAvailable: boolean) {
    this.hospitality.toggleItemAvailability(itemId);
    if (currentlyAvailable) {
      this.toast.error('Item 86ed (Sold Out)', `${itemName} is now marked SOLD OUT across POS and Waiter handhelds.`);
    } else {
      this.toast.success('Item Back in Stock', `${itemName} is restored to active live ordering.`);
    }
  }

  open86() {
    this.show86Modal.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('#kds-86 button')?.focus(), 50);
  }

  close86() {
    this.show86Modal.set(false);
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent) {
    if (!this.show86Modal()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close86();
      return;
    }
    if (event.key === 'Tab') this.trap(event, 'kds-86');
  }

  private trap(event: KeyboardEvent, rootId: string) {
    const root = document.getElementById(rootId);
    if (!root) return;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea')).filter(
      (node) => !node.hasAttribute('disabled') && node.tabIndex !== -1
    );
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (!active || !root.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  private itemStation(menuItemId: string): string {
    const menu = this.hospitality.menuItems().find((item) => item.id === menuItemId);
    return menu?.station || 'Curry';
  }

  private formatClock(): string {
    return new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }
}
