import { ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../../core/auth/auth.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { OrderDetails, OrderLine, OrderStatus } from '../../core/models/order.models';
import { environment } from '../../../environments/environment';
import { OrderWorkspaceStore } from './order-workspace.store';

describe('Orders workflow HTTP integration', () => {
  let store: OrderWorkspaceStore;
  let http: HttpTestingController;
  const url = environment.apiBaseUrl + '/tenants/current/orders';
  const line: OrderLine = { id: 'line', menuItemId: 'menu', variantId: null,
    itemName: 'Paneer', variantName: null, taxCategory: 'standard', unitPrice: 120,
    quantity: 2, notes: null, modifiers: [], lineTotal: 240 };
  const details = (version: number, status: OrderStatus = 'draft', items: OrderLine[] = []): OrderDetails =>
    ({ order: { id: 'order', sessionId: 'session', currency: 'INR', version, status },
      items, subtotal: items.reduce((sum, item) => sum + item.lineTotal, 0) });
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(withXhr()), provideHttpClientTesting(), OrderWorkspaceStore,
      { provide: AuthService, useValue: { user: signal({ id: 'user' }) } },
      { provide: TenantService, useValue: { activeTenant: signal({ tenantId: 'tenant', role: 'owner', permissions: [...ROLE_PERMISSIONS.owner] }) } },
      { provide: OutletSelectionService, useValue: {
        selected: signal({ id: 'outlet', tenantId: 'tenant', isActive: true }),
        registerBlocker: () => () => {} } },
    ] });
    store = TestBed.inject(OrderWorkspaceStore);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  function request(method: string, path: string) {
    const req = http.expectOne(r => r.url === url + path && r.method === method);
    expect(req.request.headers.get('X-Tenant-Id')).toBe('tenant');
    expect(req.request.headers.get('X-Outlet-Id')).toBe('outlet');
    return req;
  }

  async function create() {
    const pending = store.create('order', 'session');
    const req = request('POST', '');
    expect(req.request.body).toEqual({ orderId: 'order', sessionId: 'session' });
    req.flush(details(0).order);
    await Promise.resolve();
    request('GET', '/order').flush(details(0));
    await pending;
    expect(store.editable()).toBeTrue();
  }

  it('creates, adds, customizes and confirms using server versions and totals', async () => {
    await create();
    const add = store.add('line', 'menu', 2);
    const addReq = request('POST', '/order/items');
    expect(addReq.request.body).toEqual({ itemId: 'line', menuItemId: 'menu', quantity: 2,
      notes: null, version: 0, variantId: null, modifierOptionIds: [] });
    addReq.flush(details(1, 'draft', [line]));
    await add;
    const customize = store.customize('line', 3, 'No onion', 'large', ['cheese']);
    const edit = request('PUT', '/order/items/line/customization');
    expect(edit.request.body).toEqual({ quantity: 3, notes: 'No onion', variantId: 'large',
      modifierOptionIds: ['cheese'], version: 1 });
    const updated = { ...line, quantity: 3, variantId: 'large', variantName: 'Large',
      notes: 'No onion', unitPrice: 150, modifiers: [{ id: 'mod', groupName: 'Extras',
        optionName: 'Cheese', unitPrice: 20 }], lineTotal: 510 };
    edit.flush(details(2, 'draft', [updated]));
    await customize;
    expect(store.details()?.subtotal).toBe(510);
    const confirm = store.confirm();
    const confirmReq = request('POST', '/order/confirm');
    expect(confirmReq.request.body).toEqual({ version: 2 });
    confirmReq.flush(details(3, 'confirmed', [updated]));
    await confirm;
    expect(store.details()?.order.status).toBe('confirmed');
    expect(store.editable()).toBeFalse();
    await store.remove('line');
    http.expectNone(url + '/order/items/line');
  });

  it('requires recovery after conflict and cancels with the refreshed version', async () => {
    await create();
    const add = store.add('line', 'menu', 2);
    request('POST', '/order/items').flush({}, { status: 409, statusText: 'Conflict' });
    await add;
    expect(store.recoveryRequired()).toBeTrue();
    await store.cancel('Mistake');
    http.expectNone(url + '/order/cancel');
    const refresh = store.refresh();
    request('GET', '/order').flush(details(4, 'draft', [line]));
    await refresh;
    const cancel = store.cancel('  Mistake  ');
    const req = request('POST', '/order/cancel');
    expect(req.request.body).toEqual({ version: 4, reason: 'Mistake' });
    req.flush(details(5, 'cancelled', [line]).order);
    request('GET', '/order').flush(details(5, 'cancelled', [line]));
    await cancel;
    expect(store.details()?.order.status).toBe('cancelled');
    expect(store.editable()).toBeFalse();
  });
});
