import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OrderScope } from '../../core/models/order.models';
import { CustomDish } from '../orders/order-customization';
import { TicketService } from './ticket.service';
import { deviceOrderOwner } from '../../core/auth/till.service';
import { REFUSALS, describe, isConnectionFailure, refusalCode } from './ticket-errors';
import { SendQueue } from './send-queue';
import { CancelItemBody, DiningTicket, normaliseTicket } from './ticket.models';
import {
  CART_STORAGE, Cart, CartLine, addLine, cartCount, cartKey, cartTotal, changeQuantity, emptyCart, loadCart, newId,
  removeLine, repriceLines, roundSent, saveCart, sendBody, setNotes, setOpenPrice, setOrderNote,
} from './ticket-cart';

export { CART_STORAGE };

/** idle: free to edit. sending: waiting for the server. unknown: the reply was lost, so the send may or may not have landed. */
export type SendState = 'idle' | 'sending' | 'unknown';
export type SendOutcome = 'sent' | 'queued' | 'refused' | 'unknown' | 'ignored';

export type CancelOutcome = { status: 'done' } | { status: 'refused' | 'unknown'; code: string; message: string };

const CANCEL_REFUSALS: Record<string, string> = {
  invalid_cancel: 'Check the quantity and reason, then try again.',
  approval_required: 'Cooking has started. A manager must approve: enter their mobile number or employee ID, and PIN.',
  approval_invalid: 'That number, ID or PIN is not right, or that person cannot approve cancels.',
  already_cancelled: 'This item is already cancelled. The ticket was refreshed.',
  not_cancellable: 'This item can no longer be cancelled. The ticket was refreshed.',
  operation_conflict: 'This cancel clashed with an earlier one. Close this and check the ticket.',
  session_closed: 'This table is closed.',
  bill_issued: 'The bill is already printed, so dishes cannot be cancelled. A cashier can make a bill correction or a sales return.',
  not_found: 'That item was not found. The ticket was refreshed.',
};
const CANCEL_CODES = Object.keys(CANCEL_REFUSALS);

/** The unsent items and the sent ticket for one table, on this device. */
@Injectable()
export class TicketStore {
  private readonly api = inject(TicketService);
  private readonly storage = inject(CART_STORAGE);
  private readonly queue = inject(SendQueue);
  private label = '';
  private scope: (OrderScope & { userId: string }) | null = null;
  private session = '';
  private table = '';
  private lastPrint = true;

  /** Set when the first KOT on a free table opened it, so the screen can move to the running table. */
  readonly startedSession = signal('');
  readonly cart = signal<Cart>(emptyCart());
  readonly ticket = signal<DiningTicket | null>(null);
  readonly sendState = signal<SendState>('idle');
  readonly error = signal('');
  readonly refusal = signal('');
  readonly loading = signal(false);
  /** A calm message, not an error: the send is saved on this device and will go out by itself. */
  readonly notice = signal('');
  private readonly here = signal({ session: '', table: '' });
  /** Sends saved on this device for this table, waiting for the connection or needing a decision. */
  readonly queued = computed(() => {
    const h = this.here();
    return this.queue.entries().filter(e => (h.session && e.session === h.session) || (h.table && e.table === h.table));
  });

  constructor() {
    // When a queued send reaches the kitchen, bring this screen up to date.
    effect(() => { if (this.queue.delivered()) untracked(() => this.onDelivered()); });
  }

  private onDelivered(): void {
    if (!this.scope) return;
    if (!this.queued().length) this.notice.set('');
    const landed = this.queue.landed();
    // The queued send opened this table: move to its running order, with anything typed since.
    if (!this.session && this.table && landed?.table === this.table && landed.session && this.assign({ session: landed.session }))
      this.startedSession.set(landed.session);
    if (this.session) void this.refresh();
  }

  setLabel(label: string): void { this.label = label; }

  readonly total = computed(() => cartTotal(this.cart()));
  readonly count = computed(() => cartCount(this.cart()));
  readonly locked = computed(() => this.sendState() !== 'idle');
  readonly canSend = computed(() => this.sendState() === 'idle' && this.cart().lines.length > 0);

  /** Starts on a table: brings back any items saved on this device, then loads the ticket. */
  async open(scope: OrderScope & { userId: string }, session: string): Promise<void> {
    this.scope = scope; this.session = session; this.table = ''; this.startedSession.set('');
    this.here.set({ session, table: '' }); this.notice.set(''); this.queue.attach(scope);
    this.sendState.set('idle'); this.error.set(''); this.refusal.set(''); this.ticket.set(null);
    const saved = loadCart(this.storage, this.key());
    this.cart.set(saved);
    // A saved round id means a send may have been cut off before this screen closed.
    if (saved.roundId) this.sendState.set('unknown');
    await this.refresh();
    if (this.sendState() === 'unknown' && !this.cart().roundId) this.sendState.set('idle');
  }

  /** Starts on a table that may have no session yet: nothing exists on the server until the first KOT. */
  async openTable(scope: OrderScope & { userId: string }, table: string): Promise<void> {
    this.scope = scope; this.session = ''; this.table = table; this.startedSession.set('');
    this.here.set({ session: '', table }); this.notice.set(''); this.queue.attach(scope);
    this.sendState.set('idle'); this.error.set(''); this.refusal.set(''); this.ticket.set(null);
    const saved = loadCart(this.storage, this.key());
    this.cart.set(saved);
    // A saved round id means a first send may have been cut off. Sending it again to the table is safe: the server knows the round.
    if (saved.roundId) this.sendState.set('unknown');
  }

  private key(): string { const s = this.scope!; return cartKey(s.tenantId, s.outletId, deviceOrderOwner(s.userId), this.session || (this.table ? 'table:' + this.table : 'new')); }

  /** Starts an order before anyone has said where it goes. The items wait on this device until `assign` gives them a table or a token. */
  async openNew(scope: OrderScope & { userId: string }): Promise<void> {
    await this.openTable(scope, '');
  }

  /**
   * Moves the new order's items to a running session or a free table, joining anything already waiting there.
   * An order that was started from that same table is already in its place.
   * False when that place has a send nobody has confirmed yet, so the two are not mixed.
   */
  assign(target: { session: string } | { table: string }): boolean {
    if (!this.scope || this.locked() || this.session) return false;
    if ('table' in target && this.table && target.table === this.table) return true;
    const moving = this.cart(), from = this.key(), was = this.table;
    this.session = 'session' in target ? target.session : '';
    this.table = 'table' in target ? target.table : '';
    const saved = loadCart(this.storage, this.key());
    if (saved.roundId) { this.session = ''; this.table = was; return false; }
    this.here.set({ session: this.session, table: this.table });
    const merged = moving.lines.reduce(addLine, saved);
    this.setCart({ ...merged, orderNote: merged.orderNote || moving.orderNote });
    saveCart(this.storage, from, emptyCart());
    return true;
  }
  /** Keeps dishes typed for a visit that has since closed, for the next order on its table. */
  carryTo(table: string): boolean {
    if (!this.scope || this.locked() || !this.session) return false;
    const { tenantId, outletId, userId } = this.scope;
    const key = cartKey(tenantId, outletId, deviceOrderOwner(userId), 'table:' + table);
    const waiting = loadCart(this.storage, key), cart = this.cart();
    if (waiting.roundId) return false;
    saveCart(this.storage, key, { ...cart.lines.reduce(addLine, waiting), orderNote: waiting.orderNote || cart.orderNote });
    this.setCart(emptyCart());
    return true;
  }
  /** Takes the dishes off a new order, to hold them. Null when this is not a new order, or a send is under way. */
  takeNew(): Cart | null {
    if (!this.scope || this.locked() || this.session) return null;
    const cart = this.cart();
    this.setCart(emptyCart());
    return cart;
  }
  /** Puts a held order's dishes back on the new order. */
  putNew(cart: Cart): boolean {
    if (!this.scope || this.locked() || this.session) return false;
    this.setCart({ ...cart, roundId: null });
    return true;
  }
  private setCart(next: Cart): void {
    // A refusal message belongs to the items that were refused; once staff change them it is out of date.
    if (this.sendState() === 'idle' && this.cart() !== next && this.refusal()) { this.error.set(''); this.refusal.set(''); }
    this.cart.set(next); if (this.scope) saveCart(this.storage, this.key(), next); }

  private reloading: Promise<void> | null = null;
  private reloadAgain = false;

  /**
   * Loads the ticket. Live updates often arrive in a burst (orders, kitchen, floor) right after a change, so calls made
   * while a load is running share it and cause at most one more load afterwards; the returned promise settles after
   * that last load, so callers always see the latest ticket.
   */
  refresh(): Promise<void> {
    if (this.reloading) { this.reloadAgain = true; return this.reloading; }
    const run = async () => {
      try { do { this.reloadAgain = false; await this.load(); } while (this.reloadAgain); }
      finally { this.reloading = null; }
    };
    this.reloading = run();
    return this.reloading;
  }

  private async load(): Promise<void> {
    if (!this.scope || !this.session) return;
    const scope = this.scope, session = this.session;
    this.loading.set(true);
    try {
      const ticket = await firstValueFrom(this.api.ticket(scope, session));
      if (this.session !== session) return;
      this.ticket.set(normaliseTicket(ticket));
      // The server already holds this round, so the earlier send landed even though the reply was lost.
      if (!ticket.sessionOpen && this.refusal()) { this.error.set(''); this.refusal.set(''); }
      if (roundSent(ticket, this.cart().roundId)) { this.setCart(emptyCart()); this.sendState.set('idle'); this.error.set(''); }
    } catch (e) {
      if (this.session === session) this.error.set(this.sendState() === 'unknown' ? this.error() : describe(e));
    } finally { this.loading.set(false); }
  }

  // ---- editing the unsent items (blocked while a send is in flight or unknown) ----
  add(line: CartLine): void { if (!this.locked()) this.setCart(addLine(this.cart(), line)); }
  addMany(lines: CartLine[]): void { if (!this.locked()) this.setCart(lines.reduce(addLine, this.cart())); }
  setQuantity(lineId: string, quantity: number): void { if (!this.locked()) this.setCart(changeQuantity(this.cart(), lineId, quantity)); }
  setNote(lineId: string, notes: string): void { if (!this.locked()) this.setCart(setNotes(this.cart(), lineId, notes)); }
  setOpenPrice(lineId: string, price: number, addOns = 0): void { if (!this.locked()) this.setCart(setOpenPrice(this.cart(), lineId, price, addOns)); }
  setOrderNote(note: string): void { if (!this.locked()) this.setCart(setOrderNote(this.cart(), note)); }
  /** Follows the menu's current prices. A refusal message stays, because staff have not changed anything yet. */
  reprice(dishes: readonly CustomDish[]): void {
    const next = this.locked() ? this.cart() : repriceLines(this.cart(), dishes);
    if (next === this.cart()) return;
    this.cart.set(next);
    if (this.scope) saveCart(this.storage, this.key(), next);
  }
  remove(lineId: string): void { if (!this.locked()) this.setCart(removeLine(this.cart(), lineId)); }
  clear(): void { if (!this.locked()) this.setCart(emptyCart()); }

  /** Sends the unsent items as one round. `print` is false for KOT, true for KOT & Print. */
  async send(print: boolean): Promise<SendOutcome> {
    if (!this.scope || !this.canSend() || (!this.session && !this.table)) return 'ignored';
    this.lastPrint = print;
    const roundId = this.cart().roundId ?? newId();
    this.setCart({ ...this.cart(), roundId });
    return this.post(roundId, print);
  }

  /** After a lost reply: asks the server first, and resends the same round only if it never arrived. */
  async retry(): Promise<SendOutcome> {
    const roundId = this.cart().roundId;
    if (!this.scope || this.sendState() !== 'unknown' || !roundId) return 'ignored';
    if (!this.session) return this.post(roundId, this.lastPrint);
    await this.refresh();
    if (this.sendState() === 'idle') return 'sent';
    return this.post(roundId, this.lastPrint);
  }

  /** Gives up waiting on an unknown send: the items stay in the cart under a new round id. Only use after checking the ticket. */
  discardUnknown(): void {
    if (this.sendState() !== 'unknown') return;
    this.setCart({ ...this.cart(), roundId: null }); this.sendState.set('idle'); this.error.set('');
  }

  /**
   * Cancels some or all of one sent item. The caller keeps `body.operationId` while a cancel is unresolved, so a retry
   * after a lost reply is recognised by the server and never cancels twice.
   */
  async cancelItem(itemId: string, body: CancelItemBody): Promise<CancelOutcome> {
    if (!this.scope) return { status: 'refused', code: '', message: 'Open a table first.' };
    const session = this.session;
    try {
      const res = await firstValueFrom(this.api.cancelItem(this.scope, itemId, body));
      if (this.session === session) this.ticket.set(normaliseTicket(res.body!.ticket));
      return { status: 'done' };
    } catch (e) {
      const code = cancelCode(e);
      if (code || (e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500)) {
        if (code === 'already_cancelled' || code === 'not_cancellable' || code === 'bill_issued' || code === 'session_closed') await this.refresh();
        return { status: 'refused', code, message: CANCEL_REFUSALS[code] ?? describe(e) };
      }
      return { status: 'unknown', code: '', message: 'No answer from the server. The cancel may or may not have gone through. Tap Check and retry; it will not cancel twice.' };
    }
  }

  /** Changes the guest count of the running table. */
  async setGuests(guests: number): Promise<boolean> {
    if (!this.scope || !this.session) return false;
    try {
      const ticket = await firstValueFrom(this.api.setGuests(this.scope, this.session, guests));
      this.ticket.set(normaliseTicket(ticket));
      return true;
    } catch (e) { this.error.set(describe(e)); return false; }
  }

  /** Names, changes or clears the waiter on the running table. */
  async setWaiter(memberId: string | null): Promise<boolean> {
    if (!this.scope || !this.session) return false;
    try {
      const ticket = await firstValueFrom(this.api.setWaiter(this.scope, this.session, memberId));
      this.ticket.set(normaliseTicket(ticket));
      return true;
    } catch (e) { this.error.set(describe(e)); return false; }
  }

  readonly sendingOlder = signal<string | null>(null);
  /** Sends an older round that was never sent from the previous screens. Safe to tap again: an already-sent round just refreshes. */
  async sendOlder(orderId: string, print: boolean): Promise<boolean> {
    if (!this.scope || this.sendingOlder() || this.locked()) return false;
    const session = this.session;
    this.sendingOlder.set(orderId); this.error.set('');
    try {
      const res = await firstValueFrom(this.api.sendDraft(this.scope, session, orderId, print));
      if (this.session === session) this.ticket.set(normaliseTicket(res.body!.ticket));
      return true;
    } catch (e) {
      this.error.set(describe(e));
      if (e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500) await this.refresh();
      return false;
    } finally { this.sendingOlder.set(null); }
  }

  private readonly reprintIds = new Map<string, string>();
  /**
   * Queues another slip for a kitchen ticket. The reprint id is kept until the server answers, so tapping again after a lost
   * reply never queues a second slip.
   */
  async reprint(kitchenTicketId: string): Promise<boolean> {
    if (!this.scope) return false;
    const operationId = this.reprintIds.get(kitchenTicketId) ?? newId();
    this.reprintIds.set(kitchenTicketId, operationId);
    try {
      const res = await firstValueFrom(this.api.reprint(this.scope, kitchenTicketId, operationId));
      this.reprintIds.delete(kitchenTicketId);
      this.ticket.set(normaliseTicket(res.body!.ticket));
      return true;
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500) this.reprintIds.delete(kitchenTicketId);
      this.error.set(e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500
        ? describe(e) : 'No answer from the server. Tap Reprint again; it will not print twice.');
      return false;
    }
  }

  /** Saves the items as a queued send and frees the cart, so the next round can be taken while the signal is down. */
  private park(roundId: string, print: boolean): SendOutcome {
    this.queue.enqueue({ id: roundId, session: this.session, table: this.table, label: this.label, cart: { ...this.cart(), roundId }, print });
    this.setCart(emptyCart());
    this.sendState.set('idle'); this.error.set('');
    this.notice.set('No connection. These items are saved on this device and will be sent to the kitchen by themselves when it is back. Nothing has reached the kitchen yet.');
    void this.queue.flush();
    return 'queued';
  }

  /** Puts the items of a refused queued send back in the cart for this table, so they can be fixed and sent again. */
  putBack(id: string): boolean {
    if (this.locked()) return false;
    const entry = this.queued().find(e => e.id === id && e.status === 'needs_attention');
    if (!entry || !this.queue.takeBack(id)) return false;
    this.setCart(entry.cart.lines.reduce(addLine, this.cart()));
    return true;
  }

  private async post(roundId: string, print: boolean): Promise<SendOutcome> {
    const scope = this.scope!, session = this.session, table = this.table;
    this.sendState.set('sending'); this.error.set(''); this.refusal.set(''); this.notice.set('');
    // With no connection there is nothing to wait for: save it now. It goes out by itself when the signal is back.
    if (!this.queue.online()) return this.park(roundId, print);
    try {
      const body = sendBody(this.cart(), roundId, print);
      const res = await firstValueFrom(session ? this.api.sendRound(scope, session, body) : this.api.sendRoundToTable(scope, table, body));
      if (this.session !== session || this.table !== table) return 'ignored';
      const ticket = normaliseTicket(res.body!.ticket);
      this.ticket.set(ticket);
      this.setCart(emptyCart());
      // The first KOT opened the table: from here on this screen belongs to the running table.
      if (!session) { this.session = ticket.sessionId; this.here.set({ session: ticket.sessionId, table }); this.startedSession.set(ticket.sessionId); }
      this.sendState.set('idle');
      return 'sent';
    } catch (e) {
      if (this.session !== session || this.table !== table) return 'ignored';
      // No answer: the send may or may not have landed. Keep it under the same round id and let the queue repeat it safely.
      if (isConnectionFailure(e)) return this.park(roundId, print);
      const code = refusalCode(e);
      if (code) {
        this.refusal.set(code); this.error.set(REFUSALS[code] ?? describe(e));
        this.setCart({ ...this.cart(), roundId: null });
        this.sendState.set('idle');
        await this.refresh();
        return 'refused';
      }
      if (e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500) {
        this.error.set(describe(e)); this.setCart({ ...this.cart(), roundId: null }); this.sendState.set('idle');
        return 'refused';
      }
      this.error.set('No answer from the server. The items may or may not have been sent. Tap Check and retry; nothing will be sent twice.');
      this.sendState.set('unknown');
      return 'unknown';
    }
  }
}

function cancelCode(e: unknown): string {
  const code = e instanceof HttpErrorResponse ? (e.error as { code?: unknown } | null)?.code : null;
  return typeof code === 'string' && CANCEL_CODES.includes(code) ? code : '';
}
