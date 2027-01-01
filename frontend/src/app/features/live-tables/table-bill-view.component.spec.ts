import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed, discardPeriodicTasks, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { SendQueue } from '../ticket/send-queue';
import { CART_STORAGE } from '../ticket/ticket-cart';
import { TableBillViewComponent } from './table-bill-view.component';

describe('Bill view beside the floor', () => {
  const line = (status: string) => ({ itemId: 'i', menuItemId: 'm', variantId: null, itemName: 'Dal Makhani', variantName: null, quantity: 2, notes: null, modifiers: [], modifierOptionIds: [], lineTotal: 240, kitchenStatus: status });
  const ticket = (status = 'served') => ({ sessionId: 's1', sessionOpen: true, billIssued: false, ticketVersion: 1, subtotal: 240, unsentDraftCount: 0,
    rounds: [{ orderId: 'o1', kotNumber: 7, status: 'confirmed', sentBy: 'u', sentAt: null, lines: [line(status)], cancellations: [], prints: [],
      kitchenTickets: [{ id: 'kt', stationId: 'st', stationName: 'Tandoor', status, version: 3 }] }] });
  const billing = ['orders:read', 'menu:read', 'billing:read', 'billing:checkout'];
  let http: HttpTestingController;

  function mount(grants: string[], queued: unknown[] = []) {
    TestBed.configureTestingModule({ imports: [TableBillViewComponent], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: PermissionService, useValue: { hasPermission: (p: string) => grants.includes(p), hasAllPermissions: (ps: string[]) => ps.every(p => grants.includes(p)), permissions: signal(grants) } },
      { provide: CART_STORAGE, useValue: { getItem: () => null, setItem: () => {}, removeItem: () => {} } },
      { provide: SendQueue, useValue: { attach: () => {}, entries: signal(queued) } }] });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(TableBillViewComponent);
    fixture.componentRef.setInput('scope', { tenantId: 't', outletId: 'o', userId: 'u' });
    fixture.componentRef.setInput('table', { tableId: 'x', sessionId: 's1', label: 'T2', areaName: 'Main', guestCount: 3 });
    fixture.detectChanges();
    return fixture;
  }
  function answer(fixture: ReturnType<typeof mount>, status = 'served') {
    http.expectOne(r => r.url.endsWith('/dining/sessions/s1/ticket')).flush(ticket(status)); flushMicrotasks();
    http.expectOne(r => r.url.endsWith('/billing/sessions/s1/bill-request')).flush({ status: 'none' }); flushMicrotasks();
    http.expectOne(r => r.url.endsWith('/billing/sessions/s1/estimate')).flush({ confirmedPayableMinor: 25200, draftSubtotalMinor: 0 }); flushMicrotasks();
    fixture.detectChanges();
  }

  it('shows a served legacy table without probing session billing', fakeAsync(() => {
    const fixture = mount(billing);
    http.expectOne(r => r.url.endsWith('/dining/sessions/s1/ticket')).flush({ ...ticket(), billingMode: 'legacy' });
    flushMicrotasks();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Dal Makhani');
    expect(fixture.nativeElement.textContent).toContain('240.00');
    expect(fixture.nativeElement.querySelector('[data-action="start-billing"]')).not.toBeNull();
    http.verify();
    discardPeriodicTasks();
  }));

  it('shows items by KOT and the total while only reading', fakeAsync(() => {
    const fixture = mount(billing);
    answer(fixture);
    const text = (fixture.nativeElement as HTMLElement).textContent!;
    expect(text).toContain('KOT 7');
    expect(text).toContain('Dal Makhani');
    expect(text).toContain('252.00');
    expect(fixture.nativeElement.querySelector('[data-action="start-billing"]')).not.toBeNull();
    http.verify();
    discardPeriodicTasks();
  }));

  it('shows items without billing buttons or billing calls to staff who cannot bill', fakeAsync(() => {
    const fixture = mount(['orders:read', 'menu:read']);
    http.expectOne(r => r.url.endsWith('/dining/sessions/s1/ticket')).flush(ticket()); flushMicrotasks();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Dal Makhani');
    expect(fixture.nativeElement.querySelector('[data-action="start-billing"]')).toBeNull();
    http.verify();
    discardPeriodicTasks();
  }));

  it('blocks printing while a send for this table is still waiting on the device', fakeAsync(() => {
    const fixture = mount(billing, [{ session: 's1' }]);
    answer(fixture);
    expect((fixture.nativeElement.querySelector('[data-action="start-billing"]') as HTMLButtonElement).disabled).toBeTrue();
    discardPeriodicTasks();
  }));

  it('marks a ready KOT served and reads the table again', fakeAsync(() => {
    const fixture = mount([...billing, 'kot:update_status']);
    answer(fixture, 'ready');
    (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find(b => b.textContent!.includes('Mark Tandoor served'))!.click();
    const serve = http.expectOne(r => r.url.endsWith('/kot/tickets/kt/serve'));
    expect(serve.request.body).toEqual({ version: 3 });
    serve.flush({}); flushMicrotasks();
    answer(fixture);
    discardPeriodicTasks();
  }));

  it('closes the panel when the settled bill asks to leave', fakeAsync(() => {
    const fixture = mount(billing);
    answer(fixture);
    let closed = 0;
    fixture.componentInstance.closed.subscribe(() => closed++);
    fixture.componentInstance.onLeave();
    expect(closed).toBe(1);
    discardPeriodicTasks();
  }));
});
