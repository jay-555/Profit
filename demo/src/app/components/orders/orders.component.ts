import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HospitalityService } from '../../services/hospitality.service';
import { RoleService } from '../../services/role.service';
import { Order, OrderStatus, OrderType, PaymentMethod } from '../../models/hospitality.model';
import { IconComponent } from '../shared/icon.component';
import { BookStateComponent } from '../shared/book-state.component';
import { ToastService } from '../../services/toast.service';
import { ExportService } from '../../services/export.service';

@Component({
  selector: 'app-orders',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent, BookStateComponent],
  template: `
    <div class="book-page">
      <header class="book-bar">
        <div>
          <p class="book-kicker">{{ filteredOrders().length }} tickets</p>
          <h1 class="book-title">Orders</h1>
        </div>
        <div class="book-actions">
          <button type="button" (click)="exportCsv()">Export</button>
          <button type="button" class="book-primary" (click)="openCreate()">New order</button>
        </div>
      </header>

      <div class="book-filters">
        <label class="book-search">
          <span>Search</span>
          <input [ngModel]="searchFilter()" (ngModelChange)="searchFilter.set($event)" placeholder="KOT, guest, phone, table" />
        </label>
        <label>
          <span>Channel</span>
          <select [ngModel]="typeFilter()" (ngModelChange)="typeFilter.set($event)">
            <option value="all">All channels</option>
            <option value="dine-in">Dine-in</option>
            <option value="takeaway">Takeaway</option>
            <option value="delivery">Delivery</option>
            <option value="parcel">Parcel</option>
          </select>
        </label>
        <label>
          <span>Status</span>
          <select [ngModel]="statusFilter()" (ngModelChange)="statusFilter.set($event)">
            <option value="all">All statuses</option>
            @for (status of statuses; track status) {
              <option [value]="status">{{ status }}</option>
            }
          </select>
        </label>
        <button type="button" (click)="resetFilters()">Clear</button>
      </div>

      @if (phase() === 'loading') {
        <app-book-state icon="clock" line="Reading tickets." actionLabel="Show the book" (action)="phase.set('ready')"></app-book-state>
      } @else if (phase() === 'error') {
        <app-book-state icon="alert-circle" line="Tickets did not load." actionLabel="Try again" (action)="phase.set('ready')"></app-book-state>
      } @else if (filteredOrders().length === 0) {
        <app-book-state icon="orders" line="No tickets match these filters." actionLabel="Clear filters" (action)="resetFilters()"></app-book-state>
      } @else {
      <div class="book-table-wrap">
        <table class="book-table">
          <thead>
            <tr>
              <th>Ticket</th>
              <th>Guest</th>
              <th>Channel</th>
              <th>Status</th>
              <th class="is-num">Total</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (order of filteredOrders(); track order.id) {
              <tr>
                <td>
                  <div class="book-kot tabular">{{ order.orderNumber }}</div>
                  <div class="book-muted">{{ order.createdAt }}</div>
                </td>
                <td>
                  <div>{{ order.customerName }}</div>
                  <div class="book-muted">{{ order.tableNumber || order.customerPhone }}</div>
                </td>
                <td>{{ order.type }}</td>
                <td>
                  <select class="book-status" [attr.data-status]="order.status" [ngModel]="order.status" (ngModelChange)="onStatusChange(order, $event)">
                    @for (status of statuses; track status) {
                      <option [value]="status">{{ status }}</option>
                    }
                  </select>
                </td>
                <td class="is-num tabular">₹{{ order.total | number:'1.0-2' }}</td>
                <td class="book-row-actions">
                  <button type="button" (click)="printBill(order)">Print</button>
                  <button type="button" (click)="openOrderDetails(order)">Details</button>
                  <button type="button" (click)="confirmCancelOrder(order)">Cancel</button>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      <div class="book-cards">
        @for (order of filteredOrders(); track order.id) {
          <article class="book-card">
            <div class="book-card-top">
              <div>
                <div class="book-kot tabular">{{ order.orderNumber }}</div>
                <div class="book-muted">{{ order.createdAt }} · {{ order.type }}</div>
              </div>
              <div class="tabular">₹{{ order.total | number:'1.0-2' }}</div>
            </div>
            <div>{{ order.customerName }}</div>
            <div class="book-muted">{{ order.tableNumber || 'No table' }} · {{ order.customerPhone }}</div>
            <label>
              Status
              <select class="book-status" [attr.data-status]="order.status" [ngModel]="order.status" (ngModelChange)="onStatusChange(order, $event)">
                @for (status of statuses; track status) {
                  <option [value]="status">{{ status }}</option>
                }
              </select>
            </label>
            <div class="book-row-actions">
              <button type="button" (click)="printBill(order)">Print</button>
              <button type="button" (click)="openOrderDetails(order)">Details</button>
              <button type="button" (click)="confirmCancelOrder(order)">Cancel</button>
            </div>
          </article>
        }
      </div>
      }

      @if (selectedOrder(); as order) {
        <div class="book-scrim" (click)="selectedOrder.set(null)">
          <aside id="book-drawer" class="book-drawer" role="dialog" aria-modal="true" [attr.aria-label]="order.orderNumber" (click)="$event.stopPropagation()">
            <header>
              <div>
                <p class="book-kicker">{{ order.type }} · {{ order.outletName }}</p>
                <h2 class="tabular">{{ order.orderNumber }}</h2>
                <p class="book-muted">{{ order.createdAt }}</p>
              </div>
              <button type="button" (click)="selectedOrder.set(null)" aria-label="Close order">
                <app-icon name="x" [size]="16"></app-icon>
              </button>
            </header>
            <dl class="book-meta">
              <div><dt>Guest</dt><dd>{{ order.customerName }}</dd></div>
              <div><dt>Phone</dt><dd class="tabular">{{ order.customerPhone }}</dd></div>
              @if (order.tableNumber) {
                <div><dt>Table</dt><dd class="tabular">{{ order.tableNumber }}</dd></div>
              }
              <div><dt>Server</dt><dd>{{ order.serverName || 'Mukesh Singh' }}</dd></div>
            </dl>
            @if (order.notes) {
              <p class="book-note">{{ order.notes }}</p>
            }
            <ul class="book-lines">
              @for (item of order.items; track item.id) {
                <li>
                  <span>{{ item.quantity | number:'1.0-0' }} × {{ item.name }}</span>
                  <span class="tabular">₹{{ item.price * item.quantity | number:'1.0-2' }}</span>
                </li>
              }
            </ul>
            <dl class="book-totals">
              <div><dt>Subtotal</dt><dd class="tabular">₹{{ order.subtotal | number:'1.0-2' }}</dd></div>
              @if (order.discount > 0) {
                <div><dt>Discount</dt><dd class="tabular">−₹{{ order.discount | number:'1.0-2' }}</dd></div>
              }
              <div><dt>GST</dt><dd class="tabular">₹{{ order.tax | number:'1.0-2' }}</dd></div>
              @if (order.serviceCharge > 0) {
                <div><dt>Service</dt><dd class="tabular">₹{{ order.serviceCharge | number:'1.0-2' }}</dd></div>
              }
              <div><dt>Total</dt><dd class="tabular">₹{{ order.total | number:'1.0-2' }}</dd></div>
            </dl>
            <div class="book-status-set">
              @for (status of openStatuses; track status) {
                <button type="button" [class.is-active]="order.status === status" (click)="onStatusChange(order, status)">{{ status }}</button>
              }
            </div>
            <div class="book-row-actions">
              <button type="button" (click)="printBill(order)">Print bill</button>
              <button type="button" class="book-primary" (click)="selectedOrder.set(null)">Done</button>
            </div>
          </aside>
        </div>
      }

      @if (printingOrder(); as bill) {
        <div class="book-scrim" (click)="printingOrder.set(null)">
          <div id="book-print" class="book-print" role="dialog" aria-modal="true" aria-labelledby="book-print-title" (click)="$event.stopPropagation()">
            <h2 id="book-print-title">HospitalityOS</h2>
            <p>{{ bill.outletName }}</p>
            <p class="book-muted">GSTIN 08AAACH7489M1Z8</p>
            <p class="tabular">{{ bill.orderNumber }} · {{ bill.createdAt }}</p>
            <ul class="book-lines">
              @for (item of bill.items; track item.id) {
                <li>
                  <span>{{ item.quantity | number:'1.0-0' }} × {{ item.name }}</span>
                  <span class="tabular">₹{{ item.price * item.quantity | number:'1.0-2' }}</span>
                </li>
              }
            </ul>
            <dl class="book-totals">
              <div><dt>Subtotal</dt><dd class="tabular">₹{{ bill.subtotal | number:'1.0-2' }}</dd></div>
              @if (bill.discount > 0) {
                <div><dt>Discount</dt><dd class="tabular">−₹{{ bill.discount | number:'1.0-2' }}</dd></div>
              }
              <div><dt>CGST</dt><dd class="tabular">₹{{ bill.tax / 2 | number:'1.0-2' }}</dd></div>
              <div><dt>SGST</dt><dd class="tabular">₹{{ bill.tax / 2 | number:'1.0-2' }}</dd></div>
              <div><dt>Total</dt><dd class="tabular">₹{{ bill.total | number:'1.0-2' }}</dd></div>
            </dl>
            <p class="book-muted">{{ bill.paymentMethod }} · {{ bill.paymentStatus }}</p>
            <div class="book-row-actions">
              <button type="button" class="book-primary" (click)="simulatePhysicalPrint()">Trigger print</button>
              <button type="button" (click)="printingOrder.set(null)">Close</button>
            </div>
          </div>
        </div>
      }

      @if (showNewOrderModal()) {
        <div class="book-scrim" (click)="showNewOrderModal.set(false)">
          <div id="book-create" class="book-dialog" role="dialog" aria-modal="true" aria-labelledby="book-create-title" (click)="$event.stopPropagation()">
            <header>
              <h2 id="book-create-title">Quick order</h2>
              <button type="button" (click)="showNewOrderModal.set(false)" aria-label="Close new order">
                <app-icon name="x" [size]="16"></app-icon>
              </button>
            </header>
            <label>Channel
              <select [(ngModel)]="newOrderType">
                <option value="dine-in">Dine-in</option>
                <option value="takeaway">Takeaway</option>
                <option value="delivery">Delivery</option>
                <option value="parcel">Parcel</option>
              </select>
            </label>
            @if (newOrderType === 'dine-in') {
              <label>Table
                <select [(ngModel)]="newOrderTable">
                  @for (table of hospitality.tables(); track table.id) {
                    <option [value]="table.tableNumber">{{ table.tableNumber }} · {{ table.zone }}</option>
                  }
                </select>
              </label>
            }
            <label>Guest<input [(ngModel)]="newOrderCustomer" /></label>
            <label>Phone<input [(ngModel)]="newOrderPhone" /></label>
            <label>Dish
              <select [(ngModel)]="newOrderDishId">
                @for (item of hospitality.menuItems(); track item.id) {
                  <option [value]="item.id">{{ item.name }} — ₹{{ item.price | number:'1.0-0' }}</option>
                }
              </select>
            </label>
            <div class="book-pay" role="group" aria-label="Payment method">
              @for (method of payMethods; track method) {
                <button type="button" [class.is-active]="newOrderPaymentMethod === method" (click)="newOrderPaymentMethod = method">{{ method }}</button>
              }
            </div>
            <div class="book-row-actions">
              <button type="button" (click)="showNewOrderModal.set(false)">Cancel</button>
              <button type="button" class="book-primary" (click)="submitQuickOrder()">Send to kitchen</button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class OrdersComponent {
  phase = signal<'ready' | 'loading' | 'error'>('ready');
  searchFilter = signal('');
  typeFilter = signal<string>('all');
  statusFilter = signal<string>('all');

  selectedOrder = signal<Order | null>(null);
  printingOrder = signal<Order | null>(null);
  showNewOrderModal = signal(false);

  newOrderType: OrderType = 'dine-in';
  newOrderTable = 'T-01';
  newOrderCustomer = 'Vikramaditya Rathore';
  newOrderPhone = '+91 98290 88221';
  newOrderDishId = 'item-1';
  newOrderPaymentMethod: PaymentMethod = 'upi';

  readonly statuses: OrderStatus[] = ['pending', 'accepted', 'preparing', 'ready', 'served', 'completed', 'cancelled'];
  readonly openStatuses: OrderStatus[] = ['pending', 'accepted', 'preparing', 'ready', 'served', 'completed'];
  readonly payMethods: PaymentMethod[] = ['upi', 'card', 'cash'];

  readonly filteredOrders = computed(() => {
    const list = this.hospitality.filteredOrders();
    const query = this.searchFilter().toLowerCase().trim();
    const type = this.typeFilter();
    const status = this.statusFilter();

    return list.filter((ord) => {
      if (type !== 'all' && ord.type !== type) return false;
      if (status !== 'all' && ord.status !== status) return false;
      if (!query) return true;
      return (
        ord.orderNumber.toLowerCase().includes(query) ||
        ord.customerName.toLowerCase().includes(query) ||
        ord.customerPhone.toLowerCase().includes(query) ||
        (ord.tableNumber && ord.tableNumber.toLowerCase().includes(query))
      );
    });
  });

  hospitality = inject(HospitalityService);
  roleService = inject(RoleService);
  private toast = inject(ToastService);
  private exporter = inject(ExportService);

  resetFilters() {
    this.searchFilter.set('');
    this.typeFilter.set('all');
    this.statusFilter.set('all');
  }

  openOrderDetails(order: Order) {
    this.selectedOrder.set(order);
    setTimeout(() => document.querySelector<HTMLElement>('#book-drawer button')?.focus(), 50);
  }

  printBill(order: Order) {
    this.printingOrder.set(order);
    setTimeout(() => document.querySelector<HTMLElement>('#book-print button')?.focus(), 50);
  }

  simulatePhysicalPrint() {
    this.toast.success('Thermal Bill Printed', `Receipt sent to billing printer for ${this.printingOrder()?.orderNumber}`);
    this.printingOrder.set(null);
  }

  onStatusChange(order: Order, newStatus: OrderStatus) {
    if (newStatus === 'cancelled') {
      this.confirmCancelOrder(order);
      return;
    }

    if (newStatus === 'completed' && this.roleService.isWaiter()) {
      this.roleService.requestManagerPin(`Settle & Finalize Order [${order.orderNumber}]`, () => {
        this.hospitality.updateOrderStatus(order.id, newStatus);
        if (this.selectedOrder()?.id === order.id) {
          this.selectedOrder()!.status = newStatus;
        }
      });
      return;
    }

    this.hospitality.updateOrderStatus(order.id, newStatus);
    if (this.selectedOrder()?.id === order.id) {
      this.selectedOrder()!.status = newStatus;
    }
  }

  confirmCancelOrder(order: Order) {
    if (this.roleService.isManager()) {
      if (confirm(`Are you sure you want to cancel order ${order.orderNumber}?`)) {
        this.hospitality.cancelOrder(order.id);
      }
    } else {
      this.roleService.requestManagerPin(`Void/Cancel Order [${order.orderNumber}]`, () => {
        this.hospitality.cancelOrder(order.id);
      });
    }
  }

  openCreate() {
    this.showNewOrderModal.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('#book-create select')?.focus(), 50);
  }

  submitQuickOrder() {
    const dish = this.hospitality.menuItems().find((i) => i.id === this.newOrderDishId) || this.hospitality.menuItems()[0];
    const subtotal = dish.price;
    const tax = Math.round(subtotal * 0.05 * 100) / 100;
    const total = subtotal + tax;

    this.hospitality.createOrder({
      type: this.newOrderType,
      tableNumber: this.newOrderType === 'dine-in' ? this.newOrderTable : undefined,
      customerName: this.newOrderCustomer,
      customerPhone: this.newOrderPhone,
      items: [{ id: 'oi-' + Date.now(), menuItemId: dish.id, name: dish.name, quantity: 1, price: dish.price }],
      subtotal,
      tax,
      discount: 0,
      serviceCharge: 0,
      total,
      paymentMethod: this.newOrderPaymentMethod,
      paymentStatus: 'paid',
    });

    this.showNewOrderModal.set(false);
  }

  exportCsv() {
    const headers = ['Order Number', 'Type', 'Table', 'Customer', 'Phone', 'Outlet', 'Subtotal (INR)', 'Tax', 'Total (INR)', 'Payment Status', 'Order Status', 'Created At'];
    const rows = this.filteredOrders().map((o) => [
      o.orderNumber,
      o.type,
      o.tableNumber || 'N/A',
      o.customerName,
      o.customerPhone,
      o.outletName,
      o.subtotal,
      o.tax,
      o.total,
      o.paymentStatus,
      o.status,
      o.createdAt,
    ]);
    this.exporter.downloadCsv('HospitalityOS-Orders', headers, rows);
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    if (this.showNewOrderModal()) this.showNewOrderModal.set(false);
    else if (this.printingOrder()) this.printingOrder.set(null);
    else if (this.selectedOrder()) this.selectedOrder.set(null);
  }
}
