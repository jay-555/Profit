import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { OrderStatus } from '../../core/models/order.models';
import { ReceiptPrinter } from './bill-settle';
import { OlderTableBillComponent } from './older-table-bill.component';

const scope = { tenantId: 't', outletId: 'o', userId: 'u' };
const uuid = (n: number) => `0d3f3a5e-1111-4222-8333-44445555666${n}`;
const order = (n: number, status: OrderStatus) => ({ id: uuid(n), sessionId: 's1', status, currency: 'INR', version: 2 });

describe('Billing a table opened before one-bill checkout', () => {
  let fixture: ComponentFixture<OlderTableBillComponent>;
  let http: HttpTestingController;
  let perms: string[];
  const element = () => fixture.nativeElement as HTMLElement;
  const text = () => element().textContent ?? '';
  const click = (selector: string) => element().querySelector<HTMLButtonElement>(selector)!.click();
  const settle = async () => { for (let i = 0; i < 3; i++) await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); };
  const isList = (r: { method: string; url: string }) => r.method === 'GET' && r.url.endsWith('/orders/session/s1');

  async function open(orders: ReturnType<typeof order>[], allowed = ['billing:checkout', 'payments:collect', 'orders:update', 'orders:cancel']) {
    perms = allowed;
    TestBed.configureTestingModule({
      imports: [OlderTableBillComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: ReceiptPrinter, useValue: { open: () => null, print: () => {}, close: () => {} } },
        { provide: PermissionService, useValue: { hasPermission: (p: string) => perms.includes(p), hasAllPermissions: (all: string[]) => all.every(p => perms.includes(p)) } }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(OlderTableBillComponent);
    fixture.componentRef.setInput('scope', scope);
    fixture.componentRef.setInput('session', 's1');
    fixture.detectChanges();
    http.expectOne(isList).flush({ orders, offset: 0, limit: 50, hasMore: false });
    await settle();
  }
  /** The bill of the chosen KOT reads itself; answer whatever it asks so nothing is left open. */
  const drain = () => http.match(() => true);
  afterEach(() => { drain(); fixture.destroy(); localStorage.clear(); });

  it('lists every KOT except cancelled ones and starts on one that still has to be billed', async () => {
    await open([order(1, 'completed'), order(2, 'cancelled'), order(3, 'confirmed')]);
    expect(element().querySelectorAll('[data-order]').length).toBe(2);
    expect(fixture.componentInstance.selectedId()).toBe(uuid(3));
    expect(element().querySelector('app-order-bill')).not.toBeNull();
  });

  it('starts on the first KOT sent and names each by its printed number', async () => {
    await open([order(4, 'draft'), order(3, 'confirmed'), order(2, 'cancelled'), order(1, 'confirmed')]);
    expect(fixture.componentInstance.selectedId()).toBe(uuid(1));
    expect([...element().querySelectorAll('[data-order]')].map(b => b.textContent!.trim())).toEqual(['KOT 1 · To bill', 'KOT 3 · To bill', 'New items · Not sent']);
  });

  it('reads every page, so no KOT is left unbilled', async () => {
    perms = [];
    await open([order(1, 'completed')]);
    const done = fixture.componentInstance.load();
    http.expectOne(r => isList(r)).flush({ orders: [order(1, 'completed')], offset: 0, limit: 50, hasMore: true });
    await settle();
    http.expectOne(r => isList(r)).flush({ orders: [order(2, 'confirmed')], offset: 1, limit: 50, hasMore: false });
    await done; await settle();
    expect(fixture.componentInstance.orders().map(o => o.id)).toEqual([uuid(2), uuid(1)]);
  });

  it('removes items that were never sent to the kitchen, after asking', async () => {
    await open([order(1, 'draft')]);
    click('[data-action="remove-draft"]'); fixture.detectChanges();
    expect(text()).toContain('cannot be undone');
    click('[data-action="confirm-remove"]');
    const cancel = http.expectOne(r => r.method === 'POST' && r.url.endsWith(`/orders/${uuid(1)}/cancel`));
    expect(cancel.request.body.version).toBe(2);
    cancel.flush({});
    await settle();
    expect(text()).toContain('nothing to bill');
  });

  it('asks for a manager when the person may not remove unsent items', async () => {
    await open([order(1, 'draft')], ['billing:checkout']);
    expect(element().querySelector('[data-action="remove-draft"]')).toBeNull();
    expect(text()).toContain('Ask a manager');
  });
});
