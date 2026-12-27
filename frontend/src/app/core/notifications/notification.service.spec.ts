import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import { LIVE_TABLES_HUB_BUILDER } from '../tenant/live-tables-realtime.service';
import { OutletSelectionService } from '../tenant/outlet-selection.service';
import { TenantService } from '../tenant/tenant.service';
import { NotificationSounds } from './notification-sounds';
import { NotificationItem, NotificationService, defaultSettings, soundFor } from './notification.service';

const url = environment.apiBaseUrl + '/tenants/current/notifications';

function alert(id: number, over: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id, kind: 'kitchen.new_ticket', priority: 'high', group: 'kitchen', title: `Alert ${id}`, body: null, link: '/kitchen',
    createdAt: new Date().toISOString(), read: false, resolved: false, ...over
  };
}

describe('NotificationService', () => {
  let service: NotificationService;
  let http: HttpTestingController;
  let play: jasmine.Spy;
  const order = (id: number, over: Partial<NotificationItem> = {}) =>
    alert(id, { kind: 'guest_order.new', priority: 'critical', group: 'orders', ...over });

  async function answer(items: NotificationItem[], settings = defaultSettings(), available = true): Promise<void> {
    http.expectOne(url).flush({ available, items, settings });
    await Promise.resolve();
    await Promise.resolve();
    TestBed.tick();
  }

  async function next(items: NotificationItem[], settings = defaultSettings()): Promise<void> {
    void service.refresh();
    await answer(items, settings);
  }

  beforeEach(() => {
    const connection = {
      start: () => new Promise<void>(() => undefined), stop: () => Promise.resolve(), invoke: () => Promise.resolve(true),
      on: () => undefined, onreconnecting: () => undefined, onreconnected: () => undefined, onclose: () => undefined
    };
    const builder: Record<string, unknown> = { build: () => connection };
    builder['withUrl'] = builder['withAutomaticReconnect'] = builder['configureLogging'] = () => builder;
    play = jasmine.createSpy('play');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: LIVE_TABLES_HUB_BUILDER, useValue: () => builder },
        { provide: NotificationSounds, useValue: { play, blocked: signal(false), unlock: () => Promise.resolve() } },
        { provide: AuthService, useValue: { user: signal({ id: 'u1' }), getAccessToken: () => Promise.resolve('token') } },
        { provide: TenantService, useValue: { activeTenantId: signal('t1') } },
        { provide: OutletSelectionService, useValue: { selected: signal({ id: 'o1', tenantId: 't1', isActive: true }) } }
      ]
    });
    service = TestBed.inject(NotificationService);
    http = TestBed.inject(HttpTestingController);
    TestBed.tick();
  });

  it('stays quiet about old news on opening, but rings for an order that is still waiting', async () => {
    await answer([order(2), alert(1)]);
    expect(service.popups().map(item => item.id)).toEqual([2]);
    expect(play.calls.allArgs()).toEqual([['order', 80]]);
    expect(service.unread()).toBe(2);
  });

  it('plays one sound, the most urgent, for alerts that arrive together', async () => {
    await answer([]);
    await next([order(3), alert(2), alert(1, { priority: 'normal', group: 'service', kind: 'table.assigned' })]);
    expect(play.calls.allArgs()).toEqual([['order', 80]]);
    expect(service.popups().map(item => item.id)).toEqual([3, 2, 1]);
  });

  it('follows the person’s choices', async () => {
    const settings = defaultSettings();
    settings.groups.kitchen = { sound: false, popup: false };
    await answer([], settings);
    await next([alert(1)], settings);
    expect(play).not.toHaveBeenCalled();
    expect(service.popups()).toEqual([]);
    await next([order(2), alert(1)], { ...settings, muted: true });
    expect(play).not.toHaveBeenCalled();
    expect(service.popups().map(item => item.id)).toEqual([2]);
  });

  it('stops ringing once someone deals with it or this person silences it', async () => {
    await answer([order(1), order(2)]);
    expect(service.ringing().length).toBe(2);
    await next([order(1, { resolved: true }), order(2)]);
    expect(service.ringing().map(item => item.id)).toEqual([2]);
    expect(service.popups().map(item => item.id)).toEqual([2]);
    void service.markRead([2]);
    const read = http.expectOne(url + '/read');
    expect(read.request.body).toEqual({ ids: [2] });
    read.flush(null);
    expect(service.ringing()).toEqual([]);
    expect(service.popups()).toEqual([]);
  });

  it('keeps the older alerts in charge until the database has this one', async () => {
    await answer([], defaultSettings(), false);
    expect(service.available()).toBeFalse();
  });

  it('gives each kind of event its own sound', () => {
    expect(soundFor(order(1))).toBe('order');
    expect(soundFor(alert(1))).toBe('kitchen');
    expect(soundFor(alert(1, { group: 'service', kind: 'kitchen.ready' }))).toBe('ready');
    expect(soundFor(alert(1, { kind: 'item.cancelled' }))).toBe('cancel');
    expect(soundFor(alert(1, { group: 'billing', kind: 'bill.requested' }))).toBe('billing');
    expect(soundFor(alert(1, { priority: 'normal' }))).toBe('soft');
    expect(soundFor(alert(1, { priority: 'low' }))).toBeNull();
  });
});
