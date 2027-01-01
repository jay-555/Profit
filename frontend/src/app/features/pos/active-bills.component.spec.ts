import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { ActiveBillPage } from '../../core/models/order.models';
import { OrdersService } from '../../core/tenant/orders.service';
import { LiveTablesService } from '../../core/tenant/live-tables.service';
import { PermissionService } from '../../core/auth/permission.service';
import { ChannelOrderList, ChannelOrdersService } from '../../core/tenant/channel-orders.service';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../../core/auth/auth.service';
import { ActiveBillsComponent } from './active-bills.component';

describe('Active bills', () => {
  const scope = { tenantId: 'brand', outletId: 'north' };
  const page: ActiveBillPage = {
    rows: [{
      id: 'check-1', sessionId: 'session-1', orderId: 'order-1', orderNumber: 'A1B2C3D4E5F6',
      invoiceNumber: null, tables: 'T07', customerName: 'Kavya', type: 'dine-in',
      status: 'draft', amount: 295, amountKind: 'estimate', updatedAt: '2026-12-19T10:00:00Z', consolidated: true
    }],
    nextCursor: null
  };
  let notify: () => void;
  const stop = jasmine.createSpy('disconnect');
  let fixture: ComponentFixture<ActiveBillsComponent>;
  let api: jasmine.SpyObj<OrdersService>;

  const render = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  afterEach(() => fixture?.destroy());

  beforeEach(async () => {
    api = jasmine.createSpyObj('OrdersService', ['activeBills', 'list', 'details', 'events', 'coupon', 'mergeTakeaway', 'kitchenTickets', 'serveTicket', 'quote']);
    api.activeBills.and.returnValue(of(page));
    api.list.and.returnValue(of({ orders: [{ id: 'order-1', sessionId: 'session-1', status: 'draft', currency: 'INR', version: 1 }], offset: 0, limit: 50, hasMore: false }));
    api.details.and.returnValue(of({ order: { id: 'order-1', sessionId: 'session-1', status: 'draft', currency: 'INR', version: 1 }, items: [{ id: 'line-1', menuItemId: 'dish', variantId: null, itemName: 'Paneer', variantName: null, taxCategory: 'standard', unitPrice: 125, quantity: 1, notes: null, modifiers: [], lineTotal: 125 }], subtotal: 125 }));
    api.events.and.returnValue(of({ events: [], offset: 0, limit: 50, hasMore: false }));
    api.kitchenTickets.and.returnValue(of([]));
    api.quote.and.returnValue(throwError(() => new Error('no quote')));
    await TestBed.configureTestingModule({
      imports: [ActiveBillsComponent],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { user: () => ({ id: 'cashier' }) } },
        { provide: OrdersService, useValue: api },
        { provide: LiveTablesService, useValue: { get: () => of([]), groupChange: () => of(undefined), readSessionCustomer: () => of({ customer: { name: 'Kavya', phone: '98765 11234' } }) } },
        { provide: PermissionService, useValue: { hasPermission: () => true, hasAllPermissions: () => true, permissions: () => [] } },
        { provide: ChannelOrdersService, useValue: { list: () => of({ orders: [], simulatedFeed: true }), simulate: () => of({}), mapItem: () => of({}), accept: () => of({}), reject: () => of({}), ready: () => of({}), menuItems: () => of([]) } }
      ]
    }).overrideComponent(ActiveBillsComponent, {set: {providers: [
      {provide: LiveTablesRealtimeService, useValue: {
        connect: (_tenant: string, _outlet: string, _user: string, _floor: unknown, _orders: unknown,
          kitchen: () => void, billing: () => void) => {
          notify = () => { kitchen(); billing(); };
          return stop;
        }
      }}
    ]}}).compileComponents();
    fixture = TestBed.createComponent(ActiveBillsComponent);
    fixture.componentRef.setInput('scope', scope);
    fixture.componentRef.setInput('canReadBilling', true);
    fixture.componentRef.setInput('canFindCustomers', true);
    await render();
  });

  it('serializes slow channel reads and folds a burst into one follow-up', async () => {
    const first = new Subject<ChannelOrderList>();
    const list = spyOn(TestBed.inject(ChannelOrdersService), 'list').and.returnValues(
      first, of({ orders: [], simulatedFeed: false }));
    const view = fixture.componentInstance;
    const done = view.loadChannels();
    void view.loadChannels();
    void view.loadChannels();
    expect(list).toHaveBeenCalledTimes(1);
    first.next({ orders: [], simulatedFeed: true });
    await done;
    expect(list).toHaveBeenCalledTimes(2);
    expect(view.simulatedFeed()).toBeFalse();
  });

  it('keeps the previous feed on outage, clears the warning on recovery and drops data on denial', async () => {
    const view = fixture.componentInstance;
    const before = view.channelOrders();
    const list = spyOn(TestBed.inject(ChannelOrdersService), 'list').and.returnValue(throwError(() => ({status: 503})));
    await view.loadChannels();
    expect(view.channelOrders()).toBe(before);
    expect(view.channelWarning()).toContain('out of date');
    list.and.returnValue(of({ orders: [], simulatedFeed: true }));
    await view.loadChannels();
    expect(view.channelWarning()).toBe('');
    list.and.returnValue(throwError(() => ({status: 403})));
    await view.loadChannels();
    expect(view.channelOrders()).toEqual([]);
    expect(view.simulatedFeed()).toBeFalse();
  });

  it('ignores a late response after switching outlets', async () => {
    const late = new Subject<ChannelOrderList>();
    spyOn(TestBed.inject(ChannelOrdersService), 'list').and.returnValues(late, of({ orders: [], simulatedFeed: false }));
    const view = fixture.componentInstance;
    const prior = view.loadChannels();
    fixture.componentRef.setInput('scope', { ...scope, outletId: 'south' });
    await render();
    late.next({ orders: [], simulatedFeed: true });
    await prior;
    expect(view.simulatedFeed()).toBeFalse();
  });

  it('coalesces kitchen and payment changes, preserves filters and drops old outlet events', async () => {
    fixture.componentRef.setInput('userId', 'owner');
    const view = fixture.componentInstance;
    view.search('T07');
    await render();
    await view.select(view.visibleRows()[0] ?? page.rows[0]);
    api.activeBills.calls.reset();
    api.activeBills.and.returnValue(of({ rows: [{...page.rows[0], status: 'partially-paid',
      amountKind: 'due', amount: 80, readyCount: 0, servedCount: 2, sentCount: 2}], nextCursor: null }));
    const old = notify;
    notify();
    await render();
    await new Promise(resolve => setTimeout(resolve, 160));
    await render();
    expect(api.activeBills).toHaveBeenCalledOnceWith(scope, 'T07', false, null);
    expect(view.selected()?.amount).toBe(80);
    expect(fixture.nativeElement.textContent).toContain('2 served');
    expect(fixture.nativeElement.textContent).not.toContain('2/2 ready');
    fixture.componentRef.setInput('scope', {...scope, outletId:'south'});
    await render();
    expect(stop).toHaveBeenCalled();
    api.activeBills.calls.reset();
    old();
    await render();
    await new Promise(resolve => setTimeout(resolve, 160));
    expect(api.activeBills).not.toHaveBeenCalled();
  });

  it('lists an open dine-in draft with resume cart', async () => {
    await render();
    expect(fixture.nativeElement.textContent).toContain('#A1B2C3D4E5F6');
    expect(fixture.nativeElement.textContent).toContain('T07');
    expect(fixture.nativeElement.textContent).toContain('Draft');
    expect(fixture.nativeElement.textContent).toContain('Resume cart');
    expect(api.activeBills).toHaveBeenCalledWith(scope, '', false, null);
  });

  it('searches by table and shows an empty match', async () => {
    api.activeBills.and.returnValue(of({ rows: [], nextCursor: null }));
    fixture.componentInstance.search('no match');
    await render();
    await new Promise(resolve => setTimeout(resolve, 220));
    await render();
    expect(fixture.nativeElement.textContent).toContain('No open orders match.');
    expect(api.activeBills).toHaveBeenCalledWith(scope, 'no match', false, null);
  });

  it('shows a retry message when the list cannot be loaded', async () => {
    api.activeBills.and.returnValue(throwError(() => new Error('unavailable')));
    fixture.componentInstance.refresh();
    await render();
    expect(fixture.nativeElement.textContent).toContain('Orders could not be loaded.');
  });

  it('filters payment-due bills for staff who can read billing', async () => {
    api.activeBills.and.returnValue(of({
      rows: [{ ...page.rows[0], status: 'payment-due', amount: 781, amountKind: 'due', invoiceNumber: 'INV-0186' }],
      nextCursor: null
    }));
    fixture.componentInstance.refresh();
    fixture.componentInstance.filter(true);
    await render();
    expect(fixture.nativeElement.textContent).toContain('To collect');
    expect(fixture.nativeElement.textContent).toContain('Settle');
    const pay: HTMLAnchorElement = fixture.nativeElement.querySelector('a[href*="/ticket/session/session-1"]');
    expect(pay.getAttribute('href')).toContain('bill=1');
    expect(fixture.componentInstance.paymentDue()).toBeTrue();
  });

  it('shows a partially paid bill as Partially paid', async () => {
    api.activeBills.and.returnValue(of({
      rows: [{ ...page.rows[0], status: 'partially-paid', amount: 400, amountKind: 'due', invoiceNumber: 'INV-0187' }],
      nextCursor: null
    }));
    fixture.componentInstance.refresh();
    await render();
    expect(fixture.nativeElement.textContent).toContain('Partially paid');
    expect(fixture.nativeElement.textContent).toContain('Settle');
  });

  it('filters takeaway bills and shows the selected bill panel', async () => {
    api.activeBills.and.returnValue(of({
      rows: [
        page.rows[0],
        { ...page.rows[0], id: 'check-2', sessionId: 'session-2', orderId: 'order-2', orderNumber: 'TAKEAWAY01', tables: 'Takeaway P001', type: 'takeaway', customerName: null }
      ],
      nextCursor: null
    }));
    fixture.componentInstance.refresh();
    await render();
    fixture.componentInstance.filterType('takeaway');
    await fixture.componentInstance.select(fixture.componentInstance.visibleRows()[0]);
    await render();
    expect(fixture.nativeElement.textContent).toContain('Takeaway P001');
    expect(fixture.nativeElement.textContent).not.toContain('T07');
    expect(fixture.nativeElement.textContent).toContain('Add items to this bill');
    expect(fixture.nativeElement.textContent).toContain('Walk-in');
  });

  it('filters delivery bills', async () => {
    api.activeBills.and.returnValue(of({
      rows: [
        page.rows[0],
        { ...page.rows[0], id: 'check-3', sessionId: 'session-3', orderId: 'order-3', orderNumber: 'DELIVERY01', tables: 'Delivery 1', type: 'delivery', customerName: 'Asha Verma' }
      ],
      nextCursor: null
    }));
    fixture.componentInstance.refresh();
    await render();
    fixture.componentInstance.filterType('delivery');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Delivery 1');
    expect(fixture.nativeElement.textContent).toContain('Asha Verma');
    expect(fixture.nativeElement.textContent).not.toContain('T07');
  });

  it('opens bills on the ticket, and payment or issued bills on the ticket bill dialog', async () => {
    const draft: HTMLAnchorElement = fixture.nativeElement.querySelector('a[href*="/ticket/session/session-1"]');
    expect(draft.getAttribute('href')).toContain('/ticket/session/session-1');
    expect(draft.getAttribute('href')).not.toContain('bill=1');
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    await fixture.componentInstance.select(page.rows[0]);
    await fixture.componentInstance.openSection('cart');
    expect(navigate).toHaveBeenCalledWith(['/ticket/session', 'session-1'], jasmine.objectContaining({ queryParams: jasmine.objectContaining({ outlet: 'north' }) }));
    await fixture.componentInstance.openCustomer();
    expect(navigate).toHaveBeenCalledWith(['/ticket/session', 'session-1'], jasmine.objectContaining({ queryParams: jasmine.objectContaining({ outlet: 'north' }) }));
  });

  it('blocks settle while unsent items remain', async () => {
    await fixture.componentInstance.select(page.rows[0]);
    await render();
    await fixture.componentInstance.openSection('billing');
    expect(fixture.componentInstance.panelError()).toContain('Send or discard unsent items');
  });

  it('rejects a coupon below the bill minimum', async () => {
    api.coupon.and.returnValue(of({ code: 'SAVE10', kind: 'percentage', value: 1000, minSubtotalMinor: 50000 }));
    await fixture.componentInstance.select(page.rows[0]);
    await render();
    fixture.componentInstance.toggleTool('coupon');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Coupon code');
    fixture.componentInstance.coupon.set('SAVE10');
    await fixture.componentInstance.applyCoupon();
    expect(fixture.componentInstance.couponNotice()).toContain('below the coupon minimum');
  });

  it('hides manager controls when table access is missing', async () => {
    TestBed.resetTestingModule();
    api = jasmine.createSpyObj('OrdersService', ['activeBills', 'list', 'details', 'events', 'coupon', 'mergeTakeaway', 'kitchenTickets', 'serveTicket', 'quote']);
    api.activeBills.and.returnValue(of(page));
    api.list.and.returnValue(of({ orders: [{ id: 'order-1', sessionId: 'session-1', status: 'draft', currency: 'INR', version: 1 }], offset: 0, limit: 50, hasMore: false }));
    api.details.and.returnValue(of({ order: { id: 'order-1', sessionId: 'session-1', status: 'draft', currency: 'INR', version: 1 }, items: [], subtotal: 0 }));
    api.events.and.returnValue(of({ events: [], offset: 0, limit: 50, hasMore: false }));
    api.kitchenTickets.and.returnValue(of([]));
    await TestBed.configureTestingModule({
      imports: [ActiveBillsComponent],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { user: () => ({ id: 'cashier' }) } },
        { provide: OrdersService, useValue: api },
        { provide: LiveTablesService, useValue: { get: () => of([]), groupChange: () => of(undefined), readSessionCustomer: () => of({ customer: { name: 'Kavya', phone: '98765 11234' } }) } },
        { provide: PermissionService, useValue: { hasPermission: (key: string) => key !== 'tables:manage' && key !== 'billing:checkout', hasAllPermissions: () => false } },
        { provide: ChannelOrdersService, useValue: { list: () => of({ orders: [], simulatedFeed: false }), simulate: () => of({}), mapItem: () => of({}), accept: () => of({}), reject: () => of({}), ready: () => of({}), menuItems: () => of([]) } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(ActiveBillsComponent);
    fixture.componentRef.setInput('scope', scope);
    fixture.componentRef.setInput('canManageTables', false);
    await render();
    await fixture.componentInstance.select(fixture.componentInstance.visibleRows()[0]);
    await render();
    expect(fixture.nativeElement.textContent).toContain('Ask a manager to apply a discount.');
    expect(fixture.nativeElement.textContent).toContain('Ask a manager to move, merge, or void this bill.');
  });

  it('shows the selected bill as a KOT panel with prices and ready count', async () => {
    api.activeBills.and.returnValue(of({
      rows: [{ ...page.rows[0], status: 'served', readyCount: 3, sentCount: 3, amount: 650, amountKind: 'estimate' }],
      nextCursor: null
    }));
    api.list.and.returnValue(of({ orders: [{ id: 'order-1', sessionId: 'session-1', status: 'confirmed', currency: 'INR', version: 2 }], offset: 0, limit: 50, hasMore: false }));
    api.details.and.returnValue(of({
      order: { id: 'order-1', sessionId: 'session-1', status: 'confirmed', currency: 'INR', version: 2 },
      items: [
        { id: 'line-1', menuItemId: 'dish', variantId: null, itemName: 'Paneer Tikka', variantName: 'Full', taxCategory: 'standard', unitPrice: 260, quantity: 1, notes: null, modifiers: [], lineTotal: 260 },
        { id: 'line-2', menuItemId: 'naan', variantId: null, itemName: 'Butter Naan', variantName: null, taxCategory: 'standard', unitPrice: 55, quantity: 2, notes: null, modifiers: [], lineTotal: 110 },
        { id: 'line-3', menuItemId: 'curry', variantId: null, itemName: 'Butter Chicken', variantName: 'Half', taxCategory: 'standard', unitPrice: 280, quantity: 1, notes: null, modifiers: [], lineTotal: 280 }
      ],
      subtotal: 650
    }));
    api.kitchenTickets.and.returnValue(of([{ id: 'ticket-1', stationId: 'station-1', stationName: 'Tandoor', status: 'served', version: 3 }]));
    fixture.componentRef.setInput('canManageTables', true);
    fixture.componentInstance.refresh();
    await render();
    await fixture.componentInstance.select(fixture.componentInstance.visibleRows()[0]);
    await render();
    const panel = fixture.nativeElement.querySelector('.bill-panel') as HTMLElement;
    expect(panel.textContent).toContain('#A1B2C3D4E5F6 · Table T07');
    expect(panel.textContent).toContain('Kavya · 98765 11234');
    expect(panel.textContent).toContain('Served');
    expect(panel.textContent).toContain('3 served');
    expect(panel.textContent).not.toContain('3/3 ready');
    const view = fixture.componentInstance;
    const round = view.rounds()[0];
    const ticket = view.roundTickets()[round.order.id][0];
    view.roundTickets.set({ [round.order.id]: [ticket, {...ticket, id:'ticket-2', status:'ready'},
      {...ticket, id:'ticket-3', status:'preparing'}] });
    fixture.detectChanges();
    expect(panel.querySelector('.kot-round h3')?.textContent).toContain('1 preparing · 1 ready · 1 served');
    expect(panel.querySelector('.bill-line .bill-pill')).toBeNull();
    expect(panel.textContent).toContain('KOT 1');
    expect(panel.textContent).toContain('1 × Paneer Tikka (Full)');
    expect(panel.textContent).toContain('2 × Butter Naan');
    expect(panel.textContent).toContain('Subtotal');
    expect(panel.textContent).toContain('Cancel');
    expect(panel.textContent).toContain('Move table');
    expect(panel.textContent).not.toContain('Choose a table');
    expect(panel.querySelectorAll('.bill-line').length).toBe(3);
  });

  it('shows a draft line as not sent and hides cancel without permission', async () => {
    TestBed.resetTestingModule();
    api = jasmine.createSpyObj('OrdersService', ['activeBills', 'list', 'details', 'events', 'coupon', 'mergeTakeaway', 'kitchenTickets', 'serveTicket', 'quote']);
    api.activeBills.and.returnValue(of(page));
    api.list.and.returnValue(of({ orders: [{ id: 'order-1', sessionId: 'session-1', status: 'draft', currency: 'INR', version: 1 }], offset: 0, limit: 50, hasMore: false }));
    api.details.and.returnValue(of({ order: { id: 'order-1', sessionId: 'session-1', status: 'draft', currency: 'INR', version: 1 }, items: [{ id: 'line-1', menuItemId: 'dish', variantId: null, itemName: 'Paneer', variantName: null, taxCategory: 'standard', unitPrice: 125, quantity: 1, notes: null, modifiers: [], lineTotal: 125 }], subtotal: 125 }));
    api.events.and.returnValue(of({ events: [], offset: 0, limit: 50, hasMore: false }));
    api.kitchenTickets.and.returnValue(of([]));
    await TestBed.configureTestingModule({
      imports: [ActiveBillsComponent],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { user: () => ({ id: 'cashier' }) } },
        { provide: OrdersService, useValue: api },
        { provide: LiveTablesService, useValue: { get: () => of([]), groupChange: () => of(undefined), readSessionCustomer: () => of({ customer: null }) } },
        { provide: PermissionService, useValue: { hasPermission: (key: string) => key !== 'orders:cancel', hasAllPermissions: () => true, permissions: () => [] } },
        { provide: ChannelOrdersService, useValue: { list: () => of({ orders: [], simulatedFeed: false }), simulate: () => of({}), mapItem: () => of({}), accept: () => of({}), reject: () => of({}), ready: () => of({}), menuItems: () => of([]) } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(ActiveBillsComponent);
    fixture.componentRef.setInput('scope', scope);
    fixture.componentRef.setInput('canFindCustomers', true);
    await render();
    await fixture.componentInstance.select(fixture.componentInstance.visibleRows()[0]);
    await render();
    const panel = fixture.nativeElement.querySelector('.bill-panel') as HTMLElement;
    expect(panel.textContent).toContain('Not sent');
    expect(panel.textContent).toContain('1 × Paneer');
    expect(panel.querySelector('.bill-cancel')).toBeNull();
  });

  it('shows a waiting Swiggy order with channel, alert and unmapped flag', async () => {
    TestBed.resetTestingModule();
    api = jasmine.createSpyObj('OrdersService', ['activeBills', 'list', 'details', 'events', 'coupon', 'mergeTakeaway', 'kitchenTickets', 'serveTicket', 'quote']);
    api.activeBills.and.returnValue(of({ rows: [], nextCursor: null }));
    const incoming = {
      id: 'channel-1', channel: 'swiggy' as const, externalOrderId: 'SW-1001', status: 'received' as const, adapter: 'simulated',
      sessionId: null, customerName: 'Riya Shah', customerPhone: '9876543210', deliveryAddress: '12 MG Road, Jaipur',
      receivedAt: '2026-12-24T10:00:00Z', unmappedCount: 1,
      items: [
        { id: 'line-1', externalName: 'Paneer', externalCode: 'PN', quantity: 1, unitPrice: 125, menuItemId: 'dish', menuItemName: 'Paneer', mapped: true },
        { id: 'line-2', externalName: 'Chef special', externalCode: null, quantity: 1, unitPrice: 180, menuItemId: null, menuItemName: null, mapped: false }
      ]
    };
    await TestBed.configureTestingModule({
      imports: [ActiveBillsComponent],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { user: () => ({ id: 'cashier' }) } },
        { provide: OrdersService, useValue: api },
        { provide: LiveTablesService, useValue: { get: () => of([]), groupChange: () => of(undefined), readSessionCustomer: () => of({ customer: null }) } },
        { provide: PermissionService, useValue: { hasPermission: () => true, hasAllPermissions: () => true, permissions: () => [] } },
        { provide: ChannelOrdersService, useValue: { list: () => of({ orders: [incoming], simulatedFeed: true }), simulate: () => of(incoming), mapItem: () => of(incoming), accept: () => of(incoming), reject: () => of(incoming), ready: () => of(incoming), menuItems: () => of([{ id: 'dish', name: 'Paneer' }]) } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(ActiveBillsComponent);
    fixture.componentRef.setInput('scope', scope);
    await render();
    await fixture.componentInstance.loadChannels();
    fixture.componentInstance.channelAlert.set('New Swiggy order SW-1001');
    await fixture.componentInstance.select(fixture.componentInstance.visibleRows()[0]);
    await render();
    expect(fixture.nativeElement.textContent).toContain('Swiggy');
    expect(fixture.nativeElement.textContent).toContain('SW-1001');
    expect(fixture.nativeElement.textContent).toContain('New Swiggy order SW-1001');
    expect(fixture.nativeElement.textContent).toContain('Unmapped item');
    expect(fixture.nativeElement.textContent).toContain('Accept');
    expect(fixture.nativeElement.textContent).toContain('Reject');
    expect(fixture.nativeElement.textContent).toContain('Receive sample Swiggy order');
  });

  it('hides the sample order buttons when the server does not offer them', async () => {
    spyOn(TestBed.inject(ChannelOrdersService), 'list').and.returnValue(of({ orders: [], simulatedFeed: false }));
    await fixture.componentInstance.loadChannels();
    await render();
    expect(fixture.nativeElement.textContent).not.toContain('Receive sample');
    expect(fixture.nativeElement.textContent).not.toContain('Sample orders use the local simulated channel');
    expect(fixture.nativeElement.textContent).toContain('Swiggy');
  });

  const printButton = () => fixture.nativeElement.querySelector('.active-bill [data-action="print-bill"]') as HTMLButtonElement | null;
  const show = async (row: object) => {
    api.activeBills.and.returnValue(of({ rows: [{ ...page.rows[0], ...row }], nextCursor: null }));
    fixture.componentInstance.refresh();
    await render(); await render();
  };

  it('prints a bill from its row in a window over the list, then says so', async () => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    await show({ status: 'served' });
    expect(printButton()!.textContent).toContain('Print bill');
    printButton()!.click(); fixture.detectChanges();
    // The request is left waiting on purpose, so the page never settles while the window is open.
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/billing/sessions/session-1/bill-request'));
    expect(fixture.nativeElement.querySelector('app-quick-bill')?.textContent).toContain('T07');
    expect(navigate).not.toHaveBeenCalled();
    fixture.componentInstance.billPrinted(fixture.componentInstance.printOrder()!); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-quick-bill')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('bill sent to the printer');
  });

  it('keeps the table with the bill, so settling from More options can free it', async () => {
    spyOn(TestBed.inject(LiveTablesService), 'get').and.returnValue(of([{ tableId: 't7', sessionId: 'session-1', status: 'occupied' }] as never) as never);
    await show({ status: 'served' });
    await fixture.componentInstance.openPrint(fixture.componentInstance.current()!.page!.rows[0]);
    expect(fixture.componentInstance.printOrder()!.tableId).toBe('t7');
  });

  it('still opens the bill when the floor cannot be read', async () => {
    spyOn(TestBed.inject(LiveTablesService), 'get').and.returnValue(throwError(() => ({ status: 503 })) as never);
    await show({ status: 'served' });
    await fixture.componentInstance.openPrint(fixture.componentInstance.current()!.page!.rows[0]);
    expect(fixture.componentInstance.printOrder()).toEqual(jasmine.objectContaining({ sessionId: 'session-1', tableId: null }));
  });

  it('says Reprint once a bill exists, and has no print button on a draft', async () => {
    await show({ status: 'served', invoiceNumber: 'B-1' });
    expect(printButton()!.textContent).toContain('Reprint');
    await show({ status: 'draft' });
    expect(printButton()).toBeNull();
  });

  const settleButton = () => fixture.nativeElement.querySelector('.active-bill [data-action="quick-settle"]') as HTMLButtonElement | null;

  it('settles a printed bill from its row, then says so', async () => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    await show({ status: 'payment-due', invoiceNumber: 'B-1' });
    settleButton()!.click(); fixture.detectChanges();
    const order = fixture.componentInstance.printOrder()!;
    expect(order.settle).toBeTrue();
    expect(navigate).not.toHaveBeenCalled();
    fixture.componentInstance.billPaid(order); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-quick-bill')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('bill settled.');
  });

  it('keeps Continue payment for staff who cannot close bills', async () => {
    spyOn(TestBed.inject(PermissionService), 'hasAllPermissions').and.returnValue(false);
    await show({ status: 'payment-due', invoiceNumber: 'B-1' });
    expect(settleButton()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Continue payment');
  });

  it('counts every open order by status across pages, and filters without reading again', async () => {
    const served = { ...page.rows[0], id: 'check-2', sessionId: 'session-2', orderId: 'order-2', tables: 'T09', status: 'served' };
    api.activeBills.and.callFake((_s, _q, _d, cursor) => of(cursor
      ? { rows: [served], nextCursor: null } : { rows: [page.rows[0]], nextCursor: 'more' }));
    fixture.componentInstance.refresh();
    await render();
    expect(api.activeBills).toHaveBeenCalledWith(scope, '', false, 'more');
    const counts = Object.fromEntries(fixture.componentInstance.stages().map(s => [s.id, s.count]));
    expect(counts).toEqual({ all: 2, 'not-sent': 1, 'in-kitchen': 0, ready: 0, served: 1, 'to-collect': 0 });
    api.activeBills.calls.reset();
    fixture.componentInstance.stage.set('served');
    fixture.detectChanges();
    expect(fixture.componentInstance.visibleRows().map(r => r.tables)).toEqual(['T09']);
    expect(api.activeBills).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.bill-panel')).toBeNull();
  });

  describe('a table with two KOTs billed separately', () => {
    const kot = (id: string, amount: number, orderNumber: string) => ({ ...page.rows[0], id, orderId: id, sessionId: 'table-15', orderNumber,
      tables: '15', customerName: null, status: 'served', amount, consolidated: false, readyCount: 0, sentCount: 1, servedCount: 1 });
    const both = [kot('second', 110, '2468'), kot('first', 410, '5F45')];
    const line = (id: string, itemName: string, lineTotal: number) => ({ id, menuItemId: id, variantId: null, itemName, variantName: null,
      taxCategory: 'food', unitPrice: lineTotal, quantity: 1, notes: null, modifiers: [], lineTotal });
    const header = (id: string, status: 'confirmed' | 'cancelled' = 'confirmed') => ({ id, sessionId: 'table-15', status, currency: 'INR', version: 2 });
    const panel = () => fixture.nativeElement.querySelector('.bill-panel') as HTMLElement;

    beforeEach(() => {
      api.activeBills.and.returnValue(of({ rows: both, nextCursor: null }));
      // Newest first, as the server sends them.
      api.list.and.returnValue(of({ orders: [header('second'), header('gone', 'cancelled'), header('first')], offset: 0, limit: 50, hasMore: false }));
      api.details.and.callFake((_scope, id) => of({ order: header(id), subtotal: id === 'first' ? 410 : 110,
        items: id === 'first' ? [line('paneer', 'Matar Paneer', 300), line('fries', 'french fries', 110)] : [line('more', 'french fries', 110)] }));
    });
    const open = async () => {
      fixture.componentInstance.refresh();
      await render();
      await fixture.componentInstance.select(fixture.componentInstance.visibleRows()[0]);
      await render();
    };

    it('settles for the whole table with tax, not for one KOT', async () => {
      api.quote.and.returnValue(of({ subtotalMinor: 52000, taxMinor: 2600, roundingMinor: 0, totalMinor: 54600 }));
      await open();
      expect(fixture.componentInstance.visibleRows().length).toBe(1);
      expect(fixture.componentInstance.visibleRows()[0].amount).toBe(520);
      expect(api.quote).toHaveBeenCalledWith(scope, 'table-15');
      expect(panel().textContent).toMatch(/Settle · ₹546\.00/);
      expect(panel().textContent).toMatch(/Tax\s*₹26\.00/);
      expect(panel().textContent).toContain('Settle its 2 KOTs one after the other');
    });

    it('says tax is still to come when the total cannot be worked out', async () => {
      await open();
      expect(panel().textContent).toMatch(/Total before tax\s*₹520\.00/);
      expect(panel().textContent).toMatch(/Settle · ₹520\.00 \+ tax/);
    });

    it('numbers KOTs from the first one sent, and a cancelled KOT keeps its number', async () => {
      await open();
      const rounds = [...panel().querySelectorAll('.kot-round')].map(r => r.textContent ?? '');
      expect(rounds.length).toBe(2);
      expect(rounds[0]).toContain('KOT 1'); expect(rounds[0]).toContain('Matar Paneer');
      expect(rounds[1]).toContain('KOT 3');
    });

    it('shows the whole table when a search finds only one of its KOTs', async () => {
      const other = { ...page.rows[0], id: 'other', sessionId: 'other' };
      api.activeBills.and.callFake((_scope, query) => of({ rows: query ? [both[0]] : [...both, other], nextCursor: null }));
      fixture.componentInstance.search('2468');
      await render();
      await new Promise(resolve => setTimeout(resolve, 220));
      await render();
      expect(fixture.componentInstance.visibleRows().map(r => r.amount)).toEqual([520]);
    });

    it('does not ask for a new total once a bill has been made', async () => {
      api.activeBills.and.returnValue(of({ rows: [{ ...page.rows[0], status: 'payment-due', amount: 781, amountKind: 'due', invoiceNumber: 'INV-1' }], nextCursor: null }));
      await open();
      expect(api.quote).not.toHaveBeenCalled();
      expect(panel().textContent).toMatch(/Settle · ₹781\.00/);
    });
  });
});
