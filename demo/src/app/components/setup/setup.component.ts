import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { SetupSectionId } from '../../models/setup-config.model';
import { HospitalityService } from '../../services/hospitality.service';
import { RoleService } from '../../services/role.service';
import { SetupConfigService } from '../../services/setup-config.service';
import { IconComponent } from '../shared/icon.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';
import { SetupOverviewComponent } from './setup-overview.component';
import { SetupOutletsComponent } from './setup-outlets.component';
import { SetupTablesComponent } from './setup-tables.component';
import { SetupTimingsComponent } from './setup-timings.component';
import { SetupShiftsComponent } from './setup-shifts.component';
import { SetupTaxBillingComponent } from './setup-tax-billing.component';
import { SetupPrintersRolesComponent } from './setup-printers-roles.component';

interface SetupNavItem {
  id: SetupSectionId;
  label: string;
  icon: string;
  badge?: string;
}

const SETUP_SECTIONS: SetupNavItem[] = [
  { id: 'overview', label: 'Setup Wizard & Presets', icon: 'sparkles' },
  { id: 'outlets', label: 'Brand & Multi-Outlet', icon: 'store' },
  { id: 'tables', label: 'Tables, Floors & Merge', icon: 'tables' },
  { id: 'timings', label: 'Timings, Slots & Holidays', icon: 'clock' },
  { id: 'shifts', label: 'Shifts & Cash Float', icon: 'calendar' },
  { id: 'tax-billing', label: 'GST, Tokens & Billing', icon: 'billing' },
  { id: 'printers-roles', label: 'Printers, KOT & Roles', icon: 'printer' },
];

@Component({
  selector: 'app-setup',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    IconComponent,
    RoleGuardGateComponent,
    SetupOverviewComponent,
    SetupOutletsComponent,
    SetupTablesComponent,
    SetupTimingsComponent,
    SetupShiftsComponent,
    SetupTaxBillingComponent,
    SetupPrintersRolesComponent,
  ],
  template: `
    @if (!roleService.isManager()) {
      <app-role-guard-gate requiredRole="General Manager"></app-role-guard-gate>
    } @else {
      <div class="setup-page">
        <!-- Header -->
        <header class="setup-header">
          <div>
            <p class="book-kicker">Configuration & Onboarding Center · PetPooja / POS Architecture</p>
            <h1 class="book-title">Restaurant Setup & Configuration</h1>
          </div>

          <div class="book-row-actions">
            <a routerLink="/tables" class="setup-btn" style="text-decoration: none;">Preview Floor →</a>
            <a routerLink="/pos" class="setup-btn setup-btn-primary" style="text-decoration: none;">Open POS Register →</a>
          </div>
        </header>

        <!-- Multi-Outlet Scope Selector -->
        <div class="setup-scope-bar">
          <div style="display: flex; align-items: center; gap: 8px; flex: 1 1 260px;">
            <app-icon name="map-pin" [size]="16"></app-icon>
            <strong style="font-size: 13px;">Configuring Scope:</strong>
            <select
              [ngModel]="setup.activeOutletScope()"
              (ngModelChange)="setup.setOutletScope($event)"
              aria-label="Outlet configuration scope"
            >
              <option value="all">Brand Default Template (All Outlets)</option>
              @for (outlet of hospitality.outlets(); track outlet.id) {
                <option [value]="outlet.id">{{ outlet.name }}</option>
              }
            </select>
          </div>

          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            @if (setup.activeOutletScope() !== 'all') {
              <span class="setup-pill" [class.is-ok]="setup.currentBundle().inheritsBrandDefaults" [class.is-accent]="!setup.currentBundle().inheritsBrandDefaults">
                {{ setup.currentBundle().inheritsBrandDefaults ? 'Inherits Brand Defaults' : 'Outlet Override Active' }}
              </span>
              @if (!setup.currentBundle().inheritsBrandDefaults) {
                <button type="button" class="setup-btn" (click)="setup.copyBrandDefaultsToCurrentOutlet()">
                  Reset to Brand Defaults
                </button>
              }
            } @else {
              <span class="setup-pill is-accent">Master Brand Rules</span>
            }

            @if (setup.currentBundle().temporaryPauseOrders) {
              <span class="setup-pill is-danger">Intake Paused</span>
            }
          </div>
        </div>

        <!-- Master Setup Layout (Left Rail on Desktop, Horizontal Tabs on Tablet/Mobile) -->
        <div class="setup-layout">
          <nav class="setup-nav" aria-label="Configuration sections">
            @for (item of sections; track item.id) {
              <button
                type="button"
                class="setup-nav-btn"
                [class.is-active]="activeSection() === item.id"
                (click)="activeSection.set(item.id)"
              >
                <span class="setup-nav-main">
                  <app-icon [name]="item.icon" [size]="16"></app-icon>
                  <span>{{ item.label }}</span>
                </span>
                @if (item.id === 'overview') {
                  <span class="desk-badge">{{ setup.setupCompletion().done }}/{{ setup.setupCompletion().total }}</span>
                }
              </button>
            }
          </nav>

          <div>
            @switch (activeSection()) {
              @case ('overview') {
                <app-setup-overview (navigate)="activeSection.set($event)"></app-setup-overview>
              }
              @case ('outlets') {
                <app-setup-outlets></app-setup-outlets>
              }
              @case ('tables') {
                <app-setup-tables></app-setup-tables>
              }
              @case ('timings') {
                <app-setup-timings></app-setup-timings>
              }
              @case ('shifts') {
                <app-setup-shifts></app-setup-shifts>
              }
              @case ('tax-billing') {
                <app-setup-tax-billing></app-setup-tax-billing>
              }
              @case ('printers-roles') {
                <app-setup-printers-roles></app-setup-printers-roles>
              }
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class SetupComponent {
  readonly hospitality = inject(HospitalityService);
  readonly roleService = inject(RoleService);
  readonly setup = inject(SetupConfigService);

  readonly sections = SETUP_SECTIONS;
  readonly activeSection = signal<SetupSectionId>('overview');
}
