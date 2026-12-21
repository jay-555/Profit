import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { QueuedSend, SendQueue } from './send-queue';

/** What staff see for sends saved on this device: what is waiting, what is going out, and what the server refused. */
@Component({
  selector: 'app-send-queue-list',
  standalone: true,
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (entries().length) {
      <section class="sq" aria-label="Sends saved on this device" role="status">
        <h2 class="sq-title">{{ waitingCount() ? 'Waiting to send' : 'Needs your attention' }}</h2>
        @if (!online()) { <p class="sq-offline">No connection. Nothing is lost. These go to the kitchen by themselves when it is back.</p> }
        @if (signInNeeded()) { <p class="sq-offline" role="alert">Sign in again so the saved orders can be sent.</p> }
        <ul>
          @for (e of entries(); track e.id) {
            <li class="sq-item" [attr.data-status]="e.status">
              <div class="sq-head">
                <strong>{{ e.label || 'Table' }}</strong>
                <span class="sq-time">saved {{ e.queuedAt | date:'shortTime' }}</span>
                <span class="sq-state">
                  @if (e.status === 'needs_attention') { Not sent }
                  @else if (sendingId() === e.id) { Sending… }
                  @else { Waiting }
                </span>
              </div>
              <p class="sq-lines">{{ summary(e) }}</p>
              @if (e.status === 'needs_attention') {
                <p class="sq-why" role="alert">{{ e.message }}</p>
                <div class="sq-actions">
                  <button type="button" (click)="retry.emit(e.id)">Try again</button>
                  @if (canPutBack()) { <button type="button" (click)="putBack.emit(e.id)">Put back in cart</button> }
                  <button type="button" class="sq-danger" (click)="discard.emit(e.id)">Discard</button>
                </div>
              }
            </li>
          }
        </ul>
        @if (waitingCount()) { <button type="button" class="sq-now" (click)="sendNow.emit()">Send now</button> }
      </section>
    }
  `,
  styles: [`
    .sq { border: 1px solid var(--status-warning-border); background: var(--status-warning-bg); border-radius: 10px; padding: .75rem 1rem; margin: .5rem 0; }
    .sq-title { margin: 0 0 .35rem; font-size: 1rem; }
    .sq-offline { margin: 0 0 .5rem; color: var(--status-warning-ink); }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: .5rem; }
    .sq-item { background: #fff; border-radius: 8px; padding: .5rem .75rem; border: 1px solid var(--status-warning-border); }
    .sq-item[data-status='needs_attention'] { border-color: var(--status-danger-dot); }
    .sq-head { display: flex; gap: .6rem; align-items: baseline; flex-wrap: wrap; }
    .sq-time { color: #666; font-size: .85rem; }
    .sq-state { margin-left: auto; font-weight: 600; }
    .sq-lines { margin: .25rem 0 0; }
    .sq-why { margin: .35rem 0 0; color: var(--status-danger-ink); }
    .sq-actions { display: flex; gap: .5rem; flex-wrap: wrap; margin-top: .5rem; }
    .sq-danger { color: var(--status-danger-ink); }
    .sq-now { margin-top: .5rem; }
  `],
})
export class SendQueueListComponent {
  readonly entries = input.required<readonly QueuedSend[]>();
  readonly sendingId = input<string | null>(null);
  readonly online = input(true);
  readonly signInNeeded = input(false);
  readonly canPutBack = input(false);
  readonly sendNow = output<void>();
  readonly retry = output<string>();
  readonly putBack = output<string>();
  readonly discard = output<string>();
  readonly waitingCount = computed(() => this.entries().filter(e => e.status === 'waiting').length);
  summary(e: QueuedSend): string { return e.cart.lines.map(l => `${l.quantity} × ${l.name}`).join(', '); }
}

/** The same list on the floor, for every table at once, so a waiter on another screen still sees what is waiting. */
@Component({
  selector: 'app-send-queue-floor',
  standalone: true,
  imports: [SendQueueListComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-send-queue-list [entries]="queue.entries()" [sendingId]="queue.sendingId()" [signInNeeded]="queue.signInNeeded()"
      [online]="queue.connected()" (sendNow)="queue.flush()" (retry)="queue.retryNow($event)" (discard)="queue.discard($event)" />
  `,
})
export class SendQueueFloorComponent {
  readonly queue = inject(SendQueue);
  private readonly tenant = inject(TenantService);
  private readonly outlets = inject(OutletSelectionService);
  private readonly auth = inject(AuthService);
  constructor() {
    effect(() => {
      const t = this.tenant.activeTenant(), o = this.outlets.selected(), u = this.auth.user();
      if (t && o?.isActive && o.tenantId === t.tenantId && u) this.queue.attach({ tenantId: t.tenantId, outletId: o.id, userId: u.id });
    });
  }
}
