import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { GuestOrdersService, WaitingGuestOrder } from '../../core/tenant/guest-orders.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { ToastService } from '../../shared/ui/toast.service';
import { DECLINE_REASONS, GuestOrdersComponent } from './guest-orders.component';

const at = Date.parse('2026-12-25T10:06:30Z');
const order = (over: Partial<WaitingGuestOrder> = {}): WaitingGuestOrder => ({ id: 'a', tableId: 't7', tableLabel: '7', sessionId: null, subtotal: 460,
  createdAt: '2026-12-25T10:00:00Z', expiresAt: '2026-12-25T10:30:00Z', problem: null,
  lines: [{ itemName: 'Pizza', variantName: 'Large', optionNames: ['Thin crust'], quantity: 2, notes: 'No onion', unitPrice: 230 }], ...over });

describe('GuestOrdersComponent', () => {
  let fixture: ComponentFixture<GuestOrdersComponent>;
  let desk: { enabled: ReturnType<typeof signal<boolean>>; orders: ReturnType<typeof signal<WaitingGuestOrder[]>>; checkedAt: ReturnType<typeof signal<number | null>>;
    failed: ReturnType<typeof signal<boolean>>; accept: jasmine.Spy; decline: jasmine.Spy; refresh: jasmine.Spy };
  const root = () => fixture.nativeElement as HTMLElement;
  const action = (name: string) => root().querySelector<HTMLButtonElement>(`[data-action="${name}"]`)!;
  const settle = async () => { await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); };
  const toasts = () => TestBed.inject(ToastService).toasts().map(toast => toast.message);

  beforeEach(() => {
    desk = { enabled: signal(true), orders: signal([order()]), checkedAt: signal<number | null>(at), failed: signal(false),
      accept: jasmine.createSpy('accept').and.resolveTo(), decline: jasmine.createSpy('decline').and.resolveTo(), refresh: jasmine.createSpy('refresh').and.resolveTo() };
    TestBed.configureTestingModule({ imports: [GuestOrdersComponent], providers: [{ provide: GuestOrdersService, useValue: desk },
      { provide: OutletSelectionService, useValue: { selected: signal({ name: 'Main' }) } }] });
    fixture = TestBed.createComponent(GuestOrdersComponent);
    fixture.detectChanges();
  });

  it('shows what the guest ordered and sends it to the kitchen on Accept', async () => {
    const text = root().textContent!;
    for (const part of ['Table 7', 'Accepting opens the table', '6 min ago', '2 ×', 'Pizza (Large)', 'Thin crust', 'Note: No onion', '₹460.00']) expect(text).toContain(part);
    action('accept').click(); await settle();
    expect(desk.accept).toHaveBeenCalledOnceWith('a', false);
    expect(toasts()).toEqual(['Table 7: order sent to the kitchen.']);
    action('accept-print').click(); await settle();
    expect(desk.accept).toHaveBeenCalledWith('a', true);
  });

  it('declines only with a reason for the guest', async () => {
    action('decline').click(); await settle();
    expect(action('confirm-decline').disabled).toBeTrue();
    root().querySelector<HTMLButtonElement>('.go-reasons button')!.click(); await settle();
    action('confirm-decline').click(); await settle();
    expect(desk.decline).toHaveBeenCalledOnceWith('a', DECLINE_REASONS[0]);
  });

  it('leaves only Decline when the order cannot be accepted', async () => {
    desk.orders.set([order({ problem: 'The bill for this table is already printed.' })]); await settle();
    expect(root().textContent).toContain('already printed');
    expect([action('accept').disabled, action('accept-print').disabled, action('decline').disabled]).toEqual([true, true, false]);
  });

  it('says why an accept was refused, on the card or in a message when the order is gone', async () => {
    desk.accept.and.rejectWith(new HttpErrorResponse({ status: 409, error: { detail: 'A price changed after the guest ordered.' } }));
    action('accept').click(); await settle();
    expect(root().querySelector('.go-card [role="alert"]')?.textContent).toContain('A price changed');
    desk.accept.and.rejectWith(new HttpErrorResponse({ status: 409, error: { detail: 'This order was already declined.' } }));
    desk.refresh.and.callFake(async () => desk.orders.set([]));
    action('accept').click(); await settle();
    expect(toasts()).toEqual(['Table 7: This order was already declined.']);
    expect(root().textContent).toContain('No guest orders waiting');
  });

  it('never says nobody is waiting before the first answer, and says when ordering is off', async () => {
    desk.orders.set([]); desk.checkedAt.set(null); await settle();
    expect(root().textContent).toContain('Loading guest orders');
    desk.failed.set(true); await settle();
    expect(root().querySelector('[role="alert"]')?.textContent).toContain('could not be checked');
    expect(root().textContent).not.toContain('No guest orders waiting');
    desk.failed.set(false); desk.checkedAt.set(at); desk.enabled.set(false); await settle();
    expect(root().textContent).toContain('QR ordering is off');
  });
});
