import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import {
  OutletTaxPolicyItem,
  OutletTaxPolicyOverview,
  OutletTaxPolicyService
} from './outlet-tax-policy.service';

@Component({
  selector: 'app-outlet-tax-policies',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <section class="book-card desk-form" aria-labelledby="outlet-tax-policy-heading">
      <div class="book-bar" style="margin-bottom:0.5rem;">
        <div>
          <h2 id="outlet-tax-policy-heading">Outlet GST Tax Policies</h2>
          <p class="book-note">
            Configure approved GST rates per menu tax category for checkout and bill issuance.
            @if (overview(); as info) {
              <span> Menu categories in catalog: {{ info.menuTaxCategories.join(', ') }}.</span>
            }
          </p>
        </div>
        @if (canManage()) {
          <div class="book-actions">
            <button type="button" [disabled]="loading() || busy()" (click)="applyDefaults()">
              Apply defaults from GST settings
            </button>
          </div>
        }
      </div>

      @if (error()) {
        <div class="desk-alert is-error" role="alert">{{ error() }}</div>
      }
      @if (statusMessage()) {
        <p class="book-note" role="status">{{ statusMessage() }}</p>
      }

      @if (loading()) {
        <p class="book-note" role="status">Loading outlet tax policies…</p>
      } @else {
        @if (!rows().length) {
          <p class="book-note">
            No database GST policies configured for this outlet yet. Use "Apply defaults from GST settings" or add a category row below.
          </p>
        } @else {
          <div class="book-table-wrap">
            <table class="book-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Treatment</th>
                  <th>Price Mode</th>
                  <th>CGST (bps)</th>
                  <th>SGST (bps)</th>
                  <th>IGST (bps)</th>
                  <th>Total</th>
                  <th>Approved</th>
                  @if (canManage()) { <th>Action</th> }
                </tr>
              </thead>
              <tbody>
                @for (row of rows(); track $index) {
                  <tr>
                    <td>
                      <input
                        class="desk-input"
                        style="min-width:7rem;"
                        [attr.aria-label]="'Tax category row ' + ($index + 1)"
                        [ngModel]="row.taxCategory"
                        (ngModelChange)="updateRow($index, { taxCategory: $event })"
                        [disabled]="!canManage() || busy()"
                        placeholder="food" />
                    </td>
                    <td>
                      <select
                        class="desk-input"
                        [attr.aria-label]="'GST treatment for ' + (row.taxCategory || 'row')"
                        [ngModel]="row.treatment"
                        (ngModelChange)="onTreatmentChange($index, $event)"
                        [disabled]="!canManage() || busy()">
                        <option value="intra_state">Intra-state (CGST + SGST)</option>
                        <option value="inter_state">Inter-state (IGST)</option>
                        <option value="exempt">Exempt (0%)</option>
                        <option value="zero_rated">Zero-rated (0%)</option>
                      </select>
                    </td>
                    <td>
                      <select
                        class="desk-input"
                        [attr.aria-label]="'Price mode for ' + (row.taxCategory || 'row')"
                        [ngModel]="row.priceMode"
                        (ngModelChange)="updateRow($index, { priceMode: $event })"
                        [disabled]="!canManage() || busy()">
                        <option value="inclusive">Tax-inclusive</option>
                        <option value="exclusive">Tax-exclusive</option>
                      </select>
                    </td>
                    <td>
                      <input
                        class="desk-input"
                        style="width:5.5rem;"
                        type="number"
                        min="0"
                        max="10000"
                        [ngModel]="row.cgstBps"
                        (ngModelChange)="updateRow($index, { cgstBps: +$event || 0 })"
                        [disabled]="!canManage() || busy() || row.treatment !== 'intra_state'" />
                    </td>
                    <td>
                      <input
                        class="desk-input"
                        style="width:5.5rem;"
                        type="number"
                        min="0"
                        max="10000"
                        [ngModel]="row.sgstBps"
                        (ngModelChange)="updateRow($index, { sgstBps: +$event || 0 })"
                        [disabled]="!canManage() || busy() || row.treatment !== 'intra_state'" />
                    </td>
                    <td>
                      <input
                        class="desk-input"
                        style="width:5.5rem;"
                        type="number"
                        min="0"
                        max="10000"
                        [ngModel]="row.igstBps"
                        (ngModelChange)="updateRow($index, { igstBps: +$event || 0 })"
                        [disabled]="!canManage() || busy() || row.treatment !== 'inter_state'" />
                    </td>
                    <td>{{ totalPercent(row) }}%</td>
                    <td>
                      <input
                        type="checkbox"
                        [checked]="row.isApproved"
                        (change)="updateRow($index, { isApproved: $any($event.target).checked })"
                        [disabled]="!canManage() || busy()" />
                    </td>
                    @if (canManage()) {
                      <td>
                        <button type="button" [disabled]="busy()" (click)="removeRow($index)">Remove</button>
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }

        @if (canManage()) {
          <div class="book-actions" style="margin-top:0.75rem;">
            <button type="button" [disabled]="busy()" (click)="addRow()">+ Add tax category</button>
            <button type="button" class="book-primary" [disabled]="busy() || !dirty()" (click)="save()">
              {{ busy() ? 'Saving…' : 'Save tax policies' }}
            </button>
            @if (dirty()) {
              <button type="button" [disabled]="busy()" (click)="reset()">Discard edits</button>
            }
          </div>
        }
      }
    </section>
  `
})
export class OutletTaxPoliciesComponent {
  private readonly service = inject(OutletTaxPolicyService);
  private readonly permissions = inject(PermissionService);

  readonly outletId = input.required<string>();
  readonly canManage = computed(() => this.permissions.hasPermission('tenant:manage'));

  readonly overview = signal<OutletTaxPolicyOverview | null>(null);
  readonly rows = signal<OutletTaxPolicyItem[]>([]);
  readonly savedSnapshot = signal<string>('[]');
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly statusMessage = signal<string | null>(null);
  readonly dirty = computed(() => JSON.stringify(this.rows()) !== this.savedSnapshot());

  private generation = 0;

  constructor() {
    effect(() => {
      const id = this.outletId();
      untracked(() => {
        if (id) void this.load(id);
      });
    });
  }

  totalPercent(row: OutletTaxPolicyItem): string {
    const bps = row.treatment === 'inter_state'
      ? row.igstBps
      : row.treatment === 'intra_state'
        ? row.cgstBps + row.sgstBps
        : 0;
    return (bps / 100).toFixed(2).replace(/\.00$/, '');
  }

  async load(id: string): Promise<void> {
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set(null);
    this.statusMessage.set(null);
    try {
      const data = await this.service.get(id);
      if (generation !== this.generation) return;
      this.applyOverview(data);
    } catch (error) {
      if (generation === this.generation) this.error.set(extractApiErrorMessage(error));
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  private applyOverview(data: OutletTaxPolicyOverview): void {
    this.overview.set(data);
    const items = data.policies.map(p => ({ ...p }));
    this.rows.set(items);
    this.savedSnapshot.set(JSON.stringify(items));
  }

  addRow(): void {
    const info = this.overview();
    const mode = info?.taxMode === 'exclusive' ? 'exclusive' : 'inclusive';
    const isComposition = info?.gstScheme === 'composition';
    this.rows.update(list => [
      ...list,
      {
        taxCategory: '',
        treatment: isComposition ? 'exempt' : 'intra_state',
        priceMode: mode,
        cgstBps: isComposition ? 0 : 250,
        sgstBps: isComposition ? 0 : 250,
        igstBps: 0,
        isApproved: true
      }
    ]);
    this.statusMessage.set(null);
  }

  removeRow(index: number): void {
    this.rows.update(list => list.filter((_, i) => i !== index));
    this.statusMessage.set(null);
  }

  onTreatmentChange(index: number, treatment: OutletTaxPolicyItem['treatment']): void {
    if (treatment === 'exempt' || treatment === 'zero_rated') {
      this.updateRow(index, { treatment, cgstBps: 0, sgstBps: 0, igstBps: 0 });
    } else if (treatment === 'inter_state') {
      this.updateRow(index, { treatment, cgstBps: 0, sgstBps: 0 });
    } else {
      this.updateRow(index, { treatment, igstBps: 0 });
    }
  }

  updateRow(index: number, patch: Partial<OutletTaxPolicyItem>): void {
    this.rows.update(list => list.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    this.statusMessage.set(null);
  }

  reset(): void {
    const parsed = JSON.parse(this.savedSnapshot()) as OutletTaxPolicyItem[];
    this.rows.set(parsed);
    this.error.set(null);
    this.statusMessage.set(null);
  }

  async save(): Promise<void> {
    const id = this.outletId();
    if (!id || this.busy() || !this.canManage()) return;
    this.busy.set(true);
    this.error.set(null);
    this.statusMessage.set(null);
    try {
      const updated = await this.service.save(id, this.rows());
      this.applyOverview(updated);
      this.statusMessage.set('Tax policies saved.');
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  async applyDefaults(): Promise<void> {
    const id = this.outletId();
    if (!id || this.busy() || !this.canManage()) return;
    this.busy.set(true);
    this.error.set(null);
    this.statusMessage.set(null);
    try {
      const updated = await this.service.applyDefaults(id);
      this.applyOverview(updated);
      this.statusMessage.set('Default GST tax policies applied.');
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
