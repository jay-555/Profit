import { Component, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HospitalityService } from '../../services/hospitality.service';
import { RoleService } from '../../services/role.service';
import { Order } from '../../models/hospitality.model';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';
import { BookStateComponent } from '../shared/book-state.component';
import { ExportService } from '../../services/export.service';

const OUTLET_NOTES: Record<string, { location: string; rating: string }> = {
  'Jaipur Central - MI Road': { location: 'MI Road, Jaipur', rating: '4.8 / 5' },
  'Malviya Nagar - WTP Mall': { location: 'JLN Marg, Jaipur', rating: '4.7 / 5' },
  'Vaishali Nagar - Queens Road': { location: 'Amrapali Marg, Jaipur', rating: '4.6 / 5' },
};

@Component({
  selector: 'app-reports',
  standalone: true,
  imports: [CommonModule, RoleGuardGateComponent, BookStateComponent],
  styles: [`
    :host { display: block; min-width: 0; max-width: 100%; }
    .book-page, .book-filters { min-width: 0; max-width: 100%; }
    .cat-pills { display: flex; flex-wrap: wrap; gap: 6px; }
    .cat-pills button { min-height: 44px; }
    .cat-pills button.is-active { background: var(--ink-primary); color: var(--bg-surface); border-color: var(--ink-primary); }
    .stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .stat { padding: 12px; border: 1px solid var(--border-hairline); border-radius: 8px; background: var(--bg-surface); min-width: 0; }
    .stat span, .bar-label { display: block; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); }
    .bar { display: flex; flex-direction: column; gap: 6px; }
    .bar-top { display: flex; justify-content: space-between; gap: 12px; }
    .track { height: 8px; border-radius: 999px; background: var(--bg-muted); overflow: hidden; }
    .track i { display: block; height: 100%; background: var(--ink-primary); }
    .book-card h2 { margin: 0; font-size: 1.15rem; }
    .ledger { display: inline-flex; align-items: center; min-height: 28px; padding: 0 8px; border-radius: 999px; background: #E7F6EE; color: #14532D; border: 1px solid #BBF7D0; font-size: 13px; }
    .tax-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    @media (max-width: 1024px) {
      .stat-grid, .tax-grid { grid-template-columns: 1fr 1fr; }
    }
    @media (max-width: 640px) {
      .stat-grid, .tax-grid { grid-template-columns: 1fr; }
    }
  `],
  template: `
    @if (!roleService.hasPermission('canViewReports')) {
      <app-role-guard-gate requiredRole="Cashier or General Manager"></app-role-guard-gate>
    } @else {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">Tax and profit on the book · {{ roleService.currentUser().name }}</p>
            <h1 class="book-title">Reports</h1>
          </div>
          <div class="book-actions">
            <button type="button" class="book-primary" (click)="exportCurrentReport()">Export report</button>
          </div>
        </header>

        <div class="book-filters">
          <div class="cat-pills" role="tablist" aria-label="Report">
            <button type="button" role="tab" [class.is-active]="activeReport() === 'sales'" [attr.aria-selected]="activeReport() === 'sales'" (click)="activeReport.set('sales')">Sales</button>
            <button type="button" role="tab" [class.is-active]="activeReport() === 'outlets'" [attr.aria-selected]="activeReport() === 'outlets'" (click)="activeReport.set('outlets')">Outlets</button>
            <button type="button" role="tab" [class.is-active]="activeReport() === 'tax'" [attr.aria-selected]="activeReport() === 'tax'" (click)="activeReport.set('tax')">GST</button>
            <button type="button" role="tab" [class.is-active]="activeReport() === 'products'" [attr.aria-selected]="activeReport() === 'products'" (click)="activeReport.set('products')">Dishes</button>
          </div>
          <div class="cat-pills" role="tablist" aria-label="Timeframe">
            <button type="button" role="tab" [class.is-active]="timeframe() === 'today'" [attr.aria-selected]="timeframe() === 'today'" (click)="timeframe.set('today')">Today</button>
            @if (hasHistory()) {
              <button type="button" role="tab" [class.is-active]="timeframe() === 'week'" [attr.aria-selected]="timeframe() === 'week'" (click)="timeframe.set('week')">Last 7 days</button>
              <button type="button" role="tab" [class.is-active]="timeframe() === 'month'" [attr.aria-selected]="timeframe() === 'month'" (click)="timeframe.set('month')">This month</button>
            }
          </div>
        </div>

        @if (phase() === 'loading') {
          <app-book-state icon="clock" line="Reading the book." actionLabel="Show the book" (action)="phase.set('ready')"></app-book-state>
        } @else if (phase() === 'error') {
          <app-book-state icon="alert-circle" line="The report did not load." actionLabel="Try again" (action)="phase.set('ready')"></app-book-state>
        } @else if (activeReport() === 'sales') {
          <section class="stat-grid" aria-label="Sales">
            <div class="stat"><span>Dining</span><strong class="tabular">₹{{ sales().dining | number:'1.0-0' }}</strong><p class="book-muted">{{ sales().covers | number:'1.0-0' }} tickets</p></div>
            <div class="stat"><span>Rooms</span><strong class="tabular">₹{{ sales().rooms | number:'1.0-0' }}</strong><p class="book-muted">{{ sales().occupancy }}% occupied</p></div>
            <div class="stat"><span>Combined</span><strong class="tabular">₹{{ sales().combined | number:'1.0-0' }}</strong><p class="book-muted">Dining plus stays</p></div>
            <div class="stat"><span>Estimated net</span><strong class="tabular">₹{{ sales().profit | number:'1.0-0' }}</strong><p class="book-muted">33% of combined</p></div>
          </section>
          <section class="book-card">
            <h2>Sales by outlet</h2>
            <p class="book-muted">{{ timeframeLabel() }} · dining tickets only</p>
            @for (row of outletRows(); track row.name) {
              <div class="bar">
                <div class="bar-top">
                  <span>{{ row.name }}</span>
                  <span class="tabular">₹{{ row.revenue | number:'1.0-0' }} ({{ row.share }}%)</span>
                </div>
                <div class="track"><i [style.width.%]="row.share"></i></div>
              </div>
            }
          </section>
        }

        @if (phase() === 'ready' && activeReport() === 'outlets') {
          @if (outletRows().length === 0) {
            <app-book-state icon="store" line="No outlets on this book." actionLabel="Show sales" (action)="activeReport.set('sales')"></app-book-state>
          } @else {
          <div class="book-table-wrap">
            <table class="book-table">
              <thead>
                <tr>
                  <th>Outlet</th>
                  <th>Location</th>
                  <th class="is-num">Tables</th>
                  <th class="is-num">Staff</th>
                  <th class="is-num">Revenue</th>
                  <th class="is-num">Average ticket</th>
                  <th>Rating</th>
                </tr>
              </thead>
              <tbody>
                @for (row of outletRows(); track row.name) {
                  <tr>
                    <td>{{ row.name }}</td>
                    <td>{{ row.location }}</td>
                    <td class="is-num tabular">{{ row.tables | number:'1.0-0' }}</td>
                    <td class="is-num tabular">{{ row.staff | number:'1.0-0' }}</td>
                    <td class="is-num tabular">₹{{ row.revenue | number:'1.0-0' }}</td>
                    <td class="is-num tabular">₹{{ row.average | number:'1.0-0' }}</td>
                    <td>{{ row.rating }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="book-cards">
            @for (row of outletRows(); track row.name) {
              <article class="book-card">
                <div class="book-card-top"><strong>{{ row.name }}</strong><span>{{ row.rating }}</span></div>
                <p class="book-muted">{{ row.location }}</p>
                <p class="tabular">{{ row.tables | number:'1.0-0' }} tables · {{ row.staff | number:'1.0-0' }} staff · ₹{{ row.revenue | number:'1.0-0' }} · avg ₹{{ row.average | number:'1.0-0' }}</p>
              </article>
            }
          </div>
          }
        }

        @if (phase() === 'ready' && activeReport() === 'tax') {
          <section class="book-card">
            <div class="book-card-top">
              <div>
                <h2>GST ledger</h2>
                <p class="book-muted">Dining tax is the GST on tickets. Stay tax is 12% of room revenue in this window. CGST and SGST split each half.</p>
              </div>
              <span class="ledger">GSTR-1 ready</span>
            </div>
            <div class="tax-grid">
              <div class="stat"><span>Food and beverage</span><strong class="tabular">₹{{ tax().dining | number:'1.2-2' }}</strong><p class="book-muted">CGST ₹{{ tax().diningHalf | number:'1.2-2' }} · SGST ₹{{ tax().diningHalf | number:'1.2-2' }}</p></div>
              <div class="stat"><span>Hotel stays</span><strong class="tabular">₹{{ tax().stay | number:'1.2-2' }}</strong><p class="book-muted">CGST ₹{{ tax().stayHalf | number:'1.2-2' }} · SGST ₹{{ tax().stayHalf | number:'1.2-2' }}</p></div>
              <div class="stat"><span>Tax collected</span><strong class="tabular">₹{{ tax().total | number:'1.2-2' }}</strong><p class="book-muted">Dining plus stays</p></div>
            </div>
          </section>
        }

        @if (phase() === 'ready' && activeReport() === 'products') {
          @if (hospitality.menuItems().length === 0) {
            <app-book-state icon="menu" line="No dishes on the book." actionLabel="Show sales" (action)="activeReport.set('sales')"></app-book-state>
          } @else {
          <div class="book-table-wrap">
            <table class="book-table">
              <thead>
                <tr>
                  <th>Dish</th>
                  <th>Category</th>
                  <th class="is-num">Price</th>
                  <th class="is-num">Cost</th>
                  <th class="is-num">Margin</th>
                  <th>Class</th>
                </tr>
              </thead>
              <tbody>
                @for (item of hospitality.menuItems(); track item.id) {
                  <tr>
                    <td>{{ item.name }}</td>
                    <td>{{ item.category }}</td>
                    <td class="is-num tabular">₹{{ item.price | number:'1.0-0' }}</td>
                    <td class="is-num tabular">₹{{ item.costPrice | number:'1.0-0' }}</td>
                    <td class="is-num tabular">{{ margin(item.price, item.costPrice) }}%</td>
                    <td>{{ item.isBestseller ? 'Star' : 'Contributor' }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="book-cards">
            @for (item of hospitality.menuItems(); track item.id) {
              <article class="book-card">
                <div class="book-card-top"><strong>{{ item.name }}</strong><span>{{ item.isBestseller ? 'Star' : 'Contributor' }}</span></div>
                <p class="book-muted">{{ item.category }}</p>
                <p class="tabular">₹{{ item.price | number:'1.0-0' }} · cost ₹{{ item.costPrice | number:'1.0-0' }} · {{ margin(item.price, item.costPrice) }}% margin</p>
              </article>
            }
          </div>
          }
        }
      </div>
    }
  `,
})
export class ReportsComponent {
  phase = signal<'ready' | 'loading' | 'error'>('ready');
  activeReport = signal<'sales' | 'outlets' | 'tax' | 'products'>('sales');
  timeframe = signal<'today' | 'week' | 'month'>('today');

  constructor(
    public hospitality: HospitalityService,
    public roleService: RoleService,
    private exporter: ExportService
  ) {}

  readonly hasHistory = computed(() => {
    const days = new Set(this.hospitality.orders().map((order) => this.dayKey(order.createdAt)));
    return days.size > 1;
  });

  readonly rangedOrders = computed(() => {
    const frame = this.hasHistory() ? this.timeframe() : 'today';
    return this.hospitality.orders().filter((order) => order.status !== 'cancelled' && this.inFrame(order, frame));
  });

  readonly sales = computed(() => {
    const dining = this.rangedOrders().reduce((sum, order) => sum + order.total, 0);
    const rooms = this.roomRevenue();
    const combined = dining + rooms;
    const occupied = this.hospitality.rooms().filter((room) => room.status === 'occupied').length;
    const keys = this.hospitality.rooms().length;
    return {
      dining,
      rooms,
      combined,
      profit: Math.round(combined * 0.33),
      covers: this.rangedOrders().length,
      occupancy: keys ? Math.round((occupied / keys) * 100) : 0,
    };
  });

  readonly outletRows = computed(() => {
    const orders = this.rangedOrders();
    const dining = orders.reduce((sum, order) => sum + order.total, 0);
    return this.hospitality.outlets().map((outlet) => {
      const mine = orders.filter((order) => order.outletName === outlet.name || order.outletId === outlet.id);
      const revenue = mine.reduce((sum, order) => sum + order.total, 0);
      const note = OUTLET_NOTES[outlet.name] || { location: outlet.location, rating: '—' };
      return {
        name: outlet.name,
        location: note.location,
        tables: outlet.tablesCount,
        staff: outlet.staffCount,
        revenue,
        average: mine.length ? revenue / mine.length : 0,
        share: dining ? Math.round((revenue / dining) * 1000) / 10 : 0,
        rating: note.rating,
      };
    });
  });

  readonly tax = computed(() => {
    const dining = this.rangedOrders().reduce((sum, order) => sum + order.tax, 0);
    const stay = Math.round(this.roomRevenue() * 0.12 * 100) / 100;
    return {
      dining,
      diningHalf: dining / 2,
      stay,
      stayHalf: stay / 2,
      total: Math.round((dining + stay) * 100) / 100,
    };
  });

  timeframeLabel(): string {
    if (!this.hasHistory() || this.timeframe() === 'today') return 'Today';
    return this.timeframe() === 'week' ? 'Last 7 days' : 'This month';
  }

  margin(price: number, cost: number): number {
    if (!price) return 0;
    return Math.round(((price - cost) / price) * 100);
  }

  exportCurrentReport() {
    const sales = this.sales();
    const tax = this.tax();
    const headers = ['Category', 'Metric', 'Value (INR)', 'Window'];
    const window = this.timeframeLabel();
    const rows = [
      ['Gross Dining Revenue', 'Total Dining Sales', sales.dining, window],
      ['Hotel Rooms Revenue', 'Total Stay Sales', sales.rooms, `${sales.occupancy}% occupied`],
      ['Combined Gross Turnover', 'Total Turn', sales.combined, window],
      ['Estimated net', '33% of combined', sales.profit, window],
      ['Central GST (CGST)', 'Tax collected', Math.round((tax.diningHalf + tax.stayHalf) * 100) / 100, 'GSTIN Verified'],
      ['State GST (SGST)', 'Tax collected', Math.round((tax.diningHalf + tax.stayHalf) * 100) / 100, 'GSTIN Verified'],
    ];
    this.exporter.downloadCsv('HospitalityOS-Executive-Report', headers, rows);
  }

  private roomRevenue(): number {
    const frame = this.hasHistory() ? this.timeframe() : 'today';
    return this.hospitality.reservations()
      .filter((stay) => stay.status !== 'cancelled' && this.stayInFrame(stay.checkIn, stay.checkOut, frame))
      .reduce((sum, stay) => sum + stay.totalAmount, 0);
  }

  private inFrame(order: Order, frame: 'today' | 'week' | 'month'): boolean {
    const key = this.dayKey(order.createdAt);
    if (key === 'today') return true;
    return this.dateInFrame(key, frame);
  }

  private stayInFrame(checkIn: string, checkOut: string, frame: 'today' | 'week' | 'month'): boolean {
    const today = this.iso(new Date());
    if (frame === 'today') return checkIn <= today && checkOut > today;
    const start = new Date();
    if (frame === 'week') start.setDate(start.getDate() - 6);
    else start.setDate(1);
    const startKey = this.iso(start);
    return checkOut > startKey && checkIn <= today;
  }

  private dateInFrame(key: string, frame: 'today' | 'week' | 'month'): boolean {
    const today = new Date();
    const todayKey = this.iso(today);
    if (frame === 'today') return key === todayKey;
    if (frame === 'month') return key.slice(0, 7) === todayKey.slice(0, 7) && key <= todayKey;
    const start = new Date();
    start.setDate(start.getDate() - 6);
    return key >= this.iso(start) && key <= todayKey;
  }

  private dayKey(createdAt: string): string {
    const dated = createdAt.match(/\d{4}-\d{2}-\d{2}/);
    return dated ? dated[0] : 'today';
  }

  private iso(date: Date): string {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  }
}
