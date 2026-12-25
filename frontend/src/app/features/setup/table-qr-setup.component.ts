import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { DiningArea, DiningTable } from '../../core/models/dining-setup.models';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TableQrService, TableQrSetup } from '../../core/tenant/table-qr.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { ModalComponent } from '../../shared/ui/modal.component';
import { SLIP_PRINTER } from '../print-station/print-station.component';
import { QrCard, guestLink, opensOnGuestPhones, qrImage, qrSheetHtml } from './table-qr-sheet';

/** QR ordering for one outlet: the on/off switch, each table's code, and the sheet to print. */
@Component({
  selector: 'app-table-qr-setup',
  standalone: true,
  imports: [ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="book-card" aria-labelledby="qr-ordering">
      <div class="table-area-head">
        <div>
          <h2 id="qr-ordering">QR ordering</h2>
          <p class="table-area-meta">Guests scan the code on their table to order. Staff accept each order before it goes to the kitchen.</p>
        </div>
        @if (setup()?.available) {
          <div class="book-row-actions">
            <button type="button" data-action="print-qr" [disabled]="busy() || !tables().length" (click)="printAll()">{{ printing() ? 'Preparing…' : 'Print QR codes' }}</button>
          </div>
        }
      </div>
      @if (error() && !tableId()) { <p class="desk-alert is-error" role="alert">{{ error() }}</p> }
      @if (setup(); as current) {
        @if (current.available) {
          <label class="desk-checkbox">
            <input type="checkbox" data-action="qr-enabled" [checked]="current.enabled" [disabled]="busy()" (change)="setEnabled($any($event.target))" />
            Let guests order from QR codes at this outlet
          </label>
          <p class="book-note" role="note">Guests can see the menu and send orders, but the screen where staff accept them arrives in the next update. Wait for it before putting codes on tables.</p>
          <p class="book-note">Codes open {{ origin }}. If this address changes, print the codes again.</p>
          @if (!reachable) {
            <p class="desk-alert" role="status">Guests' phones cannot open this address. Open the app at its public web address before printing codes.</p>
          }
        } @else {
          <p class="desk-alert" role="status">QR ordering needs a database update before it can be used.</p>
        }
      } @else if (!error()) {
        <p class="book-note" role="status">Loading QR ordering…</p>
      } @else {
        <button type="button" data-action="retry-qr" (click)="load(outletId())">Try again</button>
      }
    </section>

    <app-modal [open]="!!tableId()" [heading]="'Table ' + (selected()?.table?.label ?? '')" (closed)="closeTable()">
      @if (error()) { <p class="desk-alert is-error" role="alert">{{ error() }}</p> }
      @if (image(); as src) {
        <img class="qr-image" [src]="src" [alt]="'QR code for table ' + (selected()?.table?.label ?? '')" width="240" height="240" />
        <p class="qr-link">{{ link() }}</p>
      } @else if (!error()) {
        <p role="status">Loading the code…</p>
      }
      <div modal-actions>
        <button type="button" class="ui-button" data-action="replace-qr" [disabled]="busy() || !image()" (click)="replace()">Replace code</button>
        <button type="button" class="book-primary" data-action="print-one-qr" [disabled]="busy() || !image()" (click)="printOne()">Print</button>
      </div>
    </app-modal>
  `,
  styles: `
    .qr-image { display: block; margin: 0 auto; max-width: 100%; height: auto; }
    .qr-link { margin: 8px 0 0; text-align: center; font-size: 13px; overflow-wrap: anywhere; }
    [modal-actions] { display: flex; gap: 8px; }
  `
})
export class TableQrSetupComponent {
  private readonly api = inject(TableQrService);
  private readonly confirm = inject(ConfirmService);
  private readonly printer = inject(SLIP_PRINTER);
  readonly outletId = input.required<string>();
  readonly outletName = input.required<string>();
  readonly areas = input.required<readonly DiningArea[]>();

  readonly origin = location.origin;
  readonly reachable = opensOnGuestPhones(location.origin);
  readonly setup = signal<TableQrSetup | null>(null);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);
  readonly printing = signal(false);
  readonly busy = computed(() => this.saving() || this.printing());
  readonly tableId = signal<string | null>(null);
  readonly image = signal<string | null>(null);
  readonly tables = computed(() => this.areas().flatMap(area => area.tables.map(table => ({ area: area.name, table }))));
  readonly selected = computed(() => this.tables().find(row => row.table.id === this.tableId()) ?? null);
  readonly link = computed(() => {
    const code = this.setup()?.codes.find(row => row.tableId === this.tableId());
    return code ? guestLink(this.origin, code.token) : null;
  });

  constructor() {
    const unregister = inject(OutletSelectionService).registerBlocker(() => this.busy() || !!this.tableId());
    inject(DestroyRef).onDestroy(unregister);
    effect(() => {
      const outletId = this.outletId();
      untracked(() => void this.load(outletId));
    });
    effect(() => {
      const link = this.link();
      this.image.set(null);
      if (link) untracked(() => void this.draw(link));
    });
  }

  async load(outletId: string): Promise<void> {
    this.setup.set(null);
    this.error.set(null);
    this.tableId.set(null);
    if (!outletId) return;
    try {
      const setup = await this.api.get(outletId);
      if (outletId === this.outletId()) this.setup.set(setup);
    } catch (error) {
      if (outletId === this.outletId()) this.error.set(extractApiErrorMessage(error));
    }
  }

  async setEnabled(checkbox: HTMLInputElement): Promise<void> {
    await this.save(() => this.api.setEnabled(this.outletId(), checkbox.checked));
    // After a refusal the box must show what is really saved.
    checkbox.checked = this.setup()?.enabled ?? false;
  }

  /** Opens the code of one table. Called from the table's own menu. */
  async openTable(table: DiningTable): Promise<void> {
    if (this.busy() || !this.setup()?.available) return;
    this.error.set(null);
    this.tableId.set(table.id);
    await this.ensureCodes();
  }

  closeTable(): void {
    if (this.busy()) return;
    this.tableId.set(null);
    this.error.set(null);
  }

  async replace(): Promise<void> {
    const row = this.selected();
    if (!row || this.busy()) return;
    const confirmed = await this.confirm.ask({
      title: `Replace the code for table ${row.table.label}?`,
      message: 'The printed code stops working straight away. Print the new one and put it on the table.',
      confirmLabel: 'Replace code',
      tone: 'danger'
    });
    if (confirmed) await this.save(() => this.api.replaceCode(this.outletId(), row.table.id));
  }

  async printOne(): Promise<void> {
    const row = this.selected();
    const link = this.link();
    if (row && link) await this.print([{ area: row.area, table: row.table.label, link }]);
  }

  async printAll(): Promise<void> {
    if (this.busy() || !(await this.ensureCodes())) return;
    const tokens = new Map(this.setup()?.codes.map(code => [code.tableId, code.token]));
    await this.print(this.tables().flatMap(row => {
      const token = tokens.get(row.table.id);
      return token ? [{ area: row.area, table: row.table.label, link: guestLink(this.origin, token) }] : [];
    }));
  }

  private async ensureCodes(): Promise<boolean> {
    const coded = new Set(this.setup()?.codes.map(code => code.tableId));
    if (this.tables().every(row => coded.has(row.table.id))) return true;
    return this.save(() => this.api.createMissingCodes(this.outletId()));
  }

  private async save(request: () => Promise<TableQrSetup>): Promise<boolean> {
    if (this.busy()) return false;
    this.error.set(null);
    this.saving.set(true);
    try {
      this.setup.set(await request());
      return true;
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  private async draw(link: string): Promise<void> {
    try {
      const image = await qrImage(link);
      if (link === this.link()) this.image.set(image);
    } catch {
      if (link === this.link()) this.error.set('The QR code could not be drawn. Refresh the page and try again.');
    }
  }

  private async print(cards: readonly QrCard[]): Promise<void> {
    this.error.set(null);
    this.printing.set(true);
    let html: string;
    try {
      html = await qrSheetHtml(this.outletName(), cards);
    } catch {
      this.error.set('The QR codes could not be prepared. Refresh the page and try again.');
      return;
    } finally {
      this.printing.set(false);
    }
    // The browser's print dialog takes over from here; the page must not stay locked while it is open.
    void this.printer(html);
  }
}
