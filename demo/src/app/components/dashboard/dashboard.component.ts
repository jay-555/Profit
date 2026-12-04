import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { HospitalityService } from '../../services/hospitality.service';
import { RoleService } from '../../services/role.service';
import { IconComponent } from '../shared/icon.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';
import { Order, OrderStatus, OrderType, PaymentMethod } from '../../models/hospitality.model';

interface PaceBar {
  label: string;
  value: number;
  orders: number;
  pct: number;
  peak: boolean;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, RouterLink, IconComponent, RoleGuardGateComponent],
  template: `
    @if (!roleService.isManager()) {
      <app-role-guard-gate requiredRole="General Manager"></app-role-guard-gate>
    } @else {
      <div class="ops-page">
        <header class="ops-header">
          <div class="ops-header-copy">
            <p class="ops-kicker">
              <span class="ops-live" aria-hidden="true"></span>
              Live operations · {{ hospitality.currentOutlet()?.name || 'All Jaipur outlets' }}
            </p>
            <h1 class="ops-title">Operations Overview</h1>
            <p class="ops-sub">Live dining pace, kitchen pass, and what the counter has settled this shift.</p>
          </div>
          <div class="ops-actions">
            <a routerLink="/reports" class="ops-btn">
              <app-icon name="reports" [size]="15"></app-icon>
              <span>Shift X-Report</span>
            </a>
            <a routerLink="/pos" class="ops-btn ops-btn-accent">
              <app-icon name="pos" [size]="16"></app-icon>
              <span>Open POS Terminal</span>
            </a>
          </div>
        </header>

        <section class="ops-kpis" aria-label="Key performance">
          <div class="ops-kpi">
            <div class="ops-kpi-label"><span>Gross revenue</span><span class="ops-tag">Today</span></div>
            <div class="ops-kpi-value tabular">₹{{ metrics().revenue | number:'1.0-0' }}</div>
            <p class="ops-kpi-meta">{{ metrics().settled | number:'1.0-0' }} settled · {{ metrics().open | number:'1.0-0' }} still open</p>
          </div>
          <div class="ops-kpi">
            <div class="ops-kpi-label"><span>Tickets</span></div>
            <div class="ops-kpi-value tabular">{{ metrics().count | number:'1.0-0' }}</div>
            <p class="ops-kpi-meta tabular">Avg {{ metrics().avgTurn }}m on the floor</p>
          </div>
          <div class="ops-kpi">
            <div class="ops-kpi-label"><span>Avg ticket</span></div>
            <div class="ops-kpi-value tabular">₹{{ metrics().aov | number:'1.0-0' }}</div>
            <p class="ops-kpi-meta">From tickets on this outlet</p>
          </div>
          <div class="ops-kpi">
            <div class="ops-kpi-label"><span>Floor occupancy</span></div>
            <div class="ops-kpi-value tabular">{{ metrics().occupied | number:'1.0-0' }} / {{ metrics().tables | number:'1.0-0' }}</div>
            <p class="ops-kpi-meta"><span class="ops-warn tabular">{{ metrics().occupancy }}%</span> · {{ metrics().billing }} billing</p>
          </div>
          <div class="ops-kpi">
            <div class="ops-kpi-label"><span>Repeat guests</span></div>
            <div class="ops-kpi-value tabular">{{ metrics().repeatRate }}%</div>
            <p class="ops-kpi-meta tabular">{{ metrics().newGuests | number:'1.0-0' }} new on file</p>
          </div>
        </section>

        <div class="ops-grid-main">
          <section class="ops-panel" aria-labelledby="pace-title">
            <div class="ops-panel-head">
              <div>
                <h2 id="pace-title" class="ops-panel-title">Revenue pace</h2>
                <p class="ops-panel-sub">Sales from tickets already on the book</p>
              </div>
              <div class="ops-segments" role="tablist" aria-label="Chart timeframe">
                <button type="button" class="ops-segment" role="tab" [class.is-active]="chartTimeframe() === 'hourly'" [attr.aria-selected]="chartTimeframe() === 'hourly'" (click)="chartTimeframe.set('hourly')">Today</button>
                @if (hasHistory()) {
                  <button type="button" class="ops-segment" role="tab" [class.is-active]="chartTimeframe() === 'weekly'" [attr.aria-selected]="chartTimeframe() === 'weekly'" (click)="chartTimeframe.set('weekly')">7 days</button>
                  <button type="button" class="ops-segment" role="tab" [class.is-active]="chartTimeframe() === 'monthly'" [attr.aria-selected]="chartTimeframe() === 'monthly'" (click)="chartTimeframe.set('monthly')">MTD</button>
                }
              </div>
            </div>
            <div class="ops-panel-body">
              @if (pace().bars.length === 0) {
                <p class="ops-empty">No timed tickets yet. A new order stamps the hour it is sent.</p>
              } @else {
                <div class="ops-chart" role="img" [attr.aria-label]="paceLabel()">
                  @for (bar of pace().bars; track bar.label) {
                    <div class="ops-col" [class.is-peak]="bar.peak">
                      <span class="ops-tip tabular">{{ bar.label }} · ₹{{ bar.value | number:'1.0-0' }} · {{ bar.orders | number:'1.0-0' }}</span>
                      <div class="ops-track"><div class="ops-fill" [style.height.%]="bar.pct"></div></div>
                      <span class="ops-xlabel">{{ bar.label }}</span>
                    </div>
                  }
                </div>
              }
            </div>
            <div class="ops-panel-foot">
              <div class="ops-legend">
                <span><i class="ops-swatch"></i>Standard</span>
                <span><i class="ops-swatch is-peak"></i>Peak window</span>
              </div>
              <span class="tabular">{{ pace().peakLabel }}</span>
            </div>
          </section>

          <section class="ops-panel" aria-labelledby="tender-title">
            <div class="ops-panel-head">
              <div>
                <h2 id="tender-title" class="ops-panel-title">Channels and tenders</h2>
                <p class="ops-panel-sub">Order mix and what the drawer has taken</p>
              </div>
            </div>
            <div class="ops-panel-body ops-stack">
              @if (channels().length === 0) {
                <p class="ops-empty">No open tickets for this outlet.</p>
              } @else {
                <div class="ops-metrics">
                  @for (row of channels(); track row.type; let i = $index) {
                    <div class="ops-metric">
                      <div class="ops-metric-top">
                        <span>{{ row.label }}</span>
                        <span class="tabular">{{ row.count | number:'1.0-0' }} · {{ row.pct }}%</span>
                      </div>
                      <div class="ops-progress"><div [style.width.%]="row.pct" [style.background]="channelColor(i)"></div></div>
                    </div>
                  }
                </div>
              }
              <div class="ops-tenders">
                <p class="ops-micro">Payment split</p>
                <div class="ops-tender-grid">
                  @for (tender of tenders(); track tender.method) {
                    <div class="ops-tender">
                      <span>{{ tender.label }}</span>
                      <strong class="tabular">₹{{ tender.amount | number:'1.0-0' }} <span>({{ tender.pct }}%)</span></strong>
                    </div>
                  }
                </div>
              </div>
            </div>
            <div class="ops-panel-foot">
              <span>GST collected</span>
              <span class="ops-mono tabular">₹{{ metrics().gst | number:'1.2-2' }}</span>
            </div>
          </section>
        </div>

        <div class="ops-grid-side">
          <section class="ops-panel" aria-labelledby="tickets-title">
            <div class="ops-panel-head">
              <div>
                <h2 id="tickets-title" class="ops-panel-title">Live tickets</h2>
                <p class="ops-panel-sub">Advance moves a ticket along the pass</p>
              </div>
              <span class="ops-tag">{{ tickets().length }} active</span>
            </div>
            @if (tickets().length === 0) {
              <p class="ops-empty">No tickets match that search. Try a table number or guest name.</p>
            } @else {
              <div class="ops-table-wrap">
                <table class="ops-table">
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>Channel</th>
                      <th>Items</th>
                      <th>Total</th>
                      <th>Status</th>
                      <th class="is-end">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (order of tickets(); track order.id) {
                      <tr>
                        <td>
                          <div class="ops-mono">{{ order.orderNumber }}</div>
                          <div class="ops-muted tabular">{{ order.elapsedMinutes || 0 }}m elapsed</div>
                        </td>
                        <td>
                          <div>{{ channelLabel(order.type) }}</div>
                          <div class="ops-muted">{{ order.tableNumber ? 'Table ' + order.tableNumber : order.customerName }}</div>
                        </td>
                        <td><div class="ops-clip">{{ itemSummary(order) }}</div></td>
                        <td>
                          <div class="tabular">₹{{ order.total | number:'1.0-0' }}</div>
                          <div class="ops-mono ops-muted">{{ payLabel(order.paymentMethod) }}</div>
                        </td>
                        <td><span class="ops-pill" [ngClass]="statusClass(order.status)"><i></i>{{ statusLabel(order.status) }}</span></td>
                        <td class="is-end">
                          <button type="button" class="ops-row-btn" (click)="advanceOrderStatus(order)" [disabled]="!canAdvance(order)">
                            {{ canAdvance(order) ? 'Advance' : 'Settled' }}
                          </button>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <div class="ops-cards">
                @for (order of tickets(); track order.id) {
                  <article class="ops-card">
                    <div>
                      <div class="ops-card-top">
                        <span class="ops-mono">{{ order.orderNumber }}</span>
                        <span class="ops-pill" [ngClass]="statusClass(order.status)"><i></i>{{ statusLabel(order.status) }}</span>
                      </div>
                      <p>{{ channelLabel(order.type) }} · {{ order.tableNumber ? 'Table ' + order.tableNumber : order.customerName }} · {{ order.elapsedMinutes || 0 }}m</p>
                      <p class="ops-clip">{{ itemSummary(order) }}</p>
                      <p class="tabular">₹{{ order.total | number:'1.0-0' }}</p>
                    </div>
                    <button type="button" class="ops-row-btn" (click)="advanceOrderStatus(order)" [disabled]="!canAdvance(order)">
                      {{ canAdvance(order) ? 'Advance' : 'Settled' }}
                    </button>
                  </article>
                }
              </div>
            }
          </section>

          <section class="ops-panel" aria-labelledby="pass-title">
            <div class="ops-panel-head">
              <div>
                <h2 id="pass-title" class="ops-panel-title">Kitchen pass</h2>
                <p class="ops-panel-sub">Hot line queue and highest grossing dishes</p>
              </div>
              <span class="ops-mono">Avg {{ pass().avgPrep }}m prep</span>
            </div>
            <div class="ops-panel-body ops-stack">
              <div class="ops-pass" aria-label="Kitchen counts">
                <div>
                  <span>New</span>
                  <strong class="tabular">{{ pass().fresh | number:'1.0-0' }}</strong>
                </div>
                <div class="is-prep">
                  <span>Preparing</span>
                  <strong class="tabular">{{ pass().preparing | number:'1.0-0' }}</strong>
                </div>
                <div class="is-ready">
                  <span>Ready</span>
                  <strong class="tabular">{{ pass().ready | number:'1.0-0' }}</strong>
                </div>
              </div>
              @if (topDishes().length === 0) {
                <p class="ops-empty">Dishes appear here once tickets carry line items.</p>
              } @else {
                <ul class="ops-dishes">
                  @for (dish of topDishes(); track dish.id) {
                    <li>
                      <img [src]="dish.image" [alt]="dish.name" width="42" height="42" />
                      <div class="ops-dish-copy">
                        <span class="ops-dish-name">
                          <i class="ops-diet" role="img" [class.is-veg]="dish.isVeg" [class.is-nonveg]="!dish.isVeg" [attr.aria-label]="dish.isVeg ? 'Vegetarian' : 'Non-vegetarian'"></i>
                          {{ dish.name }}
                        </span>
                        <span class="ops-muted tabular">{{ dish.qty | number:'1.0-0' }} portions</span>
                      </div>
                      <strong class="tabular">₹{{ dish.revenue | number:'1.0-0' }}</strong>
                    </li>
                  }
                </ul>
              }
            </div>
          </section>
        </div>
      </div>
    }
  `,
})
export class DashboardComponent {
  public hospitality = inject(HospitalityService);
  public roleService = inject(RoleService);

  chartTimeframe = signal<'hourly' | 'weekly' | 'monthly'>('hourly');

  private readonly book = computed(() => this.hospitality.filteredOrders().filter((order) => order.status !== 'cancelled'));

  readonly tickets = computed(() => this.book().filter((order) => order.paymentStatus !== 'paid' && order.status !== 'completed'));

  readonly metrics = computed(() => {
    const orders = this.book();
    const settledOrders = orders.filter((order) => order.paymentStatus === 'paid');
    const revenue = settledOrders.reduce((sum, order) => sum + order.total, 0);
    const count = orders.length;
    const settled = settledOrders.length;
    const tables = this.hospitality.tables();
    const occupied = tables.filter((table) => table.status === 'occupied' || table.status === 'billing').length;
    const billing = tables.filter((table) => table.status === 'billing').length;
    const guests = this.hospitality.customers();
    const repeat = guests.filter((guest) => guest.segment === 'Regular' || guest.segment === 'VIP').length;
    const timed = orders.filter((order) => (order.elapsedMinutes || 0) > 0);
    const avgTurn = timed.length ? Math.round(timed.reduce((sum, order) => sum + (order.elapsedMinutes || 0), 0) / timed.length) : 0;
    return {
      revenue,
      count,
      settled,
      open: count - settled,
      aov: count ? Math.round(revenue / count) : 0,
      occupied,
      tables: tables.length,
      occupancy: tables.length ? Math.round((occupied / tables.length) * 100) : 0,
      billing,
      repeatRate: guests.length ? Math.round((repeat / guests.length) * 100) : 0,
      newGuests: guests.filter((guest) => guest.segment === 'New').length,
      gst: orders.reduce((sum, order) => sum + order.tax, 0),
      avgTurn,
    };
  });

  readonly hasHistory = computed(() => {
    const days = new Set(this.book().map((order) => this.dayKey(order.createdAt)));
    return days.size > 1;
  });

  readonly pace = computed(() => {
    const orders = this.book();
    const frame = this.hasHistory() ? this.chartTimeframe() : 'hourly';
    let rows: { label: string; value: number; orders: number }[] = [];

    if (frame === 'hourly') {
      const buckets = new Map<number, { value: number; orders: number }>();
      for (const order of orders) {
        const hour = this.hourOf(order.createdAt);
        if (hour === null) continue;
        const slot = buckets.get(hour) ?? { value: 0, orders: 0 };
        slot.value += order.total;
        slot.orders += 1;
        buckets.set(hour, slot);
      }
      const hours = [...buckets.keys()].sort((a, b) => a - b);
      if (hours.length) {
        for (let hour = hours[0]; hour <= hours[hours.length - 1]; hour++) {
          const slot = buckets.get(hour) ?? { value: 0, orders: 0 };
          rows.push({ label: this.hourLabel(hour), value: slot.value, orders: slot.orders });
        }
      }
    } else if (frame === 'weekly') {
      const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      const today = (new Date().getDay() + 6) % 7;
      const total = orders.reduce((sum, order) => sum + order.total, 0);
      rows = labels.map((label, index) => ({
        label,
        value: index === today ? total : 0,
        orders: index === today ? orders.length : 0,
      }));
    } else {
      const week = Math.min(4, Math.ceil(new Date().getDate() / 7));
      const total = orders.reduce((sum, order) => sum + order.total, 0);
      rows = [1, 2, 3, 4].map((index) => ({
        label: `W${index}`,
        value: index === week ? total : 0,
        orders: index === week ? orders.length : 0,
      }));
    }

    const max = Math.max(1, ...rows.map((row) => row.value));
    const peakValue = Math.max(0, ...rows.map((row) => row.value));
    const bars: PaceBar[] = rows.map((row) => ({
      ...row,
      pct: peakValue > 0 ? Math.round((row.value / max) * 100) : 0,
      peak: peakValue > 0 && row.value === peakValue,
    }));
    const peak = bars.find((bar) => bar.peak);
    return {
      bars,
      peakLabel: peak ? `Peak: ${peak.label} (${peak.orders} tickets)` : 'No peak yet',
    };
  });

  readonly channels = computed(() => {
    const orders = this.book();
    const defs: { type: OrderType; label: string }[] = [
      { type: 'dine-in', label: 'Dine-in floor' },
      { type: 'takeaway', label: 'Takeaway counter' },
      { type: 'delivery', label: 'Direct delivery' },
      { type: 'parcel', label: 'Parcel' },
    ];
    return defs
      .map((def) => {
        const count = orders.filter((order) => order.type === def.type).length;
        return { ...def, count, pct: orders.length ? Math.round((count / orders.length) * 100) : 0 };
      })
      .filter((row) => row.count > 0);
  });

  readonly tenders = computed(() => {
    const orders = this.book();
    const revenue = orders.reduce((sum, order) => sum + order.total, 0);
    const defs: { method: PaymentMethod; label: string }[] = [
      { method: 'upi', label: 'UPI / QR' },
      { method: 'card', label: 'Card' },
      { method: 'cash', label: 'Cash drawer' },
      { method: 'split', label: 'Split' },
    ];
    return defs.map((def) => {
      const amount = orders.filter((order) => order.paymentMethod === def.method).reduce((sum, order) => sum + order.total, 0);
      return { ...def, amount, pct: revenue ? Math.round((amount / revenue) * 100) : 0 };
    });
  });

  readonly pass = computed(() => {
    const orders = this.book();
    const active = orders.filter((order) => ['pending', 'accepted', 'preparing', 'ready'].includes(order.status));
    const avg = active.length ? Math.round(active.reduce((sum, order) => sum + (order.prepTimeMinutes || 0), 0) / active.length) : 0;
    return {
      fresh: orders.filter((order) => order.status === 'pending' || order.status === 'accepted').length,
      preparing: orders.filter((order) => order.status === 'preparing').length,
      ready: orders.filter((order) => order.status === 'ready').length,
      avgPrep: avg,
    };
  });

  readonly topDishes = computed(() => {
    const totals = new Map<string, { id: string; name: string; qty: number; revenue: number }>();
    for (const order of this.book()) {
      for (const item of order.items) {
        const current = totals.get(item.menuItemId) ?? { id: item.menuItemId, name: item.name, qty: 0, revenue: 0 };
        current.qty += item.quantity;
        current.revenue += item.quantity * item.price;
        totals.set(item.menuItemId, current);
      }
    }
    return [...totals.values()]
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 4)
      .map((row) => {
        const menu = this.hospitality.menuItems().find((item) => item.id === row.id);
        return { ...row, image: menu?.image || '', isVeg: menu?.isVeg ?? true };
      });
  });

  paceLabel(): string {
    const peak = this.pace().peakLabel;
    return `Revenue pace. ${peak}`;
  }

  channelColor(index: number): string {
    return ['var(--ink-primary)', 'var(--accent-primary)', 'var(--ink-muted)', 'var(--border-strong)'][index] || 'var(--ink-primary)';
  }

  channelLabel(type: OrderType): string {
    if (type === 'dine-in') return 'Dine-in';
    if (type === 'takeaway') return 'Takeaway';
    if (type === 'delivery') return 'Delivery';
    return 'Parcel';
  }

  payLabel(method: PaymentMethod): string {
    if (method === 'upi') return 'UPI';
    if (method === 'card') return 'CARD';
    if (method === 'cash') return 'CASH';
    return 'SPLIT';
  }

  itemSummary(order: Order): string {
    return order.items.map((item) => `${item.quantity}× ${item.name}`).join(', ');
  }

  statusClass(status: OrderStatus): string {
    if (status === 'preparing') return 'is-warning';
    if (status === 'ready' || status === 'served' || status === 'completed') return 'is-success';
    if (status === 'accepted') return 'is-info';
    if (status === 'cancelled') return 'is-danger';
    return 'is-neutral';
  }

  statusLabel(status: OrderStatus): string {
    return status === 'completed' ? 'SETTLED' : status.toUpperCase();
  }

  canAdvance(order: Order): boolean {
    return order.status !== 'completed' && order.status !== 'cancelled';
  }

  advanceOrderStatus(order: Order) {
    const sequence: OrderStatus[] = ['pending', 'accepted', 'preparing', 'ready', 'served', 'completed'];
    const index = sequence.indexOf(order.status);
    if (index > -1 && index < sequence.length - 1) {
      this.hospitality.updateOrderStatus(order.id, sequence[index + 1]);
    }
  }

  private dayKey(createdAt: string): string {
    const dated = createdAt.match(/\d{4}-\d{2}-\d{2}/);
    return dated ? dated[0] : 'today';
  }

  private hourOf(createdAt: string): number | null {
    if (/just now/i.test(createdAt)) return new Date().getHours();
    const match = createdAt.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    if (!match) return null;
    let hour = Number(match[1]);
    const meridiem = match[3].toUpperCase();
    if (meridiem === 'PM' && hour !== 12) hour += 12;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    return hour;
  }

  private hourLabel(hour: number): string {
    const suffix = hour >= 12 ? 'PM' : 'AM';
    const clock = hour % 12 || 12;
    return `${String(clock).padStart(2, '0')} ${suffix}`;
  }
}
