import { CurrencyPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SessionDeskComponent } from '../billing/session-desk.component';
import { DeskScope, revision, uuid } from '../billing/session-billing';

interface DeskEstimate {
  sessionId: string;
  revision: string;
  confirmedPayableMinor: number | null;
}

@Component({
  selector: 'app-pos-session-billing',
  standalone: true,
  imports: [CurrencyPipe, SessionDeskComponent],
  template: `
    <section class="pos-session-billing" aria-label="Session checkout">
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (!ready()) {
        @if (!kitchenReady()) {
          <p role="status">Checkout waits until all kitchen tickets are verified as served.</p>
        } @else if (!canCheckout()) {
          <p role="status">Ask a cashier to issue and settle this bill.</p>
        } @else {
          @if (estimate(); as row) {
            <p>Confirmed payable
              <strong>{{ (row.confirmedPayableMinor ?? 0) / 100 | currency:'INR' }}</strong>
            </p>
          }
          <button type="button" class="book-primary" [disabled]="busy() || disabled() || !estimate()" (click)="requestBill()">
            Request bill
          </button>
        }
      } @else {
        <app-session-desk [scope]="scope()" [sessionId]="sessionId()" [autoLoad]="true" />
      }
    </section>
  `,
  styles: [`
    :host, .pos-session-billing { display: grid; gap: 12px; min-width: 0; }
    button { min-height: 44px; }
  `]
})
export class PosSessionBillingComponent {
  readonly scope = input.required<DeskScope>();
  readonly sessionId = input.required<string>();
  readonly canCheckout = input(false);
  readonly kitchenReady = input(false);
  readonly disabled = input(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly ready = signal(false);
  readonly estimate = signal<DeskEstimate | null>(null);
  private readonly http = inject(HttpClient);
  private generation = 0;

  constructor() {
    effect(() => {
      const scope = this.scope();
      const session = this.sessionId();
      const checkout = this.canCheckout();
      untracked(() => void this.refresh(scope, session, checkout));
    });
  }

  private headers() {
    const scope = this.scope();
    return { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId };
  }

  private async refresh(scope: DeskScope, session: string, checkout: boolean) {
    const seq = ++this.generation;
    this.error.set('');
    this.ready.set(false);
    this.estimate.set(null);
    if (!checkout || !uuid.test(session)) return;
    try {
      const page = await firstValueFrom(this.http.get<{ items: { request: { sessionId: string } }[] }>(
        environment.apiBaseUrl + '/tenants/current/billing/bill-requests?sessionId=' + encodeURIComponent(session),
        { headers: this.headers() }
      ).pipe(timeout(15000)));
      if (seq !== this.generation) return;
      if (page.items?.some(row => row.request.sessionId === session)) {
        this.ready.set(true);
        return;
      }
      const estimate = await firstValueFrom(this.http.get<DeskEstimate>(
        environment.apiBaseUrl + '/tenants/current/billing/sessions/' + encodeURIComponent(session) + '/estimate',
        { headers: this.headers() }
      ).pipe(timeout(15000)));
      if (seq !== this.generation) return;
      if (estimate.sessionId !== session || !revision.test(estimate.revision)) throw new Error('Invalid estimate');
      this.estimate.set(estimate);
    } catch (error) {
      if (seq !== this.generation) return;
      this.error.set(error instanceof HttpErrorResponse && error.status === 403
        ? 'Ask a cashier to issue and settle this bill.'
        : 'Session bill status could not be verified. Refresh and retry.');
    }
  }

  async requestBill() {
    const estimate = this.estimate();
    const session = this.sessionId();
    if (!estimate || this.busy() || this.disabled() || !this.canCheckout() || !this.kitchenReady()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const expectedRevision = estimate.revision.toUpperCase();
      const receipt = await firstValueFrom(this.http.post<{ sessionId: string; revision: string; requestId: string }>(
        environment.apiBaseUrl + '/tenants/current/billing/sessions/' + encodeURIComponent(session) + '/bill-request',
        { operationId: crypto.randomUUID(), expectedRevision },
        { headers: this.headers() }
      ).pipe(timeout(15000)));
      if (receipt.sessionId !== session || !uuid.test(receipt.requestId)) throw new Error('Invalid request');
      this.ready.set(true);
    } catch (error) {
      this.error.set(error instanceof HttpErrorResponse && error.status === 409
        ? 'The visit changed. Refresh billing and request the bill again.'
        : 'The bill request could not be verified. Refresh and retry.');
    } finally {
      this.busy.set(false);
    }
  }
}
