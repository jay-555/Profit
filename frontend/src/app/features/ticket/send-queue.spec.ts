import { HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Observable, of, throwError } from 'rxjs';
import { CustomDish } from '../orders/order-customization';
import { QueuedSend, SendQueue, queueKey } from './send-queue';
import { CART_STORAGE, Cart, lineFor } from './ticket-cart';
import { SendRoundResponse } from './ticket.models';
import { TicketService } from './ticket.service';

const scope = { tenantId: 't', outletId: 'o', userId: 'u' };
const dish = { id: 'd1', name: 'Dal Tadka', categoryId: 'c', price: 100, available: true, variants: [], groups: [] } as unknown as CustomDish;
const cart = (roundId: string): Cart => ({ lines: [lineFor(dish, null, [], 2)], roundId });
const entry = (id: string, extra: Partial<QueuedSend> = {}) =>
  ({ id, session: 's1', table: '', label: 'T4', cart: cart(id), print: true, ...extra });
const ok = (): Observable<HttpResponse<SendRoundResponse>> => of(new HttpResponse({ status: 201, body: { replayed: false, ticket: { sessionId: 's1' } as never } }));
const fail = (status: number, code?: string) => throwError(() => new HttpErrorResponse({ status, error: code ? { code } : null }));

describe('Send queue', () => {
  let api: jasmine.SpyObj<TicketService>;
  let queue: SendQueue;
  let data: Map<string, string>;
  const storage = () => ({ getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) });

  function make() {
    TestBed.resetTestingModule();
    api = jasmine.createSpyObj<TicketService>('TicketService', ['sendRound', 'sendRoundToTable']);
    TestBed.configureTestingModule({ providers: [{ provide: TicketService, useValue: api }, { provide: CART_STORAGE, useValue: storage() }] });
    queue = TestBed.inject(SendQueue);
    queue.attach(scope);
  }
  beforeEach(() => { data = new Map(); make(); });
  afterEach(() => queue.stop());

  it('keeps a saved send across a reload and does not duplicate a round', () => {
    queue.enqueue(entry('r1')); queue.enqueue(entry('r1'));
    expect(queue.entries().length).toBe(1);
    queue.stop(); make();
    expect(queue.entries().map(e => e.id)).toEqual(['r1']);
    expect(queue.waiting().length).toBe(1);
  });

  it('sends waiting items in the order they were taken, each under its own round id', async () => {
    api.sendRound.and.returnValue(ok());
    queue.enqueue(entry('r1')); queue.enqueue(entry('r2'));
    await queue.flush();
    expect(api.sendRound.calls.allArgs().map(a => a[2].roundId)).toEqual(['r1', 'r2']);
    expect(queue.entries()).toEqual([]);
    expect(queue.delivered()).toBe(2);
    expect(data.has(queueKey(scope))).toBeFalse();
  });

  it('sends the first KOT on a free table to the table', async () => {
    api.sendRoundToTable.and.returnValue(ok());
    queue.enqueue(entry('r1', { session: '', table: 'tbl' }));
    await queue.flush();
    expect(api.sendRoundToTable).toHaveBeenCalledTimes(1);
    expect(api.sendRoundToTable.calls.mostRecent().args[1]).toBe('tbl');
    expect(api.sendRound).not.toHaveBeenCalled();
  });

  it('keeps everything and stops at the first lost connection', async () => {
    api.sendRound.and.returnValues(fail(0), ok(), ok());
    queue.enqueue(entry('r1')); queue.enqueue(entry('r2'));
    await queue.flush();
    expect(api.sendRound).toHaveBeenCalledTimes(1);
    expect(queue.waiting().map(e => e.id)).toEqual(['r1', 'r2']);
    await queue.flush();
    expect(queue.entries()).toEqual([]);
  });

  it('keeps a refused send with a clear reason and carries on with the next one', async () => {
    api.sendRound.and.returnValues(fail(409, 'price_changed'), ok());
    queue.enqueue(entry('r1')); queue.enqueue(entry('r2'));
    await queue.flush();
    expect(queue.needsAttention().map(e => e.id)).toEqual(['r1']);
    expect(queue.needsAttention()[0].message).toContain('price changed');
    expect(queue.needsAttention()[0].cart.lines[0].name).toBe('Dal Tadka');
    expect(queue.entries().map(e => e.id)).toEqual(['r1']);
  });

  it('explains a table that was closed or billed while the device was offline', async () => {
    api.sendRound.and.returnValues(fail(409, 'session_closed'), fail(409, 'bill_issued'));
    queue.enqueue(entry('r1')); queue.enqueue(entry('r2'));
    await queue.flush();
    expect(queue.needsAttention().map(e => e.message)).toEqual([
      jasmine.stringContaining('closed'), jasmine.stringContaining('bill is already printed')]);
  });

  it('does not send a refused send again until staff ask, and gives the items back on request', async () => {
    api.sendRound.and.returnValue(fail(409, 'item_unavailable'));
    queue.enqueue(entry('r1'));
    await queue.flush(); await queue.flush();
    expect(api.sendRound).toHaveBeenCalledTimes(1);
    const back = queue.takeBack('r1');
    expect(back?.cart.lines[0].quantity).toBe(2);
    expect(queue.entries()).toEqual([]);
    expect(queue.takeBack('r1')).toBeNull();
  });

  it('lets staff try a refused send again, and discard one', async () => {
    api.sendRound.and.returnValues(fail(409, 'item_unavailable'), fail(0), ok());
    queue.enqueue(entry('r1')); queue.enqueue(entry('r2'));
    await queue.flush();
    expect(queue.needsAttention().length).toBe(1);
    expect(queue.waiting().map(e => e.id)).toEqual(['r2']);
    queue.discard('r2');
    queue.retryNow('r1');
    await queue.flush();
    expect(queue.entries()).toEqual([]);
  });

  it('keeps the send and asks staff to sign in again when the login has ended', async () => {
    api.sendRound.and.returnValue(fail(401));
    queue.enqueue(entry('r1'));
    await queue.flush();
    expect(queue.signInNeeded()).toBeTrue();
    expect(queue.waiting().length).toBe(1);
  });

  it('does not try while the browser says it is offline', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    try {
      queue.enqueue(entry('r1'));
      await queue.flush();
      expect(api.sendRound).not.toHaveBeenCalled();
    } finally { delete (navigator as unknown as Record<string, unknown>)['onLine']; }
  });

  it('ignores damaged or foreign saved data', () => {
    queue.stop();
    data.set(queueKey(scope), JSON.stringify([{ id: 'x' }, { ...entry('ok'), queuedAt: '2026-12-20T10:00:00Z', status: 'waiting', message: '' }, 'junk']));
    make();
    expect(queue.entries().map(e => e.id)).toEqual(['ok']);
    queue.stop();
    data.set(queueKey(scope), '{not json');
    make();
    expect(queue.entries()).toEqual([]);
  });

  it('keeps one login\'s queue away from another', () => {
    queue.enqueue(entry('r1'));
    queue.attach({ ...scope, userId: 'other' });
    expect(queue.entries()).toEqual([]);
    queue.attach(scope);
    expect(queue.entries().map(e => e.id)).toEqual(['r1']);
  });
});
