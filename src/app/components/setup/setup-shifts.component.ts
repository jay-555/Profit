import { Component, effect, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ShiftDefinition } from '../../models/setup-config.model';
import { SetupConfigService } from '../../services/setup-config.service';

@Component({
  selector: 'app-setup-shifts',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="setup-main">
      <section class="setup-card" aria-labelledby="setup-shifts-title">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-shifts-title">Shift Configuration & Cash Register Controls</h2>
            <p>Structure Morning, Lunch, Evening, and Night shifts with opening floats, handover buffers, and blind cash close.</p>
          </div>
          <button type="button" class="setup-btn setup-btn-primary" (click)="setup.saveShifts(shifts)">Save Shift Rules</button>
        </div>

        <div class="setup-grid-2">
          @for (sh of shifts; track sh.id) {
            <div class="setup-row" style="flex-direction: column; align-items: stretch;" [style.opacity]="sh.enabled ? '1' : '0.6'">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                <label class="setup-toggle" style="min-height: 28px;">
                  <input type="checkbox" [(ngModel)]="sh.enabled" />
                  <strong>{{ sh.name }} Shift</strong>
                </label>
                <span class="setup-pill" [class.is-ok]="sh.blindCashClose" [class.is-warn]="!sh.blindCashClose">
                  {{ sh.blindCashClose ? 'Blind Cash Close' : 'Open Drawer View' }}
                </span>
              </div>

              <div class="setup-grid-3">
                <label class="setup-field">Start<input type="time" class="setup-input tabular" [(ngModel)]="sh.startTime" /></label>
                <label class="setup-field">End<input type="time" class="setup-input tabular" [(ngModel)]="sh.endTime" /></label>
                <label class="setup-field">Grace (mins)<input type="number" min="0" max="60" class="setup-input tabular" [(ngModel)]="sh.handoverGraceMinutes" /></label>
              </div>

              <div class="setup-grid-2">
                <label class="setup-field">Opening Petty Float (₹)<input type="number" min="0" step="500" class="setup-input tabular" [(ngModel)]="sh.openingFloat" /></label>
                <label class="setup-field">Variance Alert Threshold (₹)<input type="number" min="0" step="50" class="setup-input tabular" [(ngModel)]="sh.varianceAlertLimit" /></label>
              </div>

              <div>
                <span class="book-muted" style="display: block; margin-bottom: 6px;">Roles Scheduled</span>
                <div class="setup-chips">
                  @for (role of allRoles; track role) {
                    <button
                      type="button"
                      class="setup-chip-btn"
                      [class.is-active]="sh.assignedRoles.includes(role)"
                      (click)="toggleShiftRole(sh, role)"
                    >
                      {{ role | titlecase }}
                    </button>
                  }
                </div>
              </div>

              <label class="setup-toggle">
                <input type="checkbox" [(ngModel)]="sh.blindCashClose" />
                Require blind cash count before revealing expected POS register total
              </label>
            </div>
          }
        </div>
      </section>
    </div>
  `,
})
export class SetupShiftsComponent {
  readonly setup = inject(SetupConfigService);
  readonly allRoles = ['manager', 'cashier', 'chef', 'waiter'];
  shifts: ShiftDefinition[] = [];

  constructor() {
    effect(() => {
      this.shifts = this.setup.currentBundle().shifts.map((s) => ({ ...s, assignedRoles: [...s.assignedRoles] }));
    });
  }

  toggleShiftRole(shift: ShiftDefinition, role: string) {
    if (shift.assignedRoles.includes(role)) {
      shift.assignedRoles = shift.assignedRoles.filter((r) => r !== role);
    } else {
      shift.assignedRoles = [...shift.assignedRoles, role];
    }
  }
}
