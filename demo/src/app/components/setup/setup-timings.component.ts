import { Component, effect, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ChannelTimingRule, DayHours, HappyHourRule, MenuDaypartSlot, ScheduleOverride } from '../../models/setup-config.model';
import { SetupConfigService } from '../../services/setup-config.service';

@Component({
  selector: 'app-setup-timings',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="setup-main">
      <!-- Temporary Closure / Emergency Pause -->
      <div class="setup-banner-pause" [style.background]="pauseActive ? 'var(--status-danger-bg)' : 'var(--bg-surface)'" [style.border-color]="pauseActive ? 'var(--status-danger-border)' : 'var(--border-hairline)'" [style.color]="pauseActive ? 'var(--status-danger-ink)' : 'var(--ink-primary)'">
        <div style="flex: 1 1 240px;">
          <strong>{{ pauseActive ? 'TEMPORARY ORDER PAUSE ACTIVE' : 'Emergency & Temporary Closure Kill-Switch' }}</strong>
          <p class="book-muted" style="margin: 3px 0 0; color: inherit; opacity: 0.85;">
            Immediately freeze online delivery/POS intake during power outage, kitchen overload, or unexpected shutdowns.
          </p>
        </div>
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <input class="setup-input" [(ngModel)]="pauseReason" placeholder="Reason (e.g. Heavy rain / Kitchen surge)" style="min-width: 210px;" />
          <button type="button" class="setup-btn" [class.setup-btn-danger]="!pauseActive" [class.setup-btn-primary]="pauseActive" (click)="togglePause()">
            {{ pauseActive ? 'Resume Orders Now' : 'Pause Outlet Intake' }}
          </button>
        </div>
      </div>

      <!-- Weekly Operating Hours + Kitchen Cutoffs -->
      <section class="setup-card" aria-labelledby="setup-hours-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-hours-title">Operating Hours, Peak Windows & Kitchen Cutoff</h2>
            <p>Differentiate weekday vs weekend hours, peak rush windows, and last-order kitchen cutoff times.</p>
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button type="button" class="setup-btn" (click)="copyMondayToWeekdays()">Copy Mon → Tue–Thu</button>
            <button type="button" class="setup-btn setup-btn-primary" (click)="setup.saveWeeklyHours(weeklyHours, channels)">Save Timings</button>
          </div>
        </div>

        <div style="display: flex; flex-direction: column; gap: 8px;">
          @for (row of weeklyHours; track row.day) {
            <div class="setup-row">
              <div style="display: flex; align-items: center; gap: 10px; min-width: 110px;">
                <label class="setup-toggle" style="min-height: 32px;">
                  <input type="checkbox" [(ngModel)]="row.isOpen" />
                  <strong class="tabular">{{ row.day }}</strong>
                </label>
                @if (row.day === 'Sat' || row.day === 'Sun') {
                  <span class="setup-pill is-accent">Weekend</span>
                }
              </div>

              @if (row.isOpen) {
                <div class="setup-grid-3" style="flex: 1 1 420px;">
                  <label class="setup-field">Open / Close
                    <div style="display: flex; gap: 6px;">
                      <input type="time" class="setup-input tabular" [(ngModel)]="row.openTime" style="flex: 1;" />
                      <input type="time" class="setup-input tabular" [(ngModel)]="row.closeTime" style="flex: 1;" />
                    </div>
                  </label>
                  <label class="setup-field">Kitchen Last Order
                    <input type="time" class="setup-input tabular" [(ngModel)]="row.kitchenCutoffTime" />
                  </label>
                  <label class="setup-field">Peak Rush Window
                    <div style="display: flex; gap: 6px;">
                      <input type="time" class="setup-input tabular" [(ngModel)]="row.peakStart" style="flex: 1;" />
                      <input type="time" class="setup-input tabular" [(ngModel)]="row.peakEnd" style="flex: 1;" />
                    </div>
                  </label>
                </div>
              } @else {
                <span class="setup-pill is-danger">Closed all day</span>
              }
            </div>
          }
        </div>
      </section>

      <!-- Channel-Specific Timings -->
      <section class="setup-card" aria-labelledby="setup-channels-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-channels-title">Channel-Specific Service Windows</h2>
            <p>Run late-night delivery or early morning takeaway independently from dine-in floor hours.</p>
          </div>
          <button type="button" class="setup-btn setup-btn-primary" (click)="setup.saveWeeklyHours(weeklyHours, channels)">Save Channels</button>
        </div>

        <div class="setup-grid-2">
          @for (ch of channels; track ch.channel) {
            <div class="setup-row" style="flex-direction: column; align-items: stretch;">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                <label class="setup-toggle" style="min-height: 28px;">
                  <input type="checkbox" [(ngModel)]="ch.enabled" />
                  <strong>{{ ch.label }}</strong>
                </label>
                <span class="setup-pill tabular">Buffer: {{ ch.prepBufferMinutes }}m</span>
              </div>
              <div class="setup-grid-3">
                <label class="setup-field">Start<input type="time" class="setup-input tabular" [(ngModel)]="ch.startTime" /></label>
                <label class="setup-field">End<input type="time" class="setup-input tabular" [(ngModel)]="ch.endTime" /></label>
                <label class="setup-field">Prep Buffer (m)<input type="number" class="setup-input tabular" [(ngModel)]="ch.prepBufferMinutes" /></label>
              </div>
            </div>
          }
        </div>
      </section>

      <!-- Menu Dayparts & Happy Hours -->
      <section class="setup-card" aria-labelledby="setup-dayparts-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-dayparts-title">Menu Daypart Slots & Happy Hour Rules</h2>
            <p>Control when Breakfast, Lunch, High-Tea, Dinner, and Happy Hour discounts activate automatically.</p>
          </div>
          <button type="button" class="setup-btn setup-btn-primary" (click)="setup.saveDaypartsAndHappyHours(dayparts, happyHours)">Save Dayparts & Happy Hours</button>
        </div>

        <div class="setup-grid-2">
          <div style="display: flex; flex-direction: column; gap: 10px;">
            <strong style="font-size: 13px;">Menu Availability Slots</strong>
            @for (dp of dayparts; track dp.id) {
              <div class="setup-row" style="flex-direction: column; align-items: stretch;">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <label class="setup-toggle" style="min-height: 28px;"><input type="checkbox" [(ngModel)]="dp.enabled" /><strong>{{ dp.name }}</strong></label>
                  <span class="setup-pill tabular">{{ dp.activeCategories.length }} categories</span>
                </div>
                <div class="setup-grid-2">
                  <label class="setup-field">Starts<input type="time" class="setup-input tabular" [(ngModel)]="dp.startTime" /></label>
                  <label class="setup-field">Ends<input type="time" class="setup-input tabular" [(ngModel)]="dp.endTime" /></label>
                </div>
              </div>
            }
          </div>

          <div style="display: flex; flex-direction: column; gap: 10px;">
            <strong style="font-size: 13px;">Happy Hour Windows</strong>
            @for (hh of happyHours; track hh.id) {
              <div class="setup-row" style="flex-direction: column; align-items: stretch;">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                  <label class="setup-toggle" style="min-height: 28px;"><input type="checkbox" [(ngModel)]="hh.enabled" /><strong>{{ hh.name }}</strong></label>
                  <span class="setup-pill is-ok tabular">{{ hh.discountPercent }}% OFF</span>
                </div>
                <p class="book-muted" style="margin: 0;">{{ hh.appliesTo }} · {{ hh.days.join(', ') }}</p>
                <div class="setup-grid-3">
                  <label class="setup-field">From<input type="time" class="setup-input tabular" [(ngModel)]="hh.startTime" /></label>
                  <label class="setup-field">To<input type="time" class="setup-input tabular" [(ngModel)]="hh.endTime" /></label>
                  <label class="setup-field">Discount %<input type="number" min="1" max="80" class="setup-input tabular" [(ngModel)]="hh.discountPercent" /></label>
                </div>
              </div>
            }
          </div>
        </div>
      </section>

      <!-- Public Holidays & Schedule Overrides -->
      <section class="setup-card" aria-labelledby="setup-overrides-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-overrides-title">Public Holidays & Date Overrides</h2>
            <p>Pre-schedule festivals, private buyouts, or extended weekend events without altering weekly defaults.</p>
          </div>
        </div>

        <div class="setup-grid-2">
          <div style="display: flex; flex-direction: column; gap: 8px;">
            @for (ov of setup.currentBundle().overrides; track ov.id) {
              <div class="setup-row">
                <div>
                  <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    <strong>{{ ov.title }}</strong>
                    <span class="setup-pill tabular">{{ ov.date }}</span>
                    <span class="setup-pill" [class.is-danger]="ov.mode === 'closed'" [class.is-warn]="ov.mode !== 'closed'">{{ ov.mode }}</span>
                  </div>
                  <p class="book-muted" style="margin: 4px 0 0;">
                    {{ ov.reason }}
                    @if (ov.mode === 'modified-hours') {
                      · {{ ov.openTime }}–{{ ov.closeTime }}
                    }
                  </p>
                </div>
                <button type="button" class="setup-btn setup-btn-danger" (click)="setup.removeScheduleOverride(ov.id)">Remove</button>
              </div>
            }
          </div>

          <div class="setup-card" style="background: var(--bg-canvas);">
            <strong style="font-size: 13px;">Add Holiday / Event Override</strong>
            <div class="setup-grid-2">
              <label class="setup-field">Event / Holiday<input class="setup-input" [(ngModel)]="ovTitle" placeholder="e.g. New Year Eve" /></label>
              <label class="setup-field">Date<input type="date" class="setup-input tabular" [(ngModel)]="ovDate" /></label>
              <label class="setup-field">Override Mode
                <select class="setup-select" [(ngModel)]="ovMode">
                  <option value="modified-hours">Modified Hours</option>
                  <option value="closed">Full Closure</option>
                  <option value="pause-delivery">Pause Delivery Only</option>
                </select>
              </label>
              <label class="setup-field">Reason<input class="setup-input" [(ngModel)]="ovReason" placeholder="Staffing / Event note" /></label>
            </div>
            @if (ovMode === 'modified-hours') {
              <div class="setup-grid-2">
                <label class="setup-field">Open<input type="time" class="setup-input tabular" [(ngModel)]="ovOpen" /></label>
                <label class="setup-field">Close<input type="time" class="setup-input tabular" [(ngModel)]="ovClose" /></label>
              </div>
            }
            <div style="display: flex; justify-content: flex-end;">
              <button type="button" class="setup-btn setup-btn-primary" (click)="addOverride()">+ Add Override</button>
            </div>
          </div>
        </div>
      </section>
    </div>
  `,
})
export class SetupTimingsComponent {
  readonly setup = inject(SetupConfigService);

  weeklyHours: DayHours[] = [];
  channels: ChannelTimingRule[] = [];
  dayparts: MenuDaypartSlot[] = [];
  happyHours: HappyHourRule[] = [];
  pauseActive = false;
  pauseReason = '';

  ovTitle = '';
  ovDate = '2026-12-31';
  ovMode: ScheduleOverride['mode'] = 'modified-hours';
  ovOpen = '11:00';
  ovClose = '01:30';
  ovReason = 'New Year celebration extended service';

  constructor() {
    effect(() => {
      const b = this.setup.currentBundle();
      this.weeklyHours = b.weeklyHours.map((h) => ({ ...h }));
      this.channels = b.channelTimings.map((c) => ({ ...c }));
      this.dayparts = b.dayparts.map((d) => ({ ...d, days: [...d.days], activeCategories: [...d.activeCategories] }));
      this.happyHours = b.happyHours.map((h) => ({ ...h, days: [...h.days] }));
      this.pauseActive = b.temporaryPauseOrders;
      this.pauseReason = b.pauseReason;
    });
  }

  copyMondayToWeekdays() {
    const mon = this.weeklyHours[0];
    if (!mon) return;
    this.weeklyHours = this.weeklyHours.map((d) =>
      d.day === 'Tue' || d.day === 'Wed' || d.day === 'Thu'
        ? { ...d, isOpen: mon.isOpen, openTime: mon.openTime, closeTime: mon.closeTime, kitchenCutoffTime: mon.kitchenCutoffTime, peakStart: mon.peakStart, peakEnd: mon.peakEnd }
        : d
    );
  }

  togglePause() {
    this.setup.toggleTemporaryPause(!this.pauseActive, this.pauseReason || 'Operational hold');
  }

  addOverride() {
    if (!this.ovTitle.trim()) return;
    this.setup.addScheduleOverride({
      title: this.ovTitle.trim(),
      date: this.ovDate,
      mode: this.ovMode,
      openTime: this.ovMode === 'modified-hours' ? this.ovOpen : undefined,
      closeTime: this.ovMode === 'modified-hours' ? this.ovClose : undefined,
      reason: this.ovReason.trim() || 'Manual override',
      active: true,
    });
    this.ovTitle = '';
  }
}
