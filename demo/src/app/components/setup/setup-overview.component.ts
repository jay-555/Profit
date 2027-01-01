import { Component, EventEmitter, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SetupSectionId } from '../../models/setup-config.model';
import { SetupStepId } from '../../models/hospitality.model';
import { HospitalityService } from '../../services/hospitality.service';
import { FORMAT_PRESETS, SetupConfigService } from '../../services/setup-config.service';

interface ChecklistMeta {
  step: SetupStepId;
  title: string;
  detail: string;
  target: SetupSectionId;
}

const CHECKLIST_ITEMS: ChecklistMeta[] = [
  { step: 'business', title: 'Business Concept & Legal Profile', detail: 'Select format preset, trading name & FSSAI status', target: 'outlets' },
  { step: 'outlet', title: 'Outlets & Operating Timings', detail: 'Weekday/weekend hours, channel windows & cutoffs', target: 'timings' },
  { step: 'floor', title: 'Floors, Table Types & Merge Rules', detail: 'Zones, covers, VIP/Bar/Outdoor & merge groups', target: 'tables' },
  { step: 'tax', title: 'Tax / GST, Tokens & Tenders', detail: 'CGST/SGST slabs, service charge, rounding & tokens', target: 'tax-billing' },
  { step: 'menu', title: 'Menu Dayparts & Happy Hours', detail: 'Breakfast/Lunch/Dinner slots & happy hour rules', target: 'timings' },
  { step: 'printers', title: 'Printers & KOT Station Routing', detail: 'Tandoor, Wok, Curry, Cold, Bar & backup printers', target: 'printers-roles' },
  { step: 'staff', title: 'Staff PINs & Role Permissions', detail: 'Waiter, Chef, Cashier PINs & access matrix', target: 'printers-roles' },
  { step: 'review', title: 'Go-Live Readiness & Emergency Controls', detail: 'Verify shift cash floats & temporary pause toggles', target: 'shifts' },
];

const COMPETITOR_BENCHMARKS = [
  { name: 'Menu Daypart & Happy Hour Engine', source: 'PetPooja / Toast', desc: 'Auto-switch Breakfast, Lunch & Happy Hour pricing without manual 86ing.' },
  { name: 'Table Merge / Split & Turn Timers', source: 'Square / Posist', desc: 'Group adjacent tables for banquets and enforce grace-period no-show releases.' },
  { name: 'Blind Cash Close & Variance Guard', source: 'Restaurant365 / Toast', desc: 'Shift cashiers count drawer before seeing expected cash to prevent shrinkage.' },
  { name: 'KOT Failover Printer Routing', source: 'PetPooja / Posist', desc: 'Automatically reroutes kitchen tickets to backup front desk printer if a thermal printer drops.' },
];

@Component({
  selector: 'app-setup-overview',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="setup-main">
      <!-- Setup Progress Card -->
      <section class="setup-card" aria-labelledby="setup-readiness-heading">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-readiness-heading">Onboarding & Go-Live Readiness</h2>
            <p>Complete each operational block once at brand level, then override per outlet where needed.</p>
          </div>
          <span class="setup-pill" [class.is-ok]="setup.setupCompletion().percent === 100" [class.is-accent]="setup.setupCompletion().percent < 100">
            {{ setup.setupCompletion().done }} of {{ setup.setupCompletion().total }} ready ({{ setup.setupCompletion().percent }}%)
          </span>
        </div>

        <div class="setup-progress-track" role="progressbar" [attr.aria-valuenow]="setup.setupCompletion().percent" aria-valuemin="0" aria-valuemax="100">
          <div class="setup-progress-fill" [style.width.%]="setup.setupCompletion().percent"></div>
        </div>

        <div class="setup-grid-2">
          @for (item of checklist; track item.step) {
            @let isDone = hospitality.houseProfile().setupProgress[item.step] === 'done';
            <div class="setup-row">
              <div style="min-width: 0; flex: 1 1 200px;">
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <strong>{{ item.title }}</strong>
                  <span class="setup-pill" [class.is-ok]="isDone">{{ isDone ? 'Ready' : 'Pending' }}</span>
                </div>
                <p class="book-muted" style="margin: 4px 0 0;">{{ item.detail }}</p>
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                <button type="button" class="setup-btn" (click)="setup.toggleSetupStep(item.step)">
                  {{ isDone ? 'Reopen' : 'Mark Done' }}
                </button>
                <button type="button" class="setup-btn setup-btn-primary" (click)="navigate.emit(item.target)">
                  Configure →
                </button>
              </div>
            </div>
          }
        </div>
      </section>

      <!-- 1-Click Restaurant Format Presets -->
      <section class="setup-card" aria-labelledby="setup-presets-heading">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-presets-heading">1-Click Restaurant Format Presets</h2>
            <p>Pick the operating model that matches this property—capabilities, tokens, and service charge adjust automatically.</p>
          </div>
          <span class="setup-pill is-accent">Active: {{ activeFormatLabel() }}</span>
        </div>

        <div class="setup-grid-3">
          @for (preset of presets; track preset.id) {
            @let selected = setup.currentBundle().format === preset.id;
            <div class="setup-row" style="flex-direction: column; align-items: stretch; justify-content: space-between;" [style.border-color]="selected ? 'var(--accent-primary)' : ''">
              <div>
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                  <strong>{{ preset.label }}</strong>
                  @if (selected) {
                    <span class="setup-pill is-ok">Active</span>
                  }
                </div>
                <p class="book-muted" style="margin: 6px 0 10px;">{{ preset.tagline }}</p>
              </div>
              <button
                type="button"
                class="setup-btn"
                [class.setup-btn-primary]="selected"
                (click)="setup.applyFormatPreset(preset)"
              >
                {{ selected ? 'Reapply Preset' : 'Apply Preset' }}
              </button>
            </div>
          }
        </div>
      </section>

      <!-- Competitor-Grade Capabilities Included -->
      <section class="setup-card" aria-labelledby="setup-bench-heading">
        <div class="setup-card-head">
          <div>
            <h2 id="setup-bench-heading">Enterprise POS & Chain Safeguards</h2>
            <p>Operational controls modeled after PetPooja, Posist, Toast POS, Square for Restaurants, and Restaurant365.</p>
          </div>
        </div>
        <div class="setup-grid-2">
          @for (bench of benchmarks; track bench.name) {
            <div class="setup-row" style="align-items: flex-start;">
              <div>
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <strong>{{ bench.name }}</strong>
                  <span class="setup-pill">{{ bench.source }}</span>
                </div>
                <p class="book-muted" style="margin: 4px 0 0;">{{ bench.desc }}</p>
              </div>
            </div>
          }
        </div>
      </section>
    </div>
  `,
})
export class SetupOverviewComponent {
  @Output() navigate = new EventEmitter<SetupSectionId>();

  readonly hospitality = inject(HospitalityService);
  readonly setup = inject(SetupConfigService);
  readonly checklist = CHECKLIST_ITEMS;
  readonly presets = FORMAT_PRESETS;
  readonly benchmarks = COMPETITOR_BENCHMARKS;

  activeFormatLabel(): string {
    const id = this.setup.currentBundle().format;
    return this.presets.find((p) => p.id === id)?.label || id;
  }
}
