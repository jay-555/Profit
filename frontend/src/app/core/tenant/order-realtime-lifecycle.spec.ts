import { signal } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { HubConnectionBuilder } from '@microsoft/signalr';
import { AuthService } from '../auth/auth.service';
import { LIVE_TABLES_HUB_BUILDER, LiveTablesRealtimeService, ORDER_COALESCE_MS } from './live-tables-realtime.service';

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
