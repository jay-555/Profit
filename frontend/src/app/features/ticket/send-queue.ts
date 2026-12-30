import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, Injector, NgZone, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OrderScope } from '../../core/models/order.models';
import { CART_STORAGE, Cart, CartStorage, MAX_LINES, loadCartFromJson, sendBody } from './ticket-cart';
import { REFUSALS, describe, isConnectionFailure, refusalCode } from './ticket-errors';
import { TicketService } from './ticket.service';
import { deviceOrderOwner } from '../../core/auth/till.service';

export interface QueueScope extends OrderScope { userId: string; }

/**
 * A kitchen send that is saved on this device because the connection was down. It keeps the same round id it was
 * first sent under, so the server treats a second delivery of it as the same send and never makes a second KOT.
 */
export interface QueuedSend {
  /** The round id. One queued send per round id. */
  id: string;
  /** The running table's session, or '' when the first KOT on a free table is waiting to open it. */
  session: string;
  table: string;
  label: string;
  cart: Cart;
  print: boolean;
  queuedAt: string;
  /** waiting: will be sent by itself. needs_attention: the server refused it; staff must decide. */
  status: 'waiting' | 'needs_attention';
  message: string;
}

export const queueKey = (s: QueueScope) => `bd.sendqueue.v1.${s.tenantId}.${s.outletId}.${deviceOrderOwner(s.userId)}`;
const MAX_QUEUED = 50;
const RETRY_MS = 10_000;

/** Returns the saved queue, or an empty one. Anything that does not look right is dropped, never sent. */
export function loadQueue(storage: CartStorage, key: string): QueuedSend[] {
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isQueued).slice(0, MAX_QUEUED);
  } catch { return []; }
}
function isQueued(e: unknown): e is QueuedSend {
  const x = e as QueuedSend;
  if (!x || typeof x.id !== 'string' || !x.id || typeof x.session !== 'string' || typeof x.table !== 'string' ||
    typeof x.label !== 'string' || typeof x.print !== 'boolean' || typeof x.queuedAt !== 'string' ||
    (x.status !== 'waiting' && x.status !== 'needs_attention') || typeof x.message !== 'string') return false;
  if (!x.session && !x.table) return false;
  const cart = loadCartFromJson(JSON.stringify(x.cart));
  return cart.lines.length > 0 && cart.lines.length <= MAX_LINES;
}

/** The sends waiting on this device. They go out one at a time, in the order they were taken. */
@Injectable({ providedIn: 'root' })
export class SendQueue {
  private readonly injector = inject(Injector);
  private readonly zone = inject(NgZone);
  /** Looked up only when a send goes out, so screens that merely show the queue need no HTTP set-up. */
  private get api(): TicketService { return this.injector.get(TicketService); }
  private readonly storage = inject(CART_STORAGE);
  private scope: QueueScope | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listening = false;

  readonly entries = signal<QueuedSend[]>([]);
  readonly waiting = computed(() => this.entries().filter(e => e.status === 'waiting'));
  readonly needsAttention = computed(() => this.entries().filter(e => e.status === 'needs_attention'));
  /** The round id being sent right now, if any. */
  readonly sendingId = signal<string | null>(null);
  /** Goes up by one each time a queued send reaches the kitchen, so open screens know to refresh. */
  readonly delivered = signal(0);
  /** Where the last queued send landed. The first KOT on a free table opens it, so the screen can follow. */
  readonly landed = signal<{ table: string; session: string } | null>(null);
  /** Set when the server said the login has ended, so staff know why nothing is going out. */
  readonly signInNeeded = signal(false);
  /** What the browser says about the connection, as a signal so screens redraw when it changes. */
  readonly connected = signal(typeof navigator === 'undefined' || navigator.onLine !== false);

  online(): boolean { return typeof navigator === 'undefined' || navigator.onLine !== false; }

  /** Starts watching the queue for this login and outlet, and sends anything that is waiting. */
  attach(scope: QueueScope): void {
    const same = this.scope && queueKey(this.scope) === queueKey(scope);
    this.scope = scope;
    if (!same) { this.signInNeeded.set(false); this.entries.set(loadQueue(this.storage, queueKey(scope))); }
    this.watch();
    void this.flush();
  }

  private watch(): void {
    if (!this.listening && typeof window !== 'undefined') {
      this.listening = true;
      window.addEventListener('online', () => { this.connected.set(true); void this.flush(); });
      window.addEventListener('offline', () => this.connected.set(false));
    }
    // A repeating timer would keep the app from ever looking idle, so it runs outside Angular's zone.
    if (!this.timer) this.timer = this.zone.runOutsideAngular(() => setInterval(() => { if (this.waiting().length) void this.flush(); }, RETRY_MS));
  }

  /** Stops the retry timer. Used by tests and when the app shuts down. */
  stop(): void { if (this.timer) { clearInterval(this.timer); this.timer = null; } }

  private save(next: QueuedSend[]): void {
    this.entries.set(next);
    if (!this.scope) return;
    try {
      if (!next.length) this.storage.removeItem(queueKey(this.scope)); else this.storage.setItem(queueKey(this.scope), JSON.stringify(next));
    } catch { /* Storage can be full or blocked; the queue still works in memory. */ }
  }

  /** Saves a send for later. Saving the same round twice keeps one copy. */
  enqueue(entry: Omit<QueuedSend, 'status' | 'message' | 'queuedAt'> & { queuedAt?: string }): void {
    if (this.entries().some(e => e.id === entry.id)) return;
    this.save([...this.entries(), { ...entry, queuedAt: entry.queuedAt ?? new Date().toISOString(), status: 'waiting', message: '' }]);
  }

  /** Gives up on a queued send. Only staff do this, after seeing what was in it. */
  discard(id: string): void { this.save(this.entries().filter(e => e.id !== id)); }

  /** Takes a refused send out of the queue and hands its items back, so nothing typed is lost. */
  takeBack(id: string): QueuedSend | null {
    const found = this.entries().find(e => e.id === id && e.status === 'needs_attention');
    if (!found) return null;
    this.save(this.entries().filter(e => e.id !== id));
    return found;
  }

  /** Staff chose to try a refused send again, for example after fixing the menu. */
  retryNow(id: string): void {
    this.save(this.entries().map(e => e.id === id ? { ...e, status: 'waiting', message: '' } : e));
    void this.flush();
  }

  private flushing = false;
  /** Sends the waiting entries one by one. Stops at the first connection problem and keeps everything not yet sent. */
  async flush(): Promise<void> {
    const scope = this.scope;
    if (!scope || this.flushing || !this.online()) return;
    this.flushing = true;
    try {
      for (const entry of this.waiting()) {
        if (!this.entries().some(e => e.id === entry.id)) continue;
        this.sendingId.set(entry.id);
        try {
          const body = sendBody(entry.cart, entry.id, entry.print);
          const res = await firstValueFrom(entry.session ? this.api.sendRound(scope, entry.session, body) : this.api.sendRoundToTable(scope, entry.table, body));
          this.save(this.entries().filter(e => e.id !== entry.id));
          this.signInNeeded.set(false);
          this.landed.set({ table: entry.table, session: res.body?.ticket?.sessionId ?? entry.session });
          this.delivered.update(n => n + 1);
        } catch (e) {
          if (e instanceof HttpErrorResponse && e.status === 401) { this.signInNeeded.set(true); break; }
          if (isConnectionFailure(e) || !(e instanceof HttpErrorResponse)) break;
          // Anything else is the server saying no. Keep the items, say why, and carry on with the next send.
          const code = refusalCode(e);
          this.save(this.entries().map(x => x.id === entry.id ? { ...x, status: 'needs_attention', message: code ? REFUSALS[code] : describe(e) } : x));
        }
      }
    } finally { this.sendingId.set(null); this.flushing = false; }
  }
}
