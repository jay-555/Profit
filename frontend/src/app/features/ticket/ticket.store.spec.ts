import { TILL_KEY, deviceOrderOwner } from '../../core/auth/till.service';
import { HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import { CustomDish } from '../orders/order-customization';
import { lineFor } from './ticket-cart';
import { DiningTicket, SendRoundResponse } from './ticket.models';
import { CART_STORAGE, TicketStore } from './ticket.store';
import { SendQueue } from './send-queue';
import { TicketService } from './ticket.service';

const scope = { tenantId: 't', outletId: 'o', userId: 'u' };
const dish = { id: 'd1', name: 'Dal', categoryId: 'c', price: 100, available: true, variants: [], groups: [] } as unknown as CustomDish;
const ticket = (roundIds: string[] = []): DiningTicket => ({
  sessionId: 's', sessionOpen: true, billIssued: false, ticketVersion: roundIds.length, subtotal: roundIds.length * 100, unsentDraftCount: 0,
  rounds: roundIds.map((id, i) => ({ orderId: id, kotNumber: i + 1, status: 'confirmed', sentBy: 'u', sentAt: null, lines: [], kitchenTickets: [], cancellations: [], prints: [] })),
});
const reply = (t: DiningTicket, status = 201): Observable<HttpResponse<SendRoundResponse>> =>
  of(new HttpResponse({ status, body: { replayed: status === 200, ticket: t } }));
const refusal = (code: string, status = 409) => throwError(() => new HttpErrorResponse({ status, error: { code } }));

describe('Table ticket store', () => {
  let api: jasmine.SpyObj<TicketService>;
  let store: TicketStore;
  let data: Map<string, string>;

  beforeEach(() => {
    data = new Map();
    api = jasmine.createSpyObj<TicketService>('TicketService', ['ticket', 'sendRound', 'sendRoundToTable', 'setGuests']);
    api.ticket.and.returnValue(of(ticket()));
    TestBed.configureTestingModule({ providers: [TicketStore, { provide: TicketService, useValue: api },
      { provide: CART_STORAGE, useValue: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) } }] });
    store = TestBed.inject(TicketStore);
  });
  const start = async () => { await store.open(scope, 's'); store.add(lineFor(dish, null, [])); };

  it('shares a ticket load with live updates that arrive while it runs, then loads once more', async () => {
    await store.open(scope, 's');
    api.ticket.calls.reset();
    const pending: Subject<DiningTicket>[] = [];
    api.ticket.and.callFake(() => { const s = new Subject<DiningTicket>(); pending.push(s); return s; });
    const burst = [store.refresh(), store.refresh(), store.refresh(), store.refresh()];
    expect(api.ticket).toHaveBeenCalledTimes(1);
    pending[0].next(ticket()); pending[0].complete();
    await Promise.resolve(); await Promise.resolve();
    expect(api.ticket).toHaveBeenCalledTimes(2);
    pending[1].next(ticket(['r'])); pending[1].complete();
    await Promise.all(burst);
    // Every caller waited for the last load, so all of them see the newest ticket.
    expect(store.ticket()?.rounds.length).toBe(1);
    expect(api.ticket).toHaveBeenCalledTimes(2);
    api.ticket.and.returnValue(of(ticket(['r', 'q'])));
    await store.refresh();
    expect(api.ticket).toHaveBeenCalledTimes(3);
    expect(store.ticket()?.rounds.length).toBe(2);
  });

  it('holds a new order until it is given a table, then moves the items there', async () => {
    await store.openNew(scope);
    store.add(lineFor(dish, null, []));
    expect(await store.send(false)).toBe('ignored');
    expect(store.assign({ table: 't9' })).toBeTrue();
    expect(store.cart().lines.length).toBe(1);
    expect([...data.keys()].some(k => k.includes('table:t9'))).toBeTrue();
    expect([...data.keys()].some(k => k.endsWith('new'))).toBeFalse();
    api.sendRoundToTable.and.returnValue(reply(ticket(['r'])));
    expect(await store.send(false)).toBe('sent');
    expect(store.startedSession()).toBe('s');
  });

  it('keeps an order started from a table in place, and moves it when another table is picked', async () => {
    await store.openTable(scope, 't1');
    store.add(lineFor(dish, null, []));
    expect(store.assign({ table: 't1' })).toBeTrue();
    expect(store.cart().lines.map(l => l.quantity)).toEqual([1]);
    expect(store.assign({ table: 't2' })).toBeTrue();
    expect(store.cart().lines.map(l => l.quantity)).toEqual([1]);
    expect([...data.keys()].some(k => k.includes('table:t2'))).toBeTrue();
    expect([...data.keys()].some(k => k.includes('table:t1'))).toBeFalse();
  });

  it('sends the items once, clears the cart and shows the new round', async () => {
    await start();
    api.sendRound.and.returnValue(reply(ticket(['r'])));
    expect(await store.send(true)).toBe('sent');
    expect(store.cart().lines).toEqual([]);
    expect(store.ticket()?.rounds.length).toBe(1);
    expect(api.sendRound.calls.mostRecent().args[2].print).toBeTrue();
    expect(data.size).toBe(0);
  });
  it('still shows a sent round when an older API leaves out lists', async () => {
    await start();
    const old = ticket(['r']) as unknown as { rounds: Record<string, unknown>[] };
    delete old.rounds[0]['cancellations']; delete old.rounds[0]['prints']; delete old.rounds[0]['lines'];
    api.sendRound.and.returnValue(reply(old as unknown as DiningTicket));
    expect(await store.send(false)).toBe('sent');
    expect(store.sendState()).toBe('idle');
    const r = store.ticket()!.rounds[0];
    expect([r.lines, r.cancellations, r.prints]).toEqual([[], [], []]);
  });
  it('opens a free table with the first KOT and keeps going on the new session', async () => {
    await store.openTable(scope, 'tbl');
    expect(api.ticket).not.toHaveBeenCalled();
    expect(store.ticket()).toBeNull();
    store.add(lineFor(dish, null, []));
    expect(data.size).toBe(1);
    api.sendRoundToTable.and.returnValue(reply({ ...ticket(['r']), sessionId: 'new-session' }));
    expect(await store.send(false)).toBe('sent');
    expect(api.sendRoundToTable.calls.mostRecent().args[1]).toBe('tbl');
    expect(store.startedSession()).toBe('new-session');
    expect(store.cart().lines).toEqual([]);
    expect(data.size).toBe(0);
    // Later sends go to the running table, not the free-table call.
    store.add(lineFor(dish, null, []));
    api.sendRound.and.returnValue(reply({ ...ticket(['r', 'r2']), sessionId: 'new-session' }));
    expect(await store.send(true)).toBe('sent');
    expect(api.sendRound.calls.mostRecent().args[1]).toBe('new-session');
  });
  it('resends a cut-off first KOT to the table with the same round id and nothing else', async () => {
    await store.openTable(scope, 'tbl');
    store.add(lineFor(dish, null, []));
    api.sendRoundToTable.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    expect(await store.send(false)).toBe('unknown');
    const first = api.sendRoundToTable.calls.mostRecent().args[2].roundId;
    expect(store.locked()).toBeTrue();
    api.sendRoundToTable.and.returnValue(reply({ ...ticket(['r']), sessionId: 's2' }, 200));
    expect(await store.retry()).toBe('sent');
    expect(api.sendRoundToTable.calls.mostRecent().args[2].roundId).toBe(first);
    expect(store.startedSession()).toBe('s2');
  });
  it('keeps the items and explains when the table is not free', async () => {
    await store.openTable(scope, 'tbl');
    store.add(lineFor(dish, null, []));
    api.sendRoundToTable.and.returnValue(refusal('table_unavailable'));
    expect(await store.send(false)).toBe('refused');
    expect(store.error()).toContain('not free');
    expect(store.cart().lines.length).toBe(1);
    expect(store.startedSession()).toBe('');
  });
  it('changes the guest count of the running table', async () => {
    await store.open(scope, 's');
    api.setGuests.and.returnValue(of({ ...ticket(), unsentDraftCount: 0 }));
    expect(await store.setGuests(3)).toBeTrue();
    expect(api.setGuests).toHaveBeenCalledWith(scope, 's', 3);
  });
  it('KOT sends without asking for a print', async () => {
    await start();
    api.sendRound.and.returnValue(reply(ticket(['r'])));
    await store.send(false);
    expect(api.sendRound.calls.mostRecent().args[2].print).toBeFalse();
  });
  it('does nothing when there is nothing to send, or a send is already running', async () => {
    await store.open(scope, 's');
    expect(await store.send(true)).toBe('ignored');
    await start();
    api.sendRound.and.returnValue(new Observable<never>(() => {}));
    void store.send(true);
    expect(await store.send(true)).toBe('ignored');
    expect(api.sendRound).toHaveBeenCalledTimes(1);
  });
  it('locks editing and keeps the same round id after a lost reply, then retries without a double send', async () => {
    await start();
    api.sendRound.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    expect(await store.send(true)).toBe('unknown');
    const roundId = api.sendRound.calls.mostRecent().args[2].roundId;
    expect(store.sendState()).toBe('unknown');
    store.add(lineFor(dish, null, []));
    expect(store.cart().lines[0].quantity).toBe(1); // editing is locked
    api.sendRound.and.returnValue(reply(ticket([roundId]), 200));
    expect(await store.retry()).toBe('sent');
    expect(api.sendRound.calls.mostRecent().args[2].roundId).toBe(roundId);
    expect(store.cart().lines).toEqual([]);
  });
  it('recognises a send that landed when the reply was lost', async () => {
    await start();
    api.sendRound.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    await store.send(true);
    const roundId = api.sendRound.calls.mostRecent().args[2].roundId;
    api.ticket.and.returnValue(of(ticket([roundId])));
    expect(await store.retry()).toBe('sent');
    expect(api.sendRound).toHaveBeenCalledTimes(1);
    expect(store.sendState()).toBe('idle');
  });
  it('brings back a cut-off send after a reload and finishes it with the same round id', async () => {
    await start();
    api.sendRound.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    await store.send(true);
    const roundId = api.sendRound.calls.mostRecent().args[2].roundId;
    const reloaded = TestBed.runInInjectionContext(() => new TicketStore());
    await reloaded.open(scope, 's');
    expect(reloaded.sendState()).toBe('unknown');
    expect(reloaded.cart().roundId).toBe(roundId);
  });
  it('keeps the items and says why when the price changed', async () => {
    await start();
    api.sendRound.and.returnValue(refusal('price_changed'));
    expect(await store.send(true)).toBe('refused');
    expect(store.refusal()).toBe('price_changed');
    expect(store.error()).toContain('price');
    expect(store.cart().lines.length).toBe(1);
    expect(store.cart().roundId).toBeNull();
    expect(store.sendState()).toBe('idle');
  });
  for (const code of ['item_unavailable', 'no_station', 'session_closed', 'bill_issued', 'round_conflict']) {
    it(`keeps the items when the server refuses with ${code}`, async () => {
      await start();
      api.sendRound.and.returnValue(refusal(code));
      expect(await store.send(true)).toBe('refused');
      expect(store.cart().lines.length).toBe(1);
      expect(store.error().length).toBeGreaterThan(0);
    });
  }
  it('clears an old refusal message once staff change the items', async () => {
    await start();
    api.sendRound.and.returnValue(refusal('no_station'));
    await store.send(true);
    expect(store.error()).toContain('station');
    store.add(lineFor(dish, null, []));
    expect(store.error()).toBe('');
  });
  it('lets a new send use a fresh round id after a refusal', async () => {
    await start();
    api.sendRound.and.returnValue(refusal('price_changed'));
    await store.send(true);
    const first = api.sendRound.calls.mostRecent().args[2].roundId;
    api.sendRound.and.returnValue(reply(ticket(['r2'])));
    await store.send(true);
    expect(api.sendRound.calls.mostRecent().args[2].roundId).not.toBe(first);
  });
  it('drops the bill message once the visit is closed, and carries the typed dishes to the next order on that table', async () => {
    await start();
    api.sendRound.and.returnValue(refusal('bill_issued'));
    await store.send(false);
    expect(store.error()).toContain('already printed');
    api.ticket.and.returnValue(of({ ...ticket(['r']), sessionOpen: false, billIssued: true }));
    await store.refresh();
    expect(store.error()).toBe('');
    expect(store.carryTo('t1')).toBeTrue();
    expect(store.cart().lines).toEqual([]);
    await store.openTable(scope, 't1');
    expect(store.cart().lines.map(l => l.name)).toEqual(['Dal']);
  });

  it('keeps unsent items on the device between visits', async () => {
    await start();
    const again = TestBed.runInInjectionContext(() => new TicketStore());
    await again.open(scope, 's');
    expect(again.cart().lines.length).toBe(1);
    const other = TestBed.runInInjectionContext(() => new TicketStore());
    await other.open(scope, 'another-table');
    expect(other.cart().lines).toEqual([]);
  });

  describe('cancelling a sent item', () => {
    const body = { operationId: 'op-1', quantity: 1, reasonCode: 'wrong_item' as const, note: null, outcome: 'no_charge' as const };
    beforeEach(async () => { await store.open(scope, 's'); });

    it('shows the refreshed ticket once the server cancels', async () => {
      api.cancelItem = jasmine.createSpy().and.returnValue(reply(ticket(['r'])));
      expect(await store.cancelItem('item-1', body)).toEqual({ status: 'done' });
      expect(store.ticket()?.rounds.length).toBe(1);
      expect(api.cancelItem).toHaveBeenCalledWith(scope, 'item-1', body);
    });
    it('tells staff a manager must approve once cooking has started', async () => {
      api.cancelItem = jasmine.createSpy().and.returnValue(refusal('approval_required', 403));
      const result = await store.cancelItem('item-1', body);
      expect(result.status).toBe('refused');
      expect(result).toEqual(jasmine.objectContaining({ code: 'approval_required' }));
      expect((result as { message: string }).message).toContain('manager');
    });
    it('refreshes the ticket when the item was already cancelled elsewhere', async () => {
      api.cancelItem = jasmine.createSpy().and.returnValue(refusal('already_cancelled'));
      api.ticket.calls.reset();
      await store.cancelItem('item-1', body);
      expect(api.ticket).toHaveBeenCalledTimes(1);
    });
    it('reports an unknown outcome after a lost reply so the same cancel id can be retried', async () => {
      api.cancelItem = jasmine.createSpy().and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      const result = await store.cancelItem('item-1', body);
      expect(result.status).toBe('unknown');
      expect((result as { message: string }).message).toContain('will not cancel twice');
    });
  });

  describe('reprinting a kitchen slip', () => {
    beforeEach(async () => { await store.open(scope, 's'); });
    it('shows the refreshed ticket after a reprint', async () => {
      api.reprint = jasmine.createSpy().and.returnValue(reply(ticket(['r'])));
      expect(await store.reprint('kt1')).toBeTrue();
      expect(store.ticket()?.rounds.length).toBe(1);
    });
    it('uses the same reprint id after a lost reply so it can never print twice', async () => {
      api.reprint = jasmine.createSpy().and.returnValues(throwError(() => new HttpErrorResponse({ status: 500 })), reply(ticket(['r'])));
      expect(await store.reprint('kt1')).toBeFalse();
      expect(store.error()).toContain('will not print twice');
      expect(await store.reprint('kt1')).toBeTrue();
      const [first, second] = (api.reprint as jasmine.Spy).calls.allArgs();
      expect(first[2]).toBe(second[2]);
    });
    it('uses a fresh reprint id for the next reprint once one succeeded', async () => {
      api.reprint = jasmine.createSpy().and.returnValue(reply(ticket(['r'])));
      await store.reprint('kt1'); await store.reprint('kt1');
      const [first, second] = (api.reprint as jasmine.Spy).calls.allArgs();
      expect(first[2]).not.toBe(second[2]);
    });
  });

  describe('when the connection is down', () => {
    const lost = () => throwError(() => new HttpErrorResponse({ status: 0 }));
    const setOnline = (value: boolean) => Object.defineProperty(navigator, 'onLine', { value, configurable: true });
    afterEach(() => { delete (navigator as unknown as Record<string, unknown>)['onLine']; TestBed.inject(SendQueue).stop(); });

    it('saves the send, frees the cart and says nothing has reached the kitchen', async () => {
      await start();
      api.sendRound.and.returnValue(lost());
      expect(await store.send(true)).toBe('queued');
      expect(store.cart().lines).toEqual([]);
      expect(store.sendState()).toBe('idle');
      expect(store.queued().length).toBe(1);
      expect(store.queued()[0].cart.lines[0].name).toBe('Dal');
      expect(store.notice()).toContain('Nothing has reached the kitchen yet');
      expect(store.error()).toBe('');
    });

    it('lets the next round be taken while the first is saved, and sends both in order later', async () => {
      await start();
      api.sendRound.and.returnValue(lost());
      await store.send(false);
      store.add(lineFor(dish, null, [], 3));
      expect(await store.send(false)).toBe('queued');
      const ids = store.queued().map(e => e.id);
      expect(new Set(ids).size).toBe(2);
      api.sendRound.calls.reset();
      api.sendRound.and.returnValue(reply(ticket(ids)));
      await TestBed.inject(SendQueue).flush();
      expect(api.sendRound.calls.allArgs().map(a => a[2].roundId)).toEqual(ids);
      expect(store.queued()).toEqual([]);
    });

    it('does not even try when the browser is offline, and sends the same round id once it is back', async () => {
      await start();
      setOnline(false);
      expect(await store.send(true)).toBe('queued');
      expect(api.sendRound).not.toHaveBeenCalled();
      const id = store.queued()[0].id;
      setOnline(true);
      api.sendRound.and.returnValue(reply(ticket([id])));
      await TestBed.inject(SendQueue).flush();
      expect(api.sendRound).toHaveBeenCalledTimes(1);
      expect(api.sendRound.calls.mostRecent().args[2].roundId).toBe(id);
      expect(store.queued()).toEqual([]);
    });

    it('saves the first KOT on a free table and opens the table when it goes out', async () => {
      await store.openTable(scope, 'tbl');
      store.setLabel('T9');
      store.add(lineFor(dish, null, []));
      api.sendRoundToTable.and.returnValue(lost());
      expect(await store.send(false)).toBe('queued');
      expect(store.queued()[0].label).toBe('T9');
      expect(store.queued()[0].table).toBe('tbl');
      api.sendRoundToTable.calls.reset();
      api.sendRoundToTable.and.returnValue(reply({ ...ticket(['x']), sessionId: 'new' }));
      await TestBed.inject(SendQueue).flush();
      expect(api.sendRoundToTable).toHaveBeenCalledTimes(1);
      expect(store.queued()).toEqual([]);
      // The screen follows the table it opened, and no longer says that nothing reached the kitchen.
      TestBed.tick();
      expect(store.notice()).toBe('');
      expect(store.startedSession()).toBe('new');
    });

    it('takes dishes typed while the first KOT waited along to the table it opened', async () => {
      await store.openTable(scope, 'tbl');
      store.add(lineFor(dish, null, []));
      api.sendRoundToTable.and.returnValue(lost());
      await store.send(false);
      store.add(lineFor({ ...dish, id: 'd2', name: 'Roti' } as CustomDish, null, []));
      api.sendRoundToTable.and.returnValue(reply({ ...ticket(['x']), sessionId: 'new' }));
      await TestBed.inject(SendQueue).flush();
      TestBed.tick();
      await store.open(scope, 'new');
      expect(store.cart().lines.map(l => l.name)).toEqual(['Roti']);
    });

    it('keeps a refused saved send, shows why, and puts the items back in the cart on request', async () => {
      await start();
      api.sendRound.and.returnValue(lost());
      await store.send(false);
      const id = store.queued()[0].id;
      api.sendRound.and.returnValue(refusal('item_unavailable'));
      await TestBed.inject(SendQueue).flush();
      expect(store.queued()[0].status).toBe('needs_attention');
      expect(store.queued()[0].message).toContain('no longer available');
      expect(store.putBack(id)).toBeTrue();
      expect(store.cart().lines[0].name).toBe('Dal');
      expect(store.queued()).toEqual([]);
    });

    it('only shows saved sends for the table on screen', async () => {
      await start();
      api.sendRound.and.returnValue(lost());
      await store.send(false);
      await store.open(scope, 'other-session');
      expect(store.queued()).toEqual([]);
      await store.open(scope, 's');
      expect(store.queued().length).toBe(1);
    });
  });
});

describe('Unsent items on a shared till', () => {
  afterEach(() => localStorage.removeItem(TILL_KEY));

  it('belong to the till, so the next person still sees them', () => {
    expect(deviceOrderOwner('asha')).toBe('asha');
    localStorage.setItem(TILL_KEY, JSON.stringify({ id: 't1', token: 'x', outletId: 'main', name: 'Desk', idleMinutes: 5 }));
    expect(deviceOrderOwner('asha')).toBe(deviceOrderOwner('ravi'));
  });
});
