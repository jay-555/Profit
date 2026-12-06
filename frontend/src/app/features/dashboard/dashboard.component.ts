import { ReadinessSummaryComponent } from '../setup/readiness-summary.component';
import { TenantService } from '../../core/tenant/tenant.service';
import { Component, OnInit, inject, signal } from '@angular/core';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [ReadinessSummaryComponent],
  template: `
    <div class="ops-page">
      <header class="ops-header">
        <div>
          <p class="ops-kicker">
            <span class="ops-live" aria-hidden="true"></span>
            Live operations · {{ outletName() || 'This restaurant' }}
          </p>
          <h1 class="ops-title">Operations Overview</h1>
          <p class="ops-sub">Live dining pace, kitchen pass, and what the counter has settled this shift.</p>
        </div>
      </header>

      @if (errorMessage()) {
        <div class="desk-alert auth-alert is-error" role="alert">{{ errorMessage() }}</div>
      }

      @if (tenant.activeTenant()?.role === 'owner') { <app-readiness-summary /> }
      <section class="ops-kpis" aria-label="Key performance">
        <div class="ops-kpi">
          <div class="ops-kpi-label"><span>Gross revenue</span><span class="ops-tag">Today</span></div>
          <div class="ops-kpi-value">—</div>
          <p class="ops-kpi-meta">No settled tickets yet</p>
        </div>
        <div class="ops-kpi">
          <div class="ops-kpi-label"><span>Tickets</span></div>
          <div class="ops-kpi-value">—</div>
          <p class="ops-kpi-meta">No tickets on the book</p>
        </div>
        <div class="ops-kpi">
          <div class="ops-kpi-label"><span>Avg ticket</span></div>
          <div class="ops-kpi-value">—</div>
          <p class="ops-kpi-meta">Waiting for the first ticket</p>
        </div>
        <div class="ops-kpi">
          <div class="ops-kpi-label"><span>Floor occupancy</span></div>
          <div class="ops-kpi-value">—</div>
          <p class="ops-kpi-meta">No tables on the floor yet</p>
        </div>
        <div class="ops-kpi">
          <div class="ops-kpi-label"><span>Repeat guests</span></div>
          <div class="ops-kpi-value">—</div>
          <p class="ops-kpi-meta">No guests on file</p>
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
              <button type="button" class="ops-segment is-active" role="tab" aria-selected="true">Today</button>
            </div>
          </div>
          <p class="ops-empty">No timed tickets yet. A new order stamps the hour it is sent.</p>
        </section>

        <section class="ops-panel" aria-labelledby="tender-title">
          <div class="ops-panel-head">
            <div>
              <h2 id="tender-title" class="ops-panel-title">Channels and tenders</h2>
              <p class="ops-panel-sub">Order mix and what the drawer has taken</p>
            </div>
          </div>
          <p class="ops-empty">No open tickets for this outlet.</p>
        </section>
      </div>

      <section class="ops-panel" aria-labelledby="tickets-title">
        <div class="ops-panel-head">
          <div>
            <h2 id="tickets-title" class="ops-panel-title">Live tickets</h2>
            <p class="ops-panel-sub">Advance moves a ticket along the pass</p>
          </div>
        </div>
        <p class="ops-empty">No open tickets.</p>
      </section>
    </div>
  `
})
export class DashboardComponent implements OnInit {
  readonly tenant = inject(TenantService);
  private readonly setupService = inject(RestaurantSetupService);

  readonly outletName = signal('');
  readonly errorMessage = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    try {
      const setup = await this.setupService.get();
      this.outletName.set(setup.outletName);
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    }
  }
}
