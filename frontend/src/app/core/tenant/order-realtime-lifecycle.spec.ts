import { signal } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { HubConnectionBuilder } from '@microsoft/signalr';
import { AuthService } from '../auth/auth.service';
import { LIVE_TABLES_HUB_BUILDER, LiveTablesRealtimeService, ORDER_COALESCE_MS, OutletRealtime, RealtimeAccess } from './live-tables-realtime.service';

class FakeHub {
  handlers = new Map<string, () => void>();
  reconnecting = () => {};
  reconnected = () => {};
  closed = () => {};
  start = jasmine.createSpy('start').and.callFake(async () => {});
  stop = jasmine.createSpy('stop').and.callFake(async () => {});
  invoke = jasmine.createSpy('invoke').and.callFake(async (..._args: string[]) => true);
  on(name: string, handler: () => void) { this.handlers.set(name, handler); }
  off(name: string) { this.handlers.delete(name); }
  onreconnecting(handler: () => void) { this.reconnecting = handler; }
  onreconnected(handler: () => void) { this.reconnected = handler; }
  onclose(handler: () => void) { this.closed = handler; }
  emit(name: string) { this.handlers.get(name)?.(); }
}

describe('Orders realtime subscription lifecycle', () => {
  let service: LiveTablesRealtimeService;
  let hubs: FakeHub[];
  const user = signal<{id: string} | null>({ id: 'user' });
  beforeEach(() => {
    hubs = [];
    user.set({ id: 'user' });
    TestBed.configureTestingModule({ providers: [
      LiveTablesRealtimeService,
      { provide: AuthService, useValue: { user, getAccessToken: async () => 'test-token' } },
      { provide: LIVE_TABLES_HUB_BUILDER, useValue: () => {
        const hub = new FakeHub();
        hubs.push(hub);
        const builder = {
          withUrl: () => builder, configureLogging: () => builder,
          withAutomaticReconnect: () => builder, build: () => hub
        };
        return builder as unknown as HubConnectionBuilder;
      } },
    ] });
    service = TestBed.inject(LiveTablesRealtimeService);
  });

  it('ignores a rejected old subscription after reconnecting to the same outlet', fakeAsync(() => {
    const read = jasmine.createSpy('read');
    const stop = service.connect('tenant', 'outlet', 'user', read);
    const hub = hubs[0];
    let reject!: (reason: Error) => void;
    hub.invoke.and.callFake(() => new Promise<boolean>((_, fail) => { reject = fail; }));
    flushMicrotasks();
    hub.reconnecting();
    hub.invoke.and.resolveTo(true);
    hub.reconnected();
    flushMicrotasks();
    reject(new Error('old transport closed'));
    tick(30_000);
    expect(service.state()).toBe('subscribed');
    expect(hub.stop).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);
    stop();
  }));

  it('times out a stalled join, retries once and discards its late success', fakeAsync(() => {
    const read = jasmine.createSpy('read');
    const stop = service.connect('tenant', 'outlet', 'user', read);
    const hub = hubs[0];
    let resolve!: (enabled: boolean) => void;
    hub.invoke.and.callFake(() => new Promise<boolean>(done => { resolve = done; }));
    tick(20_000);
    expect(service.state()).toBe('offline');
    expect(hub.stop).toHaveBeenCalledTimes(1);
    hub.invoke.and.resolveTo(true);
    tick(2000);
    resolve(true);
    tick(30_000);
    expect(hub.start).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(1);
    stop();
  }));

  it('expedites backoff on network restoration and reconciles a restored page without another socket', fakeAsync(() => {
    const read = jasmine.createSpy('read');
    const stop = service.connect('tenant', 'outlet', 'user', read, read, read, read);
    const hub = hubs[0];
    flushMicrotasks();
    hub.closed();
    window.dispatchEvent(new Event('online'));
    flushMicrotasks();
    tick(3000);
    expect(hub.start).toHaveBeenCalledTimes(2);
    expect(service.state()).toBe('subscribed');
    read.calls.reset();
    window.dispatchEvent(new PageTransitionEvent('pageshow'));
    expect(read).not.toHaveBeenCalled();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(read).toHaveBeenCalledTimes(1);
    user.set(null);
    window.dispatchEvent(new Event('online'));
    expect(read).toHaveBeenCalledTimes(1);
    stop();
    user.set({ id: 'user' });
    window.dispatchEvent(new Event('online'));
    expect(read).toHaveBeenCalledTimes(1);
  }));

  it('shares one socket with alerts and detaches individual consumers', fakeAsync(() => {
    const hub = TestBed.inject(OutletRealtime);
    const alerts = jasmine.createSpy('alerts'), page = jasmine.createSpy('page');
    const leaveAlerts = hub.listen('tenant', 'outlet', 'user', { notifications: alerts });
    const stop = service.connect('tenant', 'outlet', 'user', page, page, page, page);
    flushMicrotasks();
    tick(ORDER_COALESCE_MS);
    expect(hubs.length).toBe(1);
    expect(hubs[0].invoke).toHaveBeenCalledTimes(1);
    expect(alerts).toHaveBeenCalledTimes(1);
    expect(page).toHaveBeenCalledTimes(1);
    const live = TestBed.inject(RealtimeAccess);
    const baseline = live.kitchenEvents();
    for (let i = 0; i < 5; i++) {
      hubs[0].emit('KitchenChanged');
      hubs[0].emit('OrdersChanged');
      hubs[0].emit('BillingChanged');
    }
    tick(ORDER_COALESCE_MS);
    expect(live.kitchenEvents()).toBe(baseline + 1);
    expect(page).toHaveBeenCalledTimes(2);
    hubs[0].emit('NotificationsChanged');
    hubs[0].emit('OrdersChanged');
    stop();
    tick(ORDER_COALESCE_MS);
    expect(page).toHaveBeenCalledTimes(2);
    expect(alerts).toHaveBeenCalledTimes(2);
    expect(hubs[0].stop).not.toHaveBeenCalled();
    leaveAlerts();
    flushMicrotasks();
    expect(hubs[0].stop).toHaveBeenCalledTimes(1);
    expect(live.online()).toBeFalse();
  }));

  it('does not let a late close or release from the old outlet disable the new outlet', fakeAsync(() => {
    const hub = TestBed.inject(OutletRealtime);
    const leave = hub.listen('tenant', 'old', 'user', { notifications: () => {} });
    flushMicrotasks();
    const stop = service.connect('tenant', 'new', 'user', () => {});
    flushMicrotasks();
    hubs[0].closed();
    leave();
    tick(30000);
    expect(TestBed.inject(RealtimeAccess).online()).toBeTrue();
    expect(hubs[1].stop).not.toHaveBeenCalled();
    expect(hubs[0].start).toHaveBeenCalledTimes(1);
    stop();
    flushMicrotasks();
  }));

  it('skips hidden fallback ticks and reconciles once when visible', fakeAsync(() => {
    const hidden = spyOnProperty(document, 'hidden', 'get').and.returnValue(false);
    const read = jasmine.createSpy('read');
    const stop = service.connect('tenant', 'outlet', 'user', read, read, read, read);
    flushMicrotasks();
    hidden.and.returnValue(true);
    hubs[0].reconnecting();
    tick(60000);
    expect(read).toHaveBeenCalledTimes(1);
    hidden.and.returnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(read).toHaveBeenCalledTimes(2);
    hubs[0].reconnected();
    flushMicrotasks();
    tick(60000);
    expect(read).toHaveBeenCalledTimes(3);
    stop();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(read).toHaveBeenCalledTimes(3);
  }));

  it('subscribes to explicit scope and coalesces order invalidations', fakeAsync(() => {
    const floor = jasmine.createSpy('floor'), orders = jasmine.createSpy('orders');
    const stop = service.connect('tenant', 'outlet', 'user', floor, orders);
    flushMicrotasks();
    const hub = hubs[0];
    expect(hub.invoke).toHaveBeenCalledWith('Subscribe', 'tenant', 'outlet');
    expect(service.state()).toBe('subscribed');
    expect(floor).toHaveBeenCalledTimes(1);
    hub.emit('OrdersChanged'); hub.emit('OrdersChanged');
    tick(ORDER_COALESCE_MS - 1);
    expect(orders).not.toHaveBeenCalled();
    tick(1);
    expect(orders).toHaveBeenCalledTimes(1);
    hub.emit('FloorChanged');
    expect(floor).toHaveBeenCalledTimes(2);
    stop(); flushMicrotasks();
  }));

  it('suppresses disconnected events and refreshes after resubscription', fakeAsync(() => {
    const floor = jasmine.createSpy('floor'), orders = jasmine.createSpy('orders');
    const stop = service.connect('tenant', 'outlet', 'user', floor, orders);
    flushMicrotasks();
    const hub = hubs[0];
    hub.reconnecting();
    expect(service.state()).toBe('reconnecting');
    // Transport loss invalidates both caches immediately. The pending initial
    // order refresh and events received while disconnected must stay silent.
    expect(floor).toHaveBeenCalledTimes(2);
    expect(orders).toHaveBeenCalledTimes(1);
    floor.calls.reset();
    orders.calls.reset();
    hub.emit('OrdersChanged'); hub.emit('FloorChanged');
    tick(ORDER_COALESCE_MS);
    expect(orders).not.toHaveBeenCalled();
    expect(floor).not.toHaveBeenCalled();
    hub.reconnected(); flushMicrotasks();
    expect(hub.invoke).toHaveBeenCalledTimes(2);
    expect(service.state()).toBe('subscribed');
    expect(floor).toHaveBeenCalledTimes(1);
    expect(orders).not.toHaveBeenCalled();
    tick(ORDER_COALESCE_MS);
    expect(orders).toHaveBeenCalledTimes(1);
    expect(floor).toHaveBeenCalledTimes(1);
    stop(); flushMicrotasks();
  }));

  it('polls only during a disconnect and catches up on resubscription', fakeAsync(()=>{
    const refresh=jasmine.createSpy('refresh');
    const stop=service.connect('tenant','outlet','user',refresh);
    flushMicrotasks();
    tick(90000);
    expect(refresh).toHaveBeenCalledTimes(1);
    hubs[0].reconnecting();
    tick(30000);
    expect(refresh).toHaveBeenCalledTimes(3);
    hubs[0].reconnected();flushMicrotasks();
    tick(90000);
    expect(refresh).toHaveBeenCalledTimes(4);
    hubs[0].closed();
    stop();flushMicrotasks();tick(30000);
    expect(refresh).toHaveBeenCalledTimes(5);
  }));

  it('coalesces billing notifications and drops stale deliveries', fakeAsync(()=>{
    const billing=jasmine.createSpy('billing');
    const stop=service.connect('tenant','outlet','user',()=>{},undefined,undefined,billing);
    flushMicrotasks();tick(ORDER_COALESCE_MS);
    hubs[0].emit('BillingChanged');hubs[0].emit('BillingChanged');tick(ORDER_COALESCE_MS);
    expect(billing).toHaveBeenCalledTimes(2);
    hubs[0].emit('BillingChanged');stop();flushMicrotasks();tick(ORDER_COALESCE_MS);
    expect(billing).toHaveBeenCalledTimes(2);
  }));

  it('discards old outlet callbacks and queued events after scope replacement', fakeAsync(() => {
    const oldOrders = jasmine.createSpy('oldOrders'), newOrders = jasmine.createSpy('newOrders');
    service.connect('tenant', 'a', 'user', () => {}, oldOrders);
    flushMicrotasks();
    const old = hubs[0];
    const stale = old.handlers.get('OrdersChanged')!;
    const stop = service.connect('tenant', 'b', 'user', () => {}, newOrders);
    flushMicrotasks();
    stale(); old.closed();
    tick(ORDER_COALESCE_MS);
    expect(oldOrders).not.toHaveBeenCalled();
    expect(newOrders).toHaveBeenCalledTimes(1);
    expect(old.stop).toHaveBeenCalled();
    expect(hubs[1].invoke).toHaveBeenCalledWith('Subscribe', 'tenant', 'b');
    user.set(null);
    hubs[1].emit('OrdersChanged');
    tick(ORDER_COALESCE_MS);
    expect(newOrders).toHaveBeenCalledTimes(1);
    stop(); flushMicrotasks();
  }));
});
