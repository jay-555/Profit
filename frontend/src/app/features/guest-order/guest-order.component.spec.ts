import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { GuestOrderComponent } from './guest-order.component';
import { GuestMenu, GuestOrder, GuestOrderSubmission } from './guest-order.models';
import { GuestOrderService } from './guest-order.service';

const baseMenu: GuestMenu = {
  restaurantName: 'Fixture Restaurant', outletName: 'Main hall', tableLabel: '7', currency: 'INR', orderingNote: null,
  categories: [{ id: 'c', name: 'Mains', items: [
    { id: 'dal', name: 'Dal', description: null, dietaryType: 'veg', isBestseller: false, price: 240, variants: [], groups: [] },
    { id: 'fish', name: 'Fish', description: null, dietaryType: 'non_veg', isBestseller: false, price: 0, variants: [{ id: 'half', name: 'Half', price: 300 }], groups: [] }
  ] }]
};
const order = (id: string, status: GuestOrder['status'] = 'waiting', declineReason: string | null = null): GuestOrder =>
  ({ id, status, subtotal: 240, createdAt: '2026-12-25T10:00:00Z', declineReason, lines: [{ itemName: 'Dal', variantName: null, optionNames: [], quantity: 1, notes: null, unitPrice: 240 }] });
const failure = (status: number, detail: string) => new HttpErrorResponse({ status, error: { detail } });

describe('GuestOrderComponent', () => {
  let api: jasmine.SpyObj<GuestOrderService>;
  let fixture: ComponentFixture<GuestOrderComponent>;

  beforeEach(() => {
    localStorage.clear();
    api = jasmine.createSpyObj<GuestOrderService>('GuestOrderService', ['menu', 'orders', 'place']);
    api.menu.and.resolveTo(baseMenu);
    api.orders.and.resolveTo([]);
    TestBed.configureTestingModule({
      imports: [GuestOrderComponent],
      providers: [
        { provide: GuestOrderService, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ token: 'code' }) } } }
      ]
    });
  });

  const settle = async () => { for (let i = 0; i < 3; i++) { fixture.detectChanges(); await fixture.whenStable(); } fixture.detectChanges(); };
  const open = async () => { fixture = TestBed.createComponent(GuestOrderComponent); await settle(); };
  const page = () => fixture.nativeElement as HTMLElement;
  const add = (name: string) => page().querySelector<HTMLButtonElement>(`[aria-label="Add ${name}"]`)!;

  it('retries failed initial history on foreground, then stops when no order is waiting', async () => {
    const hidden = spyOnProperty(document, 'hidden', 'get').and.returnValue(true);
    api.orders.and.rejectWith(failure(503, 'Try again'));
    await open();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(api.orders).toHaveBeenCalledTimes(1);
    api.orders.and.resolveTo([]);
    hidden.and.returnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(api.orders).toHaveBeenCalledTimes(2);
  });

  it('shows the table and menu, and filters to veg dishes', async () => {
    await open();
    expect(page().textContent).toContain('Table 7');
    expect(add('Fish')).not.toBeNull();
    fixture.componentInstance.vegOnly.set(true);
    await settle();
    expect(add('Fish')).toBeNull();
    expect(add('Dal')).not.toBeNull();
  });

  it('sends the order once with the total on screen and then shows it waiting', async () => {
    await open();
    add('Dal').click();
    await settle();
    api.place.and.callFake(async (_token, _key, submission) => order(submission.requestId));
    await Promise.all([fixture.componentInstance.send(), fixture.componentInstance.send()]);
    await settle();
    expect(api.place).toHaveBeenCalledTimes(1);
    const [token, key, submission] = api.place.calls.mostRecent().args as [string, string, GuestOrderSubmission];
    expect(token).toBe('code');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(submission.expectedSubtotal).toBe(240);
    expect(page().textContent).toContain('Waiting for staff');
    expect(page().querySelector('.guest-bar')).toBeNull();
  });

  it('treats a lost reply as sent when the order was saved', async () => {
    await open();
    add('Dal').click();
    const id = fixture.componentInstance.cart().requestId;
    api.place.and.rejectWith(failure(0, ''));
    api.orders.and.resolveTo([order(id)]);
    await fixture.componentInstance.send();
    expect(fixture.componentInstance.sendError()).toBeNull();
    expect(fixture.componentInstance.cart().lines).toEqual([]);
  });

  it('keeps the same order id when a failed order is sent again', async () => {
    await open();
    add('Dal').click();
    api.place.and.rejectWith(failure(0, ''));
    await fixture.componentInstance.send();
    await fixture.componentInstance.send();
    const ids = api.place.calls.allArgs().map(args => args[2].requestId);
    expect(ids[0]).toBe(ids[1]);
  });

  it('reloads the menu when prices changed and removes dishes that are gone', async () => {
    await open();
    add('Dal').click();
    api.place.and.rejectWith(failure(409, 'The menu or a price has changed.'));
    api.menu.and.resolveTo({ ...baseMenu, categories: [{ ...baseMenu.categories[0], items: [baseMenu.categories[0].items[1]] }] });
    await fixture.componentInstance.send();
    await settle();
    expect(fixture.componentInstance.sendError()).toContain('price has changed');
    expect(page().textContent).toContain('no longer available and was removed');
    expect(fixture.componentInstance.lines()).toEqual([]);
  });

  it('asks for a size before adding a dish that has one', async () => {
    await open();
    add('Fish').click();
    await settle();
    expect(fixture.componentInstance.cart().lines).toEqual([]);
    page().querySelector<HTMLButtonElement>('app-guest-dish .book-primary')!.click();
    expect(fixture.componentInstance.cart().lines[0]).toEqual(jasmine.objectContaining({ menuItemId: 'fish', variantId: 'half' }));
  });

  it('shows why the table cannot order and blocks adding', async () => {
    api.menu.and.resolveTo({ ...baseMenu, orderingNote: 'The bill for this table is ready.' });
    await open();
    expect(page().textContent).toContain('The bill for this table is ready.');
    expect(add('Dal').disabled).toBeTrue();
  });

  it('shows the reason for a declined order even when the code no longer works', async () => {
    api.menu.and.rejectWith(failure(404, 'This code is not taking orders.'));
    api.orders.and.resolveTo([order('a', 'declined', 'Kitchen closed')]);
    await open();
    expect(page().textContent).toContain('Kitchen closed');
    expect(page().textContent).toContain('This code is not taking orders.');
  });

  it('checks again only while an order is waiting', async () => {
    jasmine.clock().install();
    try {
      api.orders.and.resolveTo([order('a')]);
      fixture = TestBed.createComponent(GuestOrderComponent);
      await fixture.componentInstance.ngOnInit();
      api.orders.calls.reset();
      api.orders.and.resolveTo([order('a', 'accepted')]);
      jasmine.clock().tick(10_000);
      await Promise.resolve();
      await Promise.resolve();
      expect(fixture.componentInstance.orders()[0].status).toBe('accepted');
      jasmine.clock().tick(30_000);
      expect(api.orders).toHaveBeenCalledTimes(1);
    } finally {
      jasmine.clock().uninstall();
    }
  });
});
