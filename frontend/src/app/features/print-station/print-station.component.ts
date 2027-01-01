import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, InjectionToken, NgZone, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { PrintSlip, slipHtml, validSlips } from './slip';

/** Puts one slip on paper. The browser version opens the print dialog (silent when the browser runs in kiosk-printing mode). */
export type SlipPrinter = (html: string) => Promise<'printed' | 'failed'>;
export const SLIP_PRINTER = new InjectionToken<SlipPrinter>('Prints one kitchen slip', { providedIn: 'root', factory: () => browserPrinter });
export const PRINT_POLL_MS = new InjectionToken<number>('How often the print station looks for new slips, in milliseconds', { providedIn: 'root', factory: () => 5000 });

function browserPrinter(html: string): Promise<'printed' | 'failed'> {
  return new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    let done = false;
    const finish = (result: 'printed' | 'failed') => { if (done) return; done = true; setTimeout(() => frame.remove(), 500); resolve(result); };
    frame.onload = () => {
      const win = frame.contentWindow;
      if (!win) return finish('failed');
      win.addEventListener('afterprint', () => finish('printed'));
      try { win.focus(); win.print(); } catch { finish('failed'); }
      // Some browsers never report the end of printing. After two minutes, stop waiting and let staff look.
      setTimeout(() => finish('failed'), 120_000);
    };
    document.body.appendChild(frame);
    frame.srcdoc = html;
  });
}

export const PRINTED_STORAGE = 'bd.printstation.printed.v1';
export const AUTO_STORAGE = 'bd.printstation.auto.v1';

interface LogRow { at: Date; text: string; ok: boolean; }

/**
 * The kitchen printer's screen. Leave it open on the PC that has the printer: it picks up slips queued by KOT & Print,
 * prints them, and reports each one printed or failed so the ticket shows the truth.
 */
@Component({
  selector: 'app-print-station',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ps">
      <h1>Print station</h1>
      @if (!scope()) { <p role="alert">Pick an outlet and sign in to print its kitchen slips.</p> }
      @else {
        <p class="ps-lead">Keep this page open on the computer with the kitchen printer. New KOT &amp; Print slips print here by themselves.</p>
        <label class="ps-auto"><input type="checkbox" [checked]="auto()" (change)="setAuto($any($event.target).checked)" /> Print new slips automatically</label>
        <p class="ps-status" role="status">
          @if (busy()) { Printing… }
          @else if (waiting().length) { {{ waiting().length }} slip{{ waiting().length === 1 ? '' : 's' }} waiting }
          @else { Nothing waiting }
        </p>
        @if (error()) { <p class="ps-error" role="alert">{{ error() }}</p> }
        <div class="ps-actions">
          <button type="button" (click)="tick()" [disabled]="busy()">Check now</button>
          @if (!auto() && waiting().length) { <button type="button" (click)="printAll()" [disabled]="busy()">Print waiting slips</button> }
        </div>
        @if (failed().length) {
          <h2>Did not print</h2>
          <ul class="ps-list">
            @for (s of failed(); track s.jobId) {
              <li>KOT #{{ s.kotNumber }} · {{ s.stationName }} · {{ s.tables || '-' }}
                <button type="button" (click)="printAgain(s)" [disabled]="busy()">Print again</button></li>
            }
          </ul>
        }
        <h2>Recent</h2>
        <ul class="ps-list">
          @for (row of log(); track $index) { <li [class.ps-bad]="!row.ok">{{ row.text }}</li> } @empty { <li>Nothing printed yet.</li> }
        </ul>
        <p class="ps-tip">For printing without a dialog each time, start Chrome with <code>--kiosk-printing</code> and set the kitchen printer as the default. If a slip is cancelled in the print dialog, it still counts as printed.</p>
      }
    </section>
  `,
  styles: [`.ps{max-width:42rem;margin:1rem auto;padding:0 1rem}.ps-list{padding-left:1.1rem}.ps-bad{color:var(--status-danger-ink)}.ps-error{color:var(--status-danger-ink)}.ps-actions{display:flex;gap:.5rem;margin:.5rem 0}.ps-tip{color:#555;font-size:.9rem}`],
})
export class PrintStationComponent {
  private readonly http = inject(HttpClient);
  private readonly tenant = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly auth = inject(AuthService);
  private readonly permissions = inject(PermissionService);
  private reading?: object;
  private readonly printer = inject(SLIP_PRINTER);
  private readonly pollMs = inject(PRINT_POLL_MS);
  private readonly zone = inject(NgZone);

  readonly scope = computed(() => {
    const tenantId = this.tenant.activeTenantId(), outlet = this.outlets.selected(), user = this.auth.user();
    return tenantId && outlet?.isActive && outlet.tenantId === tenantId && user && this.permissions.hasPermission('kot:read')
      ? { tenantId, outletId: outlet.id } : null;
  });
  readonly auto = signal(this.readAuto());
  readonly waiting = signal<PrintSlip[]>([]);
  readonly failed = signal<PrintSlip[]>([]);
  readonly log = signal<LogRow[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  /** Slips this browser has already put on paper but could not yet report, so a lost reply never prints them twice. */
  private printedHere = this.readPrinted();

  constructor() {
    effect(onCleanup => {
      const scope = this.scope();
      this.reading = undefined;
      this.waiting.set([]);
      if (!scope || this.pollMs <= 0) return;
      untracked(() => void this.tick());
      const timer = this.zone.runOutsideAngular(() => setInterval(() => { if (this.auto()) void this.tick(); }, this.pollMs));
      onCleanup(() => clearInterval(timer));
    });
    inject(DestroyRef).onDestroy(() => { this.reading = undefined; this.persistPrinted(); });
  }

  setAuto(on: boolean) { this.auto.set(on); try { localStorage.setItem(AUTO_STORAGE, on ? '1' : '0'); } catch { /* optional */ } if (on) void this.tick(); }

  /** Looks for waiting slips. With automatic printing on, prints them one at a time, oldest first. */
  async tick(): Promise<void> {
    const scope = this.scope();
    if (!scope || this.busy() || this.reading) return;
    this.reading = scope;
    try {
      const slips = validSlips(await firstValueFrom(this.http.get<unknown>(this.url('print-queue'), this.options(scope)).pipe(timeout(15_000))));
      if (this.scope() !== scope || this.reading !== scope) return;
      this.error.set('');
      this.waiting.set(slips);
      if (this.auto()) await this.printAll();
    } catch (e) {
      if (this.scope() !== scope || this.reading !== scope) return;
      this.error.set(e instanceof HttpErrorResponse && e.status === 403 ? 'You do not have permission to print.' : 'Cannot reach the server. Waiting slips stay safe and will print when it is back.');
    } finally {
      if (this.reading === scope) this.reading = undefined;
    }
  }

  async printAll(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      for (const slip of [...this.waiting()]) await this.handle(slip);
    } finally { this.busy.set(false); }
  }

  async printAgain(slip: PrintSlip): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try { await this.handle(slip); } finally { this.busy.set(false); }
  }

  private async handle(slip: PrintSlip): Promise<void> {
    const scope = this.scope();
    if (!scope) return;
    let outcome: 'printed' | 'failed' = 'printed';
    if (!this.printedHere.has(slip.jobId)) {
      outcome = await this.printer(slipHtml(slip)).catch(() => 'failed' as const);
      if (outcome === 'printed') { this.printedHere.add(slip.jobId); this.persistPrinted(); }
    }
    try {
      await firstValueFrom(this.http.post(this.url(`print-jobs/${encodeURIComponent(slip.jobId)}/retry`), { outcome }, this.options(scope)));
      this.waiting.update(list => list.filter(s => s.jobId !== slip.jobId));
      this.failed.update(list => list.filter(s => s.jobId !== slip.jobId));
      if (outcome === 'failed') this.failed.update(list => [...list, slip]);
      else { this.printedHere.delete(slip.jobId); this.persistPrinted(); }
      this.note(`${outcome === 'printed' ? 'Printed' : 'Did not print'}: KOT #${slip.kotNumber} · ${slip.stationName} · Table ${slip.tables || '-'}`, outcome === 'printed');
    } catch (e) {
      // The slip is on paper but the server did not hear. Keep it marked here so the next try only reports it.
      this.error.set(e instanceof HttpErrorResponse && e.status === 409
        ? 'The server says this slip was already handled.' : 'Printed, but the server could not be told yet. It will not print twice.');
      if (e instanceof HttpErrorResponse && e.status === 409) this.waiting.update(list => list.filter(s => s.jobId !== slip.jobId));
    }
  }

  private note(text: string, ok: boolean) { this.log.update(rows => [{ at: new Date(), text, ok }, ...rows].slice(0, 10)); }
  private url(path: string) { return environment.apiBaseUrl + '/tenants/current/kot/' + path; }
  private options(scope: { tenantId: string; outletId: string }) { return { headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId } }; }
  private readAuto(): boolean { try { return localStorage.getItem(AUTO_STORAGE) !== '0'; } catch { return true; } }
  private readPrinted(): Set<string> {
    try { const raw = JSON.parse(localStorage.getItem(PRINTED_STORAGE) ?? '[]') as unknown; return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []); } catch { return new Set(); }
  }
  private persistPrinted() { try { localStorage.setItem(PRINTED_STORAGE, JSON.stringify([...this.printedHere].slice(-200))); } catch { /* optional */ } }
}
