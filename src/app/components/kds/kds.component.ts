import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HospitalityService } from '../../services/hospitality.service';
import { EntitlementsService } from '../../services/entitlements.service';
import { RoleService } from '../../services/role.service';
import { Order, OrderItem, OrderStatus } from '../../models/hospitality.model';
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
                  <span class="kds-col-count tabular">{{ column.orders.length }}</span>
                </div>
                <div class="kds-col-body">
                  @for (order of column.orders; track order.id) {
                    <article class="kds-ticket" [class.is-late]="isLate(order)">
                      <div class="kds-ticket-top">
                        <div class="kds-table">{{ order.tableNumber || channelLabel(order) }}</div>
                        <div class="kds-age tabular">{{ order.elapsedMinutes || 0 }}m</div>
                      </div>
                      <div class="kds-kot tabular">{{ order.orderNumber }}</div>
                      @if (isLate(order)) {
                        <div class="kds-late">
                          <app-icon name="clock" [size]="16"></app-icon>
                          <span>Late · past {{ order.prepTimeMinutes }}m</span>
                        </div>
                      }
                      <ul class="kds-lines">
                        @for (item of visibleItems(order); track item.id) {
                          <li>
                            <span class="kds-qty tabular">{{ item.quantity }}</span>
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
                      <button type="button" class="kds-bump" (click)="moveOrder(order.id, column.next)">{{ column.action }}</button>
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

  readonly stations = ['All Stations', 'Tandoor & Starters', 'Curry & Gravy', 'Breads & Rice', 'Beverages & Desserts'];
  readonly orders = this.hospitality.filteredOrders;

  readonly soldOutItems = computed(() => this.hospitality.menuItems().filter((item) => !item.isAvailable));

  readonly newOrders = computed(() => this.orders().filter((order) => (order.status === 'pending' || order.status === 'accepted') && this.matchesStation(order)));
  readonly preparingOrders = computed(() => this.orders().filter((order) => order.status === 'preparing' && this.matchesStation(order)));
  readonly readyOrders = computed(() => this.orders().filter((order) => order.status === 'ready' && this.matchesStation(order)));

  readonly columns = computed(() => [
    { id: 'new', title: 'New', action: 'Start', next: 'preparing' as OrderStatus, orders: this.newOrders(), empty: 'Pass is clear' },
    { id: 'prep', title: 'Preparing', action: 'Ready', next: 'ready' as OrderStatus, orders: this.preparingOrders(), empty: 'Nothing on the fire' },
    { id: 'ready', title: 'Ready', action: 'Served', next: 'served' as OrderStatus, orders: this.readyOrders(), empty: 'Nothing waiting' },
  ]);

  ngOnInit() {
    this.timer = window.setInterval(() => this.clock.set(this.formatClock()), 30000);
  }

  ngOnDestroy() {
    window.clearInterval(this.timer);
  }

  visibleItems(order: Order): OrderItem[] {
    const station = this.selectedStation();
    if (station === 'All Stations') return order.items;
    return order.items.filter((item) => this.itemStation(item.menuItemId, item.name) === station);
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

  moveOrder(orderId: string, nextStatus: OrderStatus) {
    const order = this.hospitality.orders().find((entry) => entry.id === orderId);
    this.hospitality.updateOrderStatus(orderId, nextStatus);
    if (order?.tableNumber && (nextStatus === 'served' || nextStatus === 'completed')) {
      const stillSeated = this.hospitality.orders().some(
        (entry) =>
          entry.id !== order.id &&
          entry.tableNumber === order.tableNumber &&
          entry.status !== 'served' &&
          entry.status !== 'completed' &&
          entry.status !== 'cancelled'
      );
      if (!stillSeated) this.hospitality.updateTableStatus(order.tableNumber, 'available');
    }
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
    }
  }

  private matchesStation(order: Order): boolean {
    const station = this.selectedStation();
    if (station === 'All Stations') return true;
    return order.items.some((item) => this.itemStation(item.menuItemId, item.name) === station);
  }

  private itemStation(menuItemId: string, name: string): string {
    const menu = this.hospitality.menuItems().find((item) => item.id === menuItemId);
    const label = name.toLowerCase();
    if (menu?.category === 'beverages' || menu?.category === 'desserts') return 'Beverages & Desserts';
    if (menu?.category === 'pizza' || label.includes('naan') || label.includes('biryani') || label.includes('dosa') || label.includes('rice')) {
      return 'Breads & Rice';
    }
    if (menu?.category === 'starters' || menu?.category === 'burgers') return 'Tandoor & Starters';
    return 'Curry & Gravy';
  }

  private formatClock(): string {
    return new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }
}
