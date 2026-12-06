import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { DiningArea, bulkPreview, floorTotals } from '../../core/models/dining-setup.models';
import { DiningSetupService } from '../../core/tenant/dining-setup.service';

type SetupDialog =
  | { type: 'add-area' }
  | { type: 'rename-area'; areaId: string }
  | { type: 'delete-area'; areaId: string; name: string }
  | { type: 'add-table'; areaId: string }
  | { type: 'edit-table'; tableId: string }
  | { type: 'delete-table'; tableId: string; label: string }
  | { type: 'bulk'; areaId: string };

@Component({
  selector: 'app-table-setup',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="book-page">
      <header class="table-setup-head">
        <div class="setup-page-title">
          <span class="setup-page-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="8" rx="1" /><path d="M7 8V5M17 8V5M7 16v3M17 16v3" /></svg>
          </span>
          <div>
            <h1 class="book-title">Table Setup</h1>
            <p class="book-note">Manage your restaurant's dining areas, tables, and seating capacity.</p>
          </div>
        </div>
        <button type="button" class="book-primary" (click)="openAddArea()" [disabled]="outletMissing() || saving()">
          Add Area
        </button>
      </header>

      @if (errorMessage()) {
        <div class="desk-alert auth-alert is-error" role="alert">{{ errorMessage() }}</div>
      }

      <section class="table-summary" aria-label="Table summary">
        <div class="stat">
          <span class="setup-page-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 20V7l8-3 8 3v13" /><path d="M9 20v-6h6v6" /></svg></span>
          <div><span>Total areas</span><strong>{{ totals().areas }}</strong></div>
        </div>
        <div class="stat">
          <span class="setup-page-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="8" rx="1" /><path d="M7 8V5M17 8V5M7 16v3M17 16v3" /></svg></span>
          <div><span>Total tables</span><strong>{{ totals().tables }}</strong></div>
        </div>
        <div class="stat">
          <span class="setup-page-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /></svg></span>
          <div><span>Total seats</span><strong>{{ totals().seats }}</strong></div>
        </div>
      </section>

      @if (loading()) {
        <p class="book-note">Loading tables...</p>
      } @else if (areas().length === 0) {
        <section class="book-card">
          <h2>No dining areas yet</h2>
          <p class="book-note">Add an area such as Ground Floor or Rooftop, then add the tables in it.</p>
        </section>
      } @else {
        <h2 class="desk-section-title">Dining areas</h2>
        @for (area of areas(); track area.id) {
          <section class="book-card" [attr.aria-labelledby]="'area-' + area.id">
            <div class="table-area-head">
              <div class="setup-page-title">
                <span class="setup-page-mark" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M4 20V7l8-3 8 3v13" /><path d="M9 20v-6h6v6" /></svg>
                </span>
                <div>
                  <h2 [id]="'area-' + area.id">{{ area.name }}</h2>
                  <p class="table-area-meta">{{ countPhrase(area.tables.length, 'table', 'tables') }} · {{ countPhrase(seatCount(area), 'seat', 'seats') }}</p>
                </div>
              </div>
              <div class="book-row-actions">
                <button type="button" (click)="openAddTable(area.id)">Add Table</button>
                <button type="button" (click)="openBulk(area.id)">Bulk Add</button>
                <details class="table-menu">
                  <summary [attr.aria-label]="'Area actions for ' + area.name">···</summary>
                  <div class="table-menu-panel">
                    <button type="button" (click)="openRename(area)">Rename</button>
                    <button type="button" (click)="openDeleteArea(area)">Delete</button>
                  </div>
                </details>
              </div>
            </div>

            <div class="table-grid">
              @for (table of area.tables; track table.id) {
                <article class="table-card">
                  <span class="setup-page-mark" aria-hidden="true">
                    <svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="8" rx="1" /><path d="M7 8V5M17 8V5M7 16v3M17 16v3" /></svg>
                  </span>
                  <div>
                    <strong>Table {{ table.label }}</strong>
                    <span>{{ table.seats }} seats</span>
                  </div>
                  <details class="table-menu">
                    <summary [attr.aria-label]="'Actions for table ' + table.label">···</summary>
                    <div class="table-menu-panel">
                      <button type="button" (click)="openEditTable(area.id, table)">Edit</button>
                      <button type="button" (click)="openDeleteTable(table)">Delete</button>
                    </div>
                  </details>
                </article>
              }
              <button type="button" class="table-add-card" (click)="openAddTable(area.id)" [disabled]="saving()">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                Add Table
              </button>
            </div>
          </section>
        }
      }
    </div>

    @if (dialog(); as current) {
      <div class="desk-dialog-backdrop" (click)="closeDialog()">
        <div class="desk-dialog" role="dialog" aria-modal="true" [attr.aria-labelledby]="'dialog-title'" (click)="$event.stopPropagation()">
          @if (dialogError()) {
            <div class="desk-alert auth-alert is-error" role="alert">{{ dialogError() }}</div>
          }

          @switch (current.type) {
            @case ('add-area') {
              <h2 id="dialog-title">Add area</h2>
              <label>
                Area name
                <input class="desk-input" name="areaName" [(ngModel)]="areaName" />
              </label>
              <div class="book-row-actions">
                <button type="button" (click)="closeDialog()">Cancel</button>
                <button type="button" class="book-primary" (click)="saveArea()" [disabled]="saving()">Create area</button>
              </div>
            }
            @case ('rename-area') {
              <h2 id="dialog-title">Rename area</h2>
              <label>
                Area name
                <input class="desk-input" name="areaName" [(ngModel)]="areaName" />
              </label>
              <div class="book-row-actions">
                <button type="button" (click)="closeDialog()">Cancel</button>
                <button type="button" class="book-primary" (click)="saveRename()" [disabled]="saving()">Save</button>
              </div>
            }
            @case ('delete-area') {
              <h2 id="dialog-title">Delete {{ current.name }}?</h2>
              <p>This removes the area. Tables in it must be deleted or moved first.</p>
              <div class="book-row-actions">
                <button type="button" (click)="closeDialog()">Cancel</button>
                <button type="button" class="book-primary" (click)="confirmDeleteArea()" [disabled]="saving()">Delete area</button>
              </div>
            }
            @case ('add-table') {
              <h2 id="dialog-title">Add table</h2>
              <label>
                Dining area
                <select class="desk-input" name="tableArea" [(ngModel)]="tableAreaId">
                  @for (area of areas(); track area.id) {
                    <option [value]="area.id">{{ area.name }}</option>
                  }
                </select>
              </label>
              <label>
                Table number
                <input class="desk-input" name="tableLabel" [(ngModel)]="tableLabel" />
              </label>
              <label>
                Seating capacity
                <input class="desk-input" name="tableSeats" type="number" min="1" max="99" [(ngModel)]="tableSeats" />
              </label>
              <div class="book-row-actions">
                <button type="button" (click)="closeDialog()">Cancel</button>
                <button type="button" class="book-primary" (click)="saveTable()" [disabled]="saving()">Add table</button>
              </div>
            }
            @case ('edit-table') {
              <h2 id="dialog-title">Edit table</h2>
              <label>
                Dining area
                <select class="desk-input" name="tableArea" [(ngModel)]="tableAreaId">
                  @for (area of areas(); track area.id) {
                    <option [value]="area.id">{{ area.name }}</option>
                  }
                </select>
              </label>
              <label>
                Table number
                <input class="desk-input" name="tableLabel" [(ngModel)]="tableLabel" />
              </label>
              <label>
                Seating capacity
                <input class="desk-input" name="tableSeats" type="number" min="1" max="99" [(ngModel)]="tableSeats" />
              </label>
              <div class="book-row-actions">
                <button type="button" (click)="closeDialog()">Cancel</button>
                <button type="button" class="book-primary" (click)="saveTable()" [disabled]="saving()">Save</button>
              </div>
            }
            @case ('delete-table') {
              <h2 id="dialog-title">Delete table {{ current.label }}?</h2>
              <p>This removes the table from the floor.</p>
              <div class="book-row-actions">
                <button type="button" (click)="closeDialog()">Cancel</button>
                <button type="button" class="book-primary" (click)="confirmDeleteTable()" [disabled]="saving()">Delete table</button>
              </div>
            }
            @case ('bulk') {
              <h2 id="dialog-title">Bulk add tables</h2>
              <label>
                Dining area
                <select class="desk-input" name="bulkArea" [(ngModel)]="tableAreaId">
                  @for (area of areas(); track area.id) {
                    <option [value]="area.id">{{ area.name }}</option>
                  }
                </select>
              </label>
              <label>
                Starting number
                <input class="desk-input" name="bulkStart" type="number" min="1" [(ngModel)]="bulkStart" />
              </label>
              <label>
                Ending number
                <input class="desk-input" name="bulkEnd" type="number" min="1" [(ngModel)]="bulkEnd" />
              </label>
              <label>
                Seats per table
                <input class="desk-input" name="bulkSeats" type="number" min="1" max="99" [(ngModel)]="bulkSeats" />
              </label>
              @if (preview(); as count) {
                <p class="book-note">{{ countPhrase(count.tables, 'table', 'tables') }} · {{ countPhrase(count.seats, 'seat', 'seats') }}</p>
              }
              <div class="book-row-actions">
                <button type="button" (click)="closeDialog()">Cancel</button>
                <button type="button" class="book-primary" (click)="saveBulk()" [disabled]="saving() || !preview()">
                  Create {{ countPhrase(preview()?.tables ?? 0, 'table', 'tables') }}
                </button>
              </div>
            }
          }
        </div>
      </div>
    }
  `
})
export class TableSetupComponent implements OnInit {
  private readonly dining = inject(DiningSetupService);

  readonly areas = signal<DiningArea[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly outletMissing = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly dialogError = signal<string | null>(null);
  readonly dialog = signal<SetupDialog | null>(null);
  readonly totals = computed(() => floorTotals(this.areas()));

  areaName = '';
  tableAreaId = '';
  tableLabel = '';
  tableSeats = 4;
  bulkStart = 1;
  bulkEnd = 12;
  bulkSeats = 4;

  async ngOnInit(): Promise<void> {
    await this.reload();
  }

  countPhrase(count: number, singular: string, plural: string): string {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  seatCount(area: DiningArea): number {
    return area.tables.reduce((sum, table) => sum + table.seats, 0);
  }

  preview() {
    return bulkPreview(Number(this.bulkStart), Number(this.bulkEnd), Number(this.bulkSeats));
  }

  openAddArea(): void {
    this.areaName = '';
    this.open({ type: 'add-area' });
  }

  openRename(area: DiningArea): void {
    this.areaName = area.name;
    this.open({ type: 'rename-area', areaId: area.id });
  }

  openDeleteArea(area: DiningArea): void {
    this.open({ type: 'delete-area', areaId: area.id, name: area.name });
  }

  openAddTable(areaId: string): void {
    this.tableAreaId = areaId;
    this.tableLabel = '';
    this.tableSeats = 4;
    this.open({ type: 'add-table', areaId });
  }

  openEditTable(areaId: string, table: DiningArea['tables'][number]): void {
    this.tableAreaId = areaId;
    this.tableLabel = table.label;
    this.tableSeats = table.seats;
    this.open({ type: 'edit-table', tableId: table.id });
  }

  openDeleteTable(table: DiningArea['tables'][number]): void {
    this.open({ type: 'delete-table', tableId: table.id, label: table.label });
  }

  openBulk(areaId: string): void {
    this.tableAreaId = areaId;
    this.bulkStart = 1;
    this.bulkEnd = 12;
    this.bulkSeats = 4;
    this.open({ type: 'bulk', areaId });
  }

  closeDialog(): void {
    if (this.saving()) {
      return;
    }
    this.dialog.set(null);
    this.dialogError.set(null);
  }

  async saveArea(): Promise<void> {
    await this.commit(() => this.dining.addArea(this.areaName));
  }

  async saveRename(): Promise<void> {
    const current = this.dialog();
    if (current?.type !== 'rename-area') {
      return;
    }
    await this.commit(() => this.dining.renameArea(current.areaId, this.areaName));
  }

  async confirmDeleteArea(): Promise<void> {
    const current = this.dialog();
    if (current?.type !== 'delete-area') {
      return;
    }
    await this.commit(() => this.dining.deleteArea(current.areaId));
  }

  async saveTable(): Promise<void> {
    const current = this.dialog();
    const seats = Number(this.tableSeats);
    if (current?.type === 'edit-table') {
      await this.commit(() => this.dining.updateTable(current.tableId, this.tableAreaId, this.tableLabel, seats));
      return;
    }
    await this.commit(() => this.dining.addTable(this.tableAreaId, this.tableLabel, seats));
  }

  async confirmDeleteTable(): Promise<void> {
    const current = this.dialog();
    if (current?.type !== 'delete-table') {
      return;
    }
    await this.commit(() => this.dining.deleteTable(current.tableId));
  }

  async saveBulk(): Promise<void> {
    if (!this.preview()) {
      return;
    }
    await this.commit(() => this.dining.addTables(
      this.tableAreaId,
      Number(this.bulkStart),
      Number(this.bulkEnd),
      Number(this.bulkSeats)
    ));
  }

  private open(next: SetupDialog): void {
    this.dialogError.set(null);
    this.dialog.set(next);
  }

  private async reload(): Promise<void> {
    this.loading.set(true);
    this.errorMessage.set(null);
    try {
      const floor = await this.dining.get();
      this.areas.set(floor.areas);
      this.outletMissing.set(false);
    } catch (error) {
      const message = extractApiErrorMessage(error);
      this.errorMessage.set(message);
      this.outletMissing.set(message.includes('Add an outlet'));
    } finally {
      this.loading.set(false);
    }
  }

  private async commit(request: () => Promise<{ areas: DiningArea[] }>): Promise<void> {
    this.dialogError.set(null);
    this.saving.set(true);
    try {
      const floor = await request();
      this.areas.set(floor.areas);
      this.dialog.set(null);
    } catch (error) {
      this.dialogError.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
