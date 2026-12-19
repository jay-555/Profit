import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorInfo } from '../../core/http/error.interceptor';

interface PrintJob { id: string; ticketId: string; status: string; attempt: number; operationId: string; }

@Component({
  selector: 'app-kot-reprint',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
<div class="book-actions" aria-label="Ticket reprint">
  @if (error()) { <p role="alert">{{ error() }}</p> }
  @if (job(); as printed) {
    <p role="status">{{ printed.status === 'failed' ? 'Printer failed. Retry this same ticket.' : 'Printed' }} · attempt {{ printed.attempt }}</p>
  }
  <button type="button" [disabled]="busy()" (click)="print(false)">Reprint ticket</button>
  <button type="button" [disabled]="busy()" (click)="print(false, true)">Simulate printer failure</button>
  @if (job()?.status === 'failed') {
    <button type="button" [disabled]="busy()" (click)="print(true)">Retry failed print</button>
  }
</div>`
})
export class KotReprintComponent {
  readonly ticketId = input.required<string>();
  readonly tenantId = input.required<string>();
  readonly outletId = input.required<string>();
  private readonly http = inject(HttpClient);
  readonly job = signal<PrintJob | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  private operationId: string = crypto.randomUUID();

  async print(retry: boolean, fail = false) {
    this.busy.set(true);
    this.error.set('');
    const headers = { 'X-Tenant-Id': this.tenantId(), 'X-Outlet-Id': this.outletId() };
    const outcome = fail ? 'failed' : 'printed';
    try {
      const current = this.job();
      const job = retry && current
        ? await firstValueFrom(this.http.post<PrintJob>(`${environment.apiBaseUrl}/tenants/current/kot/print-jobs/${current.id}/retry`, { outcome }, { headers }).pipe(timeout(15000)))
        : await firstValueFrom(this.http.post<PrintJob>(`${environment.apiBaseUrl}/tenants/current/kot/tickets/${this.ticketId()}/print`, { operationId: this.operationId, outcome }, { headers }).pipe(timeout(15000)));
      this.job.set(job);
      if (!retry) this.operationId = job.operationId || this.operationId;
    } catch (e) {
      this.error.set(extractApiErrorInfo(e).status === 0
        ? 'Print outcome unknown. Retry the same ticket; do not send another KOT.'
        : extractApiErrorInfo(e).message);
    } finally { this.busy.set(false); }
  }
}
