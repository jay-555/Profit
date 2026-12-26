import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HospitalityService } from '../../services/hospitality.service';
import { EntitlementsService } from '../../services/entitlements.service';
import { RoleService } from '../../services/role.service';
import { InventoryItem } from '../../models/hospitality.model';
import { IconComponent } from '../shared/icon.component';
import { BookStateComponent } from '../shared/book-state.component';
import { LockedFeatureComponent } from '../shared/locked-feature.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';
import { ExportService } from '../../services/export.service';

@Component({
  selector: 'app-inventory',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent, BookStateComponent, LockedFeatureComponent, RoleGuardGateComponent],
  styles: [`
    :host { display: block; min-width: 0; max-width: 100%; }
    .book-page, .book-filters { min-width: 0; max-width: 100%; }
    .book-search { min-width: min(100%, 220px); }
    .cat-pills { display: flex; flex-wrap: wrap; gap: 6px; max-width: 100%; }
    .cat-pills button { min-height: 40px; }
    .cat-pills button.is-active { background: var(--ink-primary); color: var(--bg-surface); border-color: var(--ink-primary); }
    .cat-name { font-weight: 650; }
    .pantry-level {
      display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 0 8px;
      border-radius: 999px; border: 1px solid var(--border-hairline); font-size: 13px; white-space: nowrap;
    }
    .pantry-level[data-level="healthy"] { background: #E7F6EE; color: #14532D; border-color: #BBF7D0; }
    .pantry-level[data-level="low"] { background: #FBF6EA; color: #3F2E12; border-color: #E7D7A8; }
    .pantry-level[data-level="critical"] { background: #F8E8E8; color: #7F1D1D; border-color: #E7C1C1; }
    .book-cards .book-primary, .book-table .book-primary { min-height: 44px; }
  `],
  template: `
    @if (!roleService.hasPermission('canAdjustInventory')) {
      <app-role-guard-gate requiredRole="Chef or General Manager"></app-role-guard-gate>
    } @else if (!entitlements.isFeatureEnabled('feat-inventory')) {
      <app-locked-feature
        featureTitle="Raw Material Inventory & Wastage Management"
        planRequirement="Growth"
        description="Track ingredient levels, automate purchase orders, log wastage, and receive low-stock alerts before your kitchen runs out."
      ></app-locked-feature>
    } @else {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">{{ shortCount() | number:'1.0-0' }} short · shelf ₹{{ valuation() | number:'1.0-0' }}</p>
            <h1 class="book-title">Pantry</h1>
          </div>
          <div class="book-actions">
            <button type="button" (click)="exportCsv()">Export stock</button>
          </div>
        </header>

        <div class="book-filters">
          <div class="cat-pills" role="group" aria-label="Stock level">
            <button type="button" [class.is-active]="statusFilter() === 'all'" [attr.aria-pressed]="statusFilter() === 'all'" (click)="statusFilter.set('all')">All</button>
            <button type="button" [class.is-active]="statusFilter() === 'healthy'" [attr.aria-pressed]="statusFilter() === 'healthy'" (click)="statusFilter.set('healthy')">In stock</button>
            <button type="button" [class.is-active]="statusFilter() === 'low'" [attr.aria-pressed]="statusFilter() === 'low'" (click)="statusFilter.set('low')">Low</button>
            <button type="button" [class.is-active]="statusFilter() === 'critical'" [attr.aria-pressed]="statusFilter() === 'critical'" (click)="statusFilter.set('critical')">Critical</button>
          </div>
          <label>
            <span>Category</span>
            <select [ngModel]="categoryFilter()" (ngModelChange)="categoryFilter.set($event)">
              <option value="all">All stores</option>
              @for (category of categories(); track category) {
                <option [value]="category">{{ category }}</option>
              }
            </select>
          </label>
          <label class="book-search">
            <span>Search</span>
            <input [ngModel]="searchQuery()" (ngModelChange)="searchQuery.set($event)" placeholder="Ingredient or supplier" />
          </label>
        </div>

        @if (phase() === 'loading') {
          <app-book-state icon="clock" line="Reading the pantry." actionLabel="Show the book" (action)="phase.set('ready')"></app-book-state>
        } @else if (phase() === 'error') {
          <app-book-state icon="alert-circle" line="The pantry did not load." actionLabel="Try again" (action)="phase.set('ready')"></app-book-state>
        } @else if (filteredInventory().length === 0) {
          <app-book-state icon="inventory" line="Nothing in this store matches." actionLabel="Clear filters" (action)="clearPantryFilters()"></app-book-state>
        } @else {
          <div class="book-table-wrap">
            <table class="book-table">
              <thead>
                <tr>
                  <th>Ingredient</th>
                  <th>Store</th>
                  <th class="is-num">On hand</th>
                  <th class="is-num">Par</th>
                  <th>Supplier</th>
                  <th>Level</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (item of filteredInventory(); track item.id) {
                  <tr>
                    <td>
                      <div class="cat-name">{{ item.name }}</div>
                      <div class="book-muted">Last in {{ item.lastRestocked }}</div>
                    </td>
                    <td>{{ item.category }}</td>
                    <td class="is-num tabular">{{ item.currentStock | number:'1.0-1' }} {{ item.unit }}</td>
                    <td class="is-num tabular">{{ item.minStock | number:'1.0-1' }} {{ item.unit }}</td>
                    <td>{{ item.supplierName }}</td>
                    <td>
                      <span class="pantry-level" [attr.data-level]="item.status">
                        <app-icon [name]="item.status === 'healthy' ? 'check' : 'alert-circle'" [size]="14"></app-icon>
                        <span>{{ levelLabel(item) }}</span>
                      </span>
                    </td>
                    <td class="book-row-actions">
                      <button type="button" class="book-primary" (click)="restock(item)">Restock</button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <div class="book-cards">
            @for (item of filteredInventory(); track item.id) {
              <article class="book-card">
                <div class="book-card-top">
                  <strong>{{ item.name }}</strong>
                  <span class="pantry-level" [attr.data-level]="item.status">
                    <app-icon [name]="item.status === 'healthy' ? 'check' : 'alert-circle'" [size]="14"></app-icon>
                    <span>{{ levelLabel(item) }}</span>
                  </span>
                </div>
                <p class="book-muted">{{ item.category }} · {{ item.supplierName }}</p>
                <p class="tabular">{{ item.currentStock | number:'1.0-1' }} {{ item.unit }} on hand · par {{ item.minStock | number:'1.0-1' }}</p>
                <div class="book-row-actions">
                  <button type="button" class="book-primary" (click)="restock(item)">Restock {{ item.minStock | number:'1.0-1' }} {{ item.unit }}</button>
                </div>
              </article>
            }
          </div>
        }
      </div>
    }
  `,
})
export class InventoryComponent {
  phase = signal<'ready' | 'loading' | 'error'>('ready');
  statusFilter = signal<'all' | 'healthy' | 'low' | 'critical'>('all');
  categoryFilter = signal('all');
  searchQuery = signal('');

  clearPantryFilters() {
    this.statusFilter.set('all');
    this.categoryFilter.set('all');
    this.searchQuery.set('');
  }

  readonly shortCount = computed(() => this.hospitality.inventory().filter((item) => item.status !== 'healthy').length);
  readonly valuation = computed(() => Math.round(this.hospitality.inventory().reduce((sum, item) => sum + item.currentStock * item.unitCost, 0)));
  readonly categories = computed(() => [...new Set(this.hospitality.inventory().map((item) => item.category))]);

  readonly filteredInventory = computed(() => {
    const status = this.statusFilter();
    const category = this.categoryFilter();
    const query = this.searchQuery().toLowerCase().trim();
    return this.hospitality.inventory().filter((item) => {
      if (status !== 'all' && item.status !== status) return false;
      if (category !== 'all' && item.category !== category) return false;
      if (!query) return true;
      return item.name.toLowerCase().includes(query) || item.supplierName.toLowerCase().includes(query);
    });
  });

  constructor(
    public hospitality: HospitalityService,
    public entitlements: EntitlementsService,
    public roleService: RoleService,
    private exporter: ExportService
  ) {}

  levelLabel(item: InventoryItem): string {
    if (item.status === 'critical') return 'Critical';
    if (item.status === 'low') return 'Low';
    return 'In stock';
  }

  restock(item: InventoryItem) {
    const amount = Math.max(item.minStock, 1);
    this.hospitality.adjustInventoryStock(item.id, amount, 'Restock');
  }

  exportCsv() {
    const headers = ['Ingredient', 'Category', 'On hand', 'Unit', 'Par', 'Unit cost', 'Supplier', 'Level'];
    const rows = this.filteredInventory().map((item) => [
      item.name,
      item.category,
      item.currentStock,
      item.unit,
      item.minStock,
      item.unitCost,
      item.supplierName,
      this.levelLabel(item),
    ]);
    this.exporter.downloadCsv('HospitalityOS-Inventory-Stock', headers, rows);
  }
}
