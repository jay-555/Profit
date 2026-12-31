import { provideHttpClient } from '@angular/common/http';
import { GuestOrdersService } from '../../core/tenant/guest-orders.service';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, input, signal } from '@angular/core';
import { BillSummaryComponent } from './bill-summary.component';
import { SettleNextStore } from './settle-next';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { ToastService } from '../../shared/ui/toast.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { TicketComponent } from './ticket.component';
import { CART_STORAGE } from './ticket.store';
import { lineFor } from './ticket-cart';

const category = { id: 'c1', tenantId: 't', name: 'Mains', isActive: true, archivedAt: null, sortOrder: 1 };
const item = (id: string, name: string, extra = {}) => ({ id, tenantId: 't', categoryId: 'c1', name, description: null, dietaryType: 'veg', basePrice: 120,
  isAvailable: true, archivedAt: null, variants: [], modifierGroups: [], outletOverrides: [], ...extra });

/** The billing section asks the server by itself and has its own tests, so it stands still here. */
@Component({ selector: 'app-bill-summary', standalone: true, template: '{{ lines().length }} to quote' })
class SummaryStub {
  readonly tenantId = input(''); readonly outletId = input(''); readonly sessionId = input(''); readonly lines = input<readonly unknown[]>([]);
  readonly beforeTaxMinor = input(0); readonly revision = input(''); readonly name = input('Total');
  quote() { return { totalMinor: 12000 }; }
}
const stubSummary = () => TestBed.overrideComponent(TicketComponent, { remove: { imports: [BillSummaryComponent] }, add: { imports: [SummaryStub] } });

describe('Table ticket screen', () => {
  let fixture: ComponentFixture<TicketComponent>;
  let http: HttpTestingController;
  let floorFails = false;
  let takeawayReads = 0;
  let query: Record<string, string> = {};
  const grants = signal<string[]>(['orders:read', 'menu:read', 'tables:read', 'orders:create', 'kot:create', 'billing:read']);

  const round = (status: string) => ({ orderId: 'r1', kotNumber: 1, status: 'confirmed', sentBy: 'u', sentAt: null, kitchenTickets: [{ id: 'kt1', stationId: 'st', stationName: 'Tandoor', status: 'queued', version: 0 }], prints: [{ ticketId: 'kt1', jobs: 1, lastStatus: 'queued', lastAt: '2026-12-20T10:00:00Z' }],
    lines: [{ itemId: 'it1', menuItemId: 'i1', variantId: null, itemName: 'Dal Tadka', variantName: null, quantity: 2, notes: null, modifiers: [], modifierOptionIds: [], lineTotal: 240, kitchenStatus: status }],
    cancellations: [{ itemId: 'it0', itemName: 'Masala Chaas', quantity: 1, reasonCode: 'changed_mind', note: null, outcome: 'no_charge', kitchenStatus: 'queued', at: '2026-12-20T10:00:00Z', requestedBy: 'u' }] });

  async function open(kitchenStatus = '', extra: unknown[] = [], menuFailure = 0, menu?: { items?: unknown[]; prices?: unknown }) {
    grants.set(grants());
    TestBed.configureTestingModule({
      imports: [TicketComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: GuestOrdersService, useValue: { enabled: () => false, canDecide: () => false, orders: () => [] } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ sessionId: 's1' }), queryParamMap: convertToParamMap(query) }, paramMap: of(convertToParamMap({ sessionId: 's1' })), queryParamMap: of(convertToParamMap(query)) } },
        { provide: PermissionService, useValue: { hasAllPermissions: (p: string[]) => p.every(x => grants().includes(x)), hasPermission: (p: string) => grants().includes(p), permissions: () => grants() } },
        { provide: TenantService, useValue: { activeTenant: () => ({ tenantId: 't' }) } },
        { provide: OutletSelectionService, useValue: { selected: () => ({ id: 'o', tenantId: 't', isActive: true }) } },
        { provide: AuthService, useValue: { user: () => ({ id: 'u' }) } },
        { provide: LiveTablesService, useValue: { get: () => floorFails ? throwError(() => ({ status: 503 })) : of([{ tableId: 'x', areaId: 'a', areaName: 'Patio', label: 'T4', seats: 4, status: 'occupied', version: 1, sessionId: 's1', guestCount: 3 }]), readTakeaways: () => { takeawayReads++; return of([]); }, readDeliveries: () => of([]) } },
        { provide: CART_STORAGE, useValue: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }],
    });
    TestBed.overrideProvider(LiveTablesRealtimeService, { useValue: { connect: () => () => {} } });
    stubSummary();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TicketComponent);
    fixture.detectChanges();
    await Promise.resolve();
    http.expectOne(r => r.url.endsWith('/dining/sessions/s1/ticket')).flush({ sessionId: 's1', sessionOpen: true, billIssued: false, ticketVersion: 0, subtotal: 0, unsentDraftCount: 0, rounds: [...(kitchenStatus ? [round(kitchenStatus)] : []), ...extra] });
    if (menuFailure) {
      http.expectOne(r => r.url.endsWith('/menu/categories')).flush('no', { status: menuFailure, statusText: 'Forbidden' });
      fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
      for (const req of http.match(r => r.url.endsWith('/dining/waiters'))) req.flush([{ memberId: 'w1', name: 'Meera', role: 'waiter' }]);
      return;
    }
    http.expectOne(r => r.url.endsWith('/menu/categories')).flush([category]);
    http.expectOne(r => r.url.endsWith('/menu/items')).flush(menu?.items ?? [item('i1', 'Dal Tadka'), item('i2', 'Sold Out Curry', { isAvailable: false }), item('i3', 'Fresh Fish', { basePrice: 0, isOpenPrice: true })]);
    http.expectOne(r => r.url.endsWith('/orders/effective-prices')).flush(menu?.prices ?? { variants: [], options: [] });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    for (const req of http.match(r => r.url.endsWith('/dining/waiters'))) req.flush([{ memberId: 'w1', name: 'Meera', role: 'waiter' }]);
    fixture.detectChanges();
  }
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const button = (label: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button, a')).find(b => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

  afterEach(() => { floorFails = false; takeawayReads = 0; query = {}; grants.set(['orders:read', 'menu:read', 'tables:read', 'orders:create', 'kot:create', 'billing:read']); });

  it('keeps the new order layout on a running table, and picking another table goes to that one', async () => {
    await open('queued');
    const el = fixture.nativeElement as HTMLElement, component = fixture.componentInstance;
    expect([...el.querySelectorAll<HTMLButtonElement>('.tk-type button')].map(b => b.textContent + (b.disabled ? ' (grey)' : ''))).toEqual(['Dine-in', 'Takeaway (grey)', 'Delivery (grey)']);
    expect(el.querySelector('.tk-pick span')?.textContent).toBe('Table T4');
    const go = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    component.openTableFromPicker('x');
    expect(go).not.toHaveBeenCalled();
    component.floorTables.update(all => [...all, { ...all[0], tableId: 'free', label: 'T5', status: 'available', sessionId: null }, { ...all[0], tableId: 'busy', label: 'T6', sessionId: 's6' }]);
    component.openTableFromPicker('free');
    expect(go).toHaveBeenCalledWith(['/pos'], { queryParams: { table: 'free' } });
    component.openTableFromPicker('busy');
    expect(go).toHaveBeenCalledWith(['/ticket/session', 's6'], { queryParams: { outlet: 'o' } });
  });

  it('offers to free a table when every dish was cancelled, in place of Settle', async () => {
    grants.update(g => [...g, 'tables:manage', 'billing:checkout', 'payments:record']);
    await open('queued');
    const component = fixture.componentInstance, t = component.store.ticket()!;
    expect(component.canFreeTable()).toBeFalse();
    component.store.ticket.set({ ...t, rounds: t.rounds.map(r => ({ ...r, status: 'cancelled', lines: [] })) });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(component.canPrintNow()).toBeFalse();
    expect(el.querySelector('[data-action="free-table"]')?.textContent).toContain('Free table');
    expect(el.querySelector('[data-action="quick-settle"]')).toBeNull();
    expect(text()).toContain('Every dish was cancelled. Nothing to bill.');
    // Staff who may not free tables do not get the button.
    grants.update(g => g.filter(x => x !== 'tables:manage')); fixture.detectChanges();
    expect(el.querySelector('[data-action="free-table"]')).toBeNull();
  });

  it('says the table is free when its bill was paid on another device, and starts the next order there', async () => {
    await open('served');
    const component = fixture.componentInstance, el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-note="visit-closed"]')).toBeNull();
    component.store.ticket.set({ ...component.store.ticket()!, sessionOpen: false, billIssued: true });
    fixture.detectChanges();
    expect(el.querySelector('[data-note="visit-closed"]')?.textContent).toContain('This order is closed and Table T4 is free');
    component.store.add(lineFor(component.dishes()[0], null, [])); fixture.detectChanges();
    expect(component.readyToSend()).toBeFalse();
    const go = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    el.querySelector<HTMLButtonElement>('[data-action="new-order-here"]')!.click();
    expect(go).toHaveBeenCalledWith(['/pos'], { queryParams: { table: 'x' } });
  });

  it('marks the waiting dish that sold out', async () => {
    await open();
    const component = fixture.componentInstance;
    const [fresh, gone] = ['i1', 'i2'].map(id => component.dishes().find(d => d.id === id)!);
    component.store.add(lineFor(fresh, null, [])); fixture.detectChanges();
    expect(text()).not.toContain('Sold out. Remove it');
    component.store.add(lineFor(gone, null, [])); fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.tk-gone').length).toBe(1);
    expect((fixture.nativeElement as HTMLElement).querySelector('.tk-line .tk-gone')?.textContent).toContain('Sold out. Remove it to send the rest.');
  });

  it('lists the categories with dish counts and filters by the one picked', async () => {
    await open();
    const cats = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.tk-cats button'));
    expect(cats().map(b => Array.from(b.children).map(x => x.textContent?.trim()))).toEqual([['All dishes', '3'], ['Mains', '3']]);
    cats()[1].click(); fixture.detectChanges();
    expect(fixture.componentInstance.category()).toBe('c1');
    expect(cats()[1].getAttribute('aria-pressed')).toBe('true');
    expect(cats()[0].getAttribute('aria-pressed')).toBe('false');
    expect(fixture.nativeElement.querySelectorAll('.tk-dish').length).toBe(3);
  });

  const favourites = (itemIds: string[], available = true) =>
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/menu/favourites')).flush({ available, itemIds });
  const catNames = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.tk-cats button span')).map(x => x.textContent?.trim());

  it('shows the outlet favourites first and lists only those dishes', async () => {
    await open();
    favourites(['i2']); fixture.detectChanges();
    expect(catNames()).toEqual(['★ Favourites', 'All dishes', 'Mains']);
    expect(fixture.componentInstance.category()).toBe('favourites');
    expect(fixture.nativeElement.querySelector('.tk-fav')?.getAttribute('aria-pressed')).toBe('true');
    expect(fixture.nativeElement.querySelectorAll('.tk-dish').length).toBe(1);
  });

  it('opens on Favourites when the outlet has favourites, and staff can still switch categories', async () => {
    await open();
    favourites(['i1']); fixture.detectChanges();
    expect(fixture.componentInstance.category()).toBe('favourites');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Dal Tadka');
    expect(fixture.nativeElement.querySelectorAll('.tk-dish').length).toBe(1);
    const allDishes = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.tk-cats button')).find(b => b.textContent?.includes('All dishes'))!;
    allDishes.click(); fixture.detectChanges();
    expect(fixture.componentInstance.category()).toBe('');
    expect(fixture.nativeElement.querySelectorAll('.tk-dish').length).toBe(3);
  });

  it('opens on All dishes when the outlet has no favourites', async () => {
    await open();
    favourites([]); fixture.detectChanges();
    expect(catNames()).toEqual(['★ Favourites', 'All dishes', 'Mains']);
    expect(fixture.componentInstance.category()).toBe('');
    const allDishes = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.tk-cats button')).find(b => b.textContent?.includes('All dishes'))!;
    expect(allDishes.getAttribute('aria-pressed')).toBe('true');
    expect(fixture.nativeElement.querySelectorAll('.tk-dish').length).toBe(3);
  });

  it('keeps favourites off the screen until the database has them', async () => {
    await open();
    favourites([], false); fixture.detectChanges();
    expect(catNames()).toEqual(['All dishes', 'Mains']);
    expect(fixture.componentInstance.category()).toBe('');
  });

  it('does not jump to Favourites after staff already picked a category', async () => {
    await open();
    const mains = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.tk-cats button')).find(b => b.textContent?.includes('Mains'))!;
    mains.click(); fixture.detectChanges();
    favourites(['i1']); fixture.detectChanges();
    expect(fixture.componentInstance.category()).toBe('c1');
  });

  it('lets a menu manager star a dish without adding it to the order, and undoes a failed save', async () => {
    grants.set([...grants(), 'menu:manage']);
    await open();
    favourites([]); fixture.detectChanges();
    button('Edit favourites')!.click(); fixture.detectChanges();
    const dish = () => fixture.nativeElement.querySelector('.tk-dish') as HTMLButtonElement;
    dish().click(); fixture.detectChanges();
    expect(dish().getAttribute('aria-pressed')).toBe('true');
    expect(fixture.componentInstance.store.cart().lines.length).toBe(0);
    http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/menu/favourites/i1')).flush('no', { status: 500, statusText: 'Error' });
    await fixture.whenStable(); fixture.detectChanges();
    expect(dish().getAttribute('aria-pressed')).toBe('false');
  });

  it('does not offer editing to staff who cannot manage the menu', async () => {
    await open();
    favourites(['i1']); fixture.detectChanges();
    expect(button('Edit favourites')).toBeUndefined();
  });

  it('searches the whole menu whichever category is picked', async () => {
    await open();
    const c = fixture.componentInstance;
    c.pickCategory('another-category');
    expect(c.visible().length).toBe(0);
    c.search.set('dal');
    expect(c.visible().map(d => d.name)).toEqual(['Dal Tadka']);
    c.pickCategory('');
    expect(c.search()).toBe('');
    expect(c.visible().length).toBe(3);
  });

  const codedMenu = {
    items: [
      item('i1', 'Dal Tadka', { shortCode: '12' }),
      item('i2', 'Paneer Tikka', { shortCode: 'PTK' }),
      item('i3', 'PTK Platter', { shortCode: 'PLT' }),
      item('i4', 'Masala Dosa', { shortCode: 'MD', variants: [{ id: 'v1', tenantId: 't', menuItemId: 'i4', name: 'Regular', price: 90, costPrice: 0, sku: null, sortOrder: 0, isAvailable: true }] }),
      item('i5', 'Fresh Fish', { shortCode: 'FF', basePrice: 0, isOpenPrice: true }),
    ],
    prices: { variants: [{ id: 'v1', price: 90, isAvailable: true }], options: [] },
  };
  const typeSearch = (value: string) => {
    const input = (fixture.nativeElement as HTMLElement).querySelector('.tk-search') as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    return input;
  };
  const pressEnter = (input: HTMLInputElement) => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
  };

  it('lists an exact short-code match first, ignoring case', async () => {
    await open('', [], 0, codedMenu);
    typeSearch('ptk');
    expect(fixture.componentInstance.visible().map(d => d.name)).toEqual(['Paneer Tikka', 'PTK Platter']);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('PTK');
  });

  it('adds the top exact-code match with quantity 1 when Enter is pressed, then clears and focuses search', async () => {
    await open('', [], 0, codedMenu);
    const input = typeSearch('ptk');
    pressEnter(input);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.store.cart().lines.map(l => ({ name: l.name, quantity: l.quantity }))).toEqual([{ name: 'Paneer Tikka', quantity: 1 }]);
    expect(fixture.componentInstance.search()).toBe('');
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
  });

  it('adds a numeric short code with Enter', async () => {
    await open('', [], 0, codedMenu);
    pressEnter(typeSearch('12'));
    expect(fixture.componentInstance.store.cart().lines[0]?.name).toBe('Dal Tadka');
  });

  it('opens the options dialog on Enter when the dish needs a size', async () => {
    await open('', [], 0, codedMenu);
    pressEnter(typeSearch('md'));
    expect(fixture.componentInstance.choice()?.dish.name).toBe('Masala Dosa');
    expect(fixture.componentInstance.store.cart().lines.length).toBe(0);
    expect(fixture.componentInstance.search()).toBe('md');
    (Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(b => b.textContent?.trim().startsWith('Add ·')) as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.store.cart().lines[0]?.name).toBe('Masala Dosa');
    expect(fixture.componentInstance.search()).toBe('');
    expect(document.activeElement).toBe((fixture.nativeElement as HTMLElement).querySelector('.tk-search'));
  });

  it('opens the price dialog on Enter when the dish has an open price', async () => {
    await open('', [], 0, codedMenu);
    pressEnter(typeSearch('ff'));
    expect(fixture.componentInstance.choice()?.dish.name).toBe('Fresh Fish');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Price for one');
    expect(fixture.componentInstance.store.cart().lines.length).toBe(0);
  });

  it('adds the only name match on Enter when no short code is exact', async () => {
    await open('', [], 0, codedMenu);
    pressEnter(typeSearch('dal'));
    expect(fixture.componentInstance.store.cart().lines[0]?.name).toBe('Dal Tadka');
    expect(fixture.componentInstance.search()).toBe('');
  });

  it('does not add on Enter when several dishes match the name and no code is exact', async () => {
    await open('', [], 0, codedMenu);
    pressEnter(typeSearch('a'));
    expect(fixture.componentInstance.store.cart().lines.length).toBe(0);
    expect(fixture.componentInstance.search()).toBe('a');
  });

  it('says which menu call was refused when a login cannot read the menu', async () => {
    await open('', [], 403);
    expect(text()).toContain('The menu could not be loaded');
    expect(text()).toContain('403 menu/categories');
    expect(text()).toContain('not allowed');
  });

  it('still shows the menu when the table list cannot be read', async () => {
    floorFails = true;
    await open();
    expect(text()).toContain('Dal Tadka');
    expect(text()).not.toContain('could not be loaded');
  });

  it('shows the table, the menu and the two send buttons, with KOT & Print as the main one', async () => {
    await open();
    expect(text()).toContain('T4');
    expect(text()).toContain('Patio');
    expect(text()).toContain('Dal Tadka');
    expect(button('KOT')).toBeTruthy();
    expect(button('KOT & Print')?.classList).toContain('tk-primary');
  });
  it('keeps both send buttons off until something is added, then adds a dish with one tap', async () => {
    await open();
    expect(button('KOT')!.disabled).toBeTrue();
    (Array.from(fixture.nativeElement.querySelectorAll('.tk-dish')) as HTMLButtonElement[]).find(b => b.textContent?.includes('Dal Tadka'))!.click();
    fixture.detectChanges();
    expect(button('KOT')!.disabled).toBeFalse();
    expect(text()).toContain('Total');
  });
  it('does not let a sold-out dish be added', async () => {
    await open();
    const sold = (Array.from(fixture.nativeElement.querySelectorAll('.tk-dish')) as HTMLButtonElement[]).find(b => b.textContent?.includes('Sold Out'))!;
    expect(sold.disabled).toBeTrue();
    expect(sold.textContent).toContain('Sold out');
  });
  it('sends the new items with a print request when KOT & Print is tapped', async () => {
    await open();
    (fixture.nativeElement.querySelector('.tk-dish') as HTMLButtonElement).click();
    fixture.detectChanges();
    button('KOT & Print')!.click();
    const req = http.expectOne(r => r.url.endsWith('/dining/sessions/s1/rounds'));
    expect(req.request.body.print).toBeTrue();
    expect(req.request.body.lines.length).toBe(1);
    req.flush({ replayed: false, ticket: { sessionId: 's1', sessionOpen: true, billIssued: false, ticketVersion: 1, subtotal: 120, unsentDraftCount: 0, rounds: [] } }, { status: 201, statusText: 'Created' });
  });
  const addDal = () => { (fixture.nativeElement.querySelector('.tk-dish') as HTMLButtonElement).click(); fixture.detectChanges(); };
  const q = <T extends Element>(sel: string) => (fixture.nativeElement as HTMLElement).querySelector(sel) as unknown as T;

  it('asks for the price of an open price dish, then lets staff change it before sending', async () => {
    await open();
    const fish = (Array.from(fixture.nativeElement.querySelectorAll('.tk-dish')) as HTMLButtonElement[]).find(b => b.textContent?.includes('Fresh Fish'))!;
    expect(fish.textContent).toContain('Open price');
    fish.click(); fixture.detectChanges();
    const price = () => q<HTMLInputElement>('input[inputmode="decimal"]');
    const type = (value: string) => { price().value = value; price().dispatchEvent(new Event('input')); fixture.detectChanges(); };
    const add = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(b => b.textContent?.trim().startsWith('Add ·'))!;
    expect(add().disabled).toBeTrue();
    type('0');
    expect(add().disabled).toBeTrue();
    expect(text()).toContain('Enter a price above zero');
    type('350');
    add().click(); fixture.detectChanges();
    expect(q<HTMLElement>('.tk-total').textContent).toContain('350.00');

    q<HTMLButtonElement>('button[aria-label="Change price of Fresh Fish"]').click(); fixture.detectChanges();
    expect(price().value).toBe('350');
    type('425.50');
    button('Set price')!.click(); fixture.detectChanges();
    expect(q<HTMLElement>('.tk-total').textContent).toContain('425.50');

    button('KOT')!.click();
    const req = http.expectOne(r => r.url.endsWith('/dining/sessions/s1/rounds'));
    expect(req.request.body.lines[0].unitPrice).toBe(425.5);
    expect(req.request.body.expectedSubtotal).toBe(425.5);
  });
  it('does not ask for takeaway tokens when the ticket belongs to a table', async () => {
    await open();
    expect(takeawayReads).toBe(0);
    expect(text()).toContain('T4');
  });
  it('removes an item with one tap on the cross, keeping minus and plus', async () => {
    await open();
    addDal();
    expect(q<HTMLButtonElement>('button[aria-label="One less Dal Tadka"]')).toBeTruthy();
    expect(q<HTMLButtonElement>('button[aria-label="One more Dal Tadka"]')).toBeTruthy();
    q<HTMLButtonElement>('button.tk-x').click();
    fixture.detectChanges();
    expect(text()).toContain('Tap a dish to add it.');
  });
  it('lets staff type the quantity and puts the old number back when it is not a whole number from 1 to 99', async () => {
    await open();
    addDal();
    const input = () => q<HTMLInputElement>('input.tk-qty');
    input().value = '12'; input().dispatchEvent(new Event('change')); fixture.detectChanges();
    expect(input().value).toBe('12');
    expect(text()).toContain('1,440');
    input().value = '0'; input().dispatchEvent(new Event('change')); fixture.detectChanges();
    expect(input().value).toBe('12');
    input().value = '2.5'; input().dispatchEvent(new Event('change')); fixture.detectChanges();
    expect(input().value).toBe('12');
    input().value = '120'; input().dispatchEvent(new Event('change')); fixture.detectChanges();
    expect(input().value).toBe('12');
  });
  it('keeps the note box and chips off the row and opens a Notes dialog with a dropdown and free text', async () => {
    await open();
    addDal();
    expect(q('.tk-line .tk-chips')).toBeNull();
    expect(q('.tk-notes')).toBeNull();
    const notes = Array.from(fixture.nativeElement.querySelectorAll('button.tk-note-icon') as NodeListOf<HTMLButtonElement>).find(b => b.getAttribute('aria-label') === 'Note for Dal Tadka')!;
    notes.click(); fixture.detectChanges();
    const select = q<HTMLSelectElement>('app-modal select');
    expect(Array.from(select.options).map(o => o.text)).toContain('Less spicy');
    select.value = 'Less spicy'; select.dispatchEvent(new Event('change')); fixture.detectChanges();
    const area = q<HTMLTextAreaElement>('app-modal textarea');
    expect(area.value).toBe('Less spicy');
    area.value = 'Less spicy, table near window'; area.dispatchEvent(new Event('input')); fixture.detectChanges();
    button('Done')!.click(); fixture.detectChanges();
    expect(text()).toContain('Less spicy, table near window');
    expect(q('.tk-line .tk-note-icon.on')).toBeTruthy();
    expect(text()).not.toContain('Repeat last round');
  });
  it('sends one note per dish and one note for the whole order', async () => {
    await open();
    addDal();
    const noteBtn = (label: string) => fixture.nativeElement.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
    const write = (value: string) => { const a = q<HTMLTextAreaElement>('app-modal textarea'); a.value = value; a.dispatchEvent(new Event('input')); fixture.detectChanges(); button('Done')!.click(); fixture.detectChanges(); };
    noteBtn('Note for Dal Tadka').click(); fixture.detectChanges(); write('No onion');
    noteBtn('Note for the whole order').click(); fixture.detectChanges(); write('Birthday table');
    button('KOT & Print')!.click();
    const req = http.expectOne(r => r.url.endsWith('/dining/sessions/s1/rounds'));
    expect(req.request.body.lines[0].notes).toBe('No onion | ORDER: Birthday table');
    req.flush({ replayed: false, ticket: { sessionId: 's1', sessionOpen: true, billIssued: false, ticketVersion: 1, subtotal: 120, unsentDraftCount: 0, rounds: [] } }, { status: 201, statusText: 'Created' });
  });
  it('puts guests and the order note above the dishes, and the note on the dish name', async () => {
    await open();
    expect(q('.tk-ticket .tk-details .tk-guests')).toBeTruthy();
    expect(q('.tk-head .tk-guests')).toBeNull();
    expect(q<HTMLButtonElement>('button[aria-label="Note for the whole order"]').disabled).toBeTrue();
    addDal();
    expect(q<HTMLButtonElement>('button[aria-label="Note for the whole order"]').disabled).toBeFalse();
    expect(q<HTMLElement>('.tk-line button.tk-name').textContent).toContain('Dal Tadka');
  });
  it('hides send buttons from staff who cannot create orders and kitchen tickets', async () => {
    grants.set(['orders:read', 'menu:read', 'tables:read']);
    await open();
    expect(button('KOT')).toBeUndefined();
    expect(button('KOT & Print')).toBeUndefined();
    expect(button('Bill')).toBeUndefined();
  });
  it('keeps the old cluttered controls off the screen', async () => {
    await open();
    for (const gone of ['Save', 'Confirm order', 'Draft', 'Version', 'Audit', 'Cancel order', 'Previous page', 'Next page', 'Dispatch'])
      expect(text()).not.toContain(gone);
  });
  it('lists a cancelled dish struck through with its reason', async () => {
    await open('queued');
    expect(text()).toContain('Masala Chaas');
    expect(text()).toContain('Guest changed mind');
    expect(text()).toContain('not charged');
  });
  it('shows the print state and queues a reprint for staff who can send', async () => {
    await open('queued');
    expect(text()).toContain('Print queued');
    expect((fixture.nativeElement as HTMLElement).querySelector('.tk-print')?.getAttribute('data-print')).toBe('queued');
    button('Reprint')!.click();
    const req = http.expectOne(r => r.url.endsWith('/dining/kot-tickets/kt1/reprint'));
    expect(req.request.body.operationId).toBeTruthy();
    req.flush({ replayed: false, ticket: { sessionId: 's1', sessionOpen: true, billIssued: false, ticketVersion: 3, subtotal: 0, unsentDraftCount: 0, rounds: [] } }, { status: 200, statusText: 'OK' });
  });
  it('marks a sent KOT as Printed or Not printed', async () => {
    const printed = { ...round('queued'), prints: [{ ticketId: 'kt1', jobs: 1, lastStatus: 'printed', lastAt: '2026-12-20T10:00:00Z' }] };
    await open();
    fixture.componentInstance.store.ticket.set({ sessionId: 's1', sessionOpen: true, billIssued: false, ticketVersion: 1, subtotal: 240, unsentDraftCount: 0, rounds: [printed] });
    fixture.detectChanges();
    expect(text()).toContain('Printed');
    expect(text()).not.toContain('Not printed');
    expect((fixture.nativeElement as HTMLElement).querySelector('.tk-print')?.getAttribute('data-print')).toBe('printed');

    const unprinted = { ...round('queued'), prints: [] };
    fixture.componentInstance.store.ticket.set({ sessionId: 's1', sessionOpen: true, billIssued: false, ticketVersion: 1, subtotal: 240, unsentDraftCount: 0, rounds: [unprinted] });
    fixture.detectChanges();
    expect(text()).toContain('Not printed');
    expect((fixture.nativeElement as HTMLElement).querySelector('.tk-print')?.getAttribute('data-print')).toBe('not_printed');
  });
  it('hides Reprint from staff who cannot send to the kitchen', async () => {
    grants.set(['orders:read', 'menu:read', 'tables:read']);
    await open('queued');
    expect(button('Reprint')).toBeUndefined();
  });
  it('lets a waiter cancel before cooking with just a reason and no manager approval', async () => {
    grants.set([...grants(), 'orders:update']);
    await open('queued');
    ((fixture.nativeElement as HTMLElement).querySelector('.tk-cancel') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text()).toContain('Why?');
    expect(text()).not.toContain('Manager approval');
    expect(text()).not.toContain('Charge the guest');
  });
  it('asks for a manager approval and the charge choice once cooking has started', async () => {
    grants.set([...grants(), 'orders:update']);
    await open('preparing');
    ((fixture.nativeElement as HTMLElement).querySelector('.tk-cancel') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text()).toContain('Manager approval');
    expect(text()).toContain('Charge the guest');
  });
  it('does not ask a manager who holds the cancel right to approve their own cancel', async () => {
    grants.set([...grants(), 'orders:update', 'orders:cancel']);
    await open('preparing');
    ((fixture.nativeElement as HTMLElement).querySelector('.tk-cancel') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text()).not.toContain('Manager approval');
  });
  it('sends the cancel with the reason and the approver, then closes', async () => {
    grants.set([...grants(), 'orders:update']);
    await open('preparing');
    ((fixture.nativeElement as HTMLElement).querySelector('.tk-cancel') as HTMLButtonElement).click();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    (root.querySelector('input[name="cancel-reason"]') as HTMLInputElement).dispatchEvent(new Event('change'));
    const [employee, pin] = Array.from(root.querySelectorAll('input[type="text"], input[type="password"]')).filter(i => (i as HTMLInputElement).closest('fieldset')?.textContent?.includes('Manager approval')) as HTMLInputElement[];
    employee.value = 'EMP-7'; employee.dispatchEvent(new Event('input'));
    pin.value = '123456'; pin.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Cancel item')!.click();
    const req = http.expectOne(r => r.url.endsWith('/dining/order-items/it1/cancel'));
    expect(req.request.body).toEqual(jasmine.objectContaining({ quantity: 2, reasonCode: 'changed_mind', outcome: 'no_charge', approverEmployeeId: 'EMP-7', approverPin: '123456' }));
    req.flush({ replayed: false, ticket: { sessionId: 's1', sessionOpen: true, billIssued: false, ticketVersion: 2, subtotal: 0, unsentDraftCount: 0, rounds: [] } }, { status: 200, statusText: 'OK' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(text()).not.toContain('Manager approval');
  });
  it('lists older unsent items on the table and sends them to the kitchen', async () => {
    const older = { orderId: 'old1', kotNumber: 0, status: 'draft', sentBy: 'u', sentAt: null, kitchenTickets: [], prints: [], cancellations: [],
      lines: [{ itemId: 'o1', menuItemId: 'i1', variantId: null, itemName: 'Paneer Tikka', variantName: null, quantity: 3, notes: null, modifiers: [], modifierOptionIds: [], lineTotal: 450, kitchenStatus: 'queued' }] };
    await open('preparing', [older]);
    expect(text()).toContain('Not sent yet');
    expect(text()).toContain('3 × Paneer Tikka');
    expect(text()).toContain('KOT #1');
    expect(text()).not.toContain('KOT #0');
    const kot = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.tk-older button')).find(b => b.textContent?.trim() === 'KOT & Print') as HTMLButtonElement;
    kot.click();
    const req = http.expectOne(r => r.url.endsWith('/dining/sessions/s1/rounds/old1/send'));
    expect(req.request.body).toEqual({ print: true });
    req.flush({ replayed: false, ticket: { sessionId: 's1', sessionOpen: true, billIssued: false, ticketVersion: 5, subtotal: 450, unsentDraftCount: 0, rounds: [{ ...older, status: 'confirmed', kotNumber: 2 }] } }, { status: 201, statusText: 'Created' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(text()).not.toContain('Not sent yet');
    expect(text()).toContain('KOT #2');
  });
  it('shows a plain access message instead of the screen without read access', async () => {
    grants.set(['menu:read']);
    TestBed.configureTestingModule({ imports: [TicketComponent], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ sessionId: 's1' }), queryParamMap: convertToParamMap({}) }, paramMap: of(convertToParamMap({ sessionId: 's1' })), queryParamMap: of(convertToParamMap({})) } },
      { provide: PermissionService, useValue: { hasAllPermissions: () => false, hasPermission: () => false } },
      { provide: TenantService, useValue: { activeTenant: () => null } }, { provide: OutletSelectionService, useValue: { selected: () => null } },
      { provide: AuthService, useValue: { user: () => null } }] });
    const f = TestBed.createComponent(TicketComponent);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('do not have access');
  });
  it('opens the bill straight away when the floor sent a "Bill printed" table, and only once', async () => {
    query = { outlet: 'o', bill: '1' };
    await open();
    const component = fixture.componentInstance;
    expect(component.billOpen()).toBeTrue();
    expect((fixture.nativeElement as HTMLElement).querySelector('app-table-bill')).not.toBeNull();
    http.match(() => true).forEach(r => r.flush(null, { status: 503, statusText: 'Unavailable' }));
    component.billOpen.set(false); fixture.detectChanges(); await fixture.whenStable();
    expect(component.billOpen()).toBeFalse();
  });

  it('does not open the bill for staff without billing access', async () => {
    query = { bill: '1' };
    grants.set(['orders:read', 'menu:read', 'tables:read']);
    await open();
    expect(fixture.componentInstance.billOpen()).toBeFalse();
  });

  it('returns to Live tables after a dine-in bill is settled', async () => {
    await open();
    const router = TestBed.inject(Router);
    const go = spyOn(router, 'navigateByUrl').and.resolveTo(true);
    fixture.componentInstance.billOpen.set(true);
    fixture.componentInstance.returnAfterSettle();
    expect(fixture.componentInstance.billOpen()).toBeFalse();
    expect(go).toHaveBeenCalledWith('/live-tables');
  });

  it('returns to the takeaway list after a takeaway bill is settled', async () => {
    await open();
    const router = TestBed.inject(Router);
    const go = spyOn(router, 'navigate').and.resolveTo(true);
    fixture.componentInstance.table.set(null);
    fixture.componentInstance.takeaway.set({ sessionId: 's1', tokenNumber: 4, serviceDate: '2026-12-24', openedAt: '2026-12-24T10:00:00Z', customerName: null });
    fixture.componentInstance.returnAfterSettle();
    expect(go).toHaveBeenCalledWith(['/pos'], { queryParams: { mode: 'takeaway' } });
  });

  it('adds an open item with a custom name, price, quantity and station', async () => {
    grants.set(['orders:read', 'menu:read', 'tables:read', 'orders:create', 'kot:create', 'billing:read', 'orders:open_item']);
    await open();
    expect(button('+ Add open item')).toBeTruthy();
    button('+ Add open item')!.click();
    fixture.detectChanges();
    await Promise.resolve();
    http.expectOne(r => r.url.endsWith('/kitchen-stations')).flush([
      { id: 'st0', tenantId: 't', outletId: 'o', name: 'Tandoor', sortOrder: 0, isActive: true, createdAt: '', updatedAt: '' },
      { id: 'st1', tenantId: 't', outletId: 'o', name: 'Main kitchen', sortOrder: 1, isActive: true, createdAt: '', updatedAt: '' }
    ]);
    http.expectOne(r => r.url.endsWith('/dining/open-items')).flush([]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const name = q<HTMLInputElement>('app-modal input[maxlength="200"]');
    name.value = 'Chef special'; name.dispatchEvent(new Event('input'));
    const price = q<HTMLInputElement>('app-modal input[inputmode="decimal"]');
    price.value = '180'; price.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Add to order')!.click();
    fixture.detectChanges();
    expect(text()).toContain('Chef special');
    expect(text()).toContain('Open item');
    button('KOT')!.click();
    const req = http.expectOne(r => r.url.endsWith('/dining/sessions/s1/rounds'));
    expect(req.request.body.lines[0]).toEqual(jasmine.objectContaining({ openItemName: 'Chef special', stationId: 'st1', unitPrice: 180, quantity: 1 }));
  });

  it('adds an open item used before with one tap', async () => {
    grants.set(['orders:read', 'menu:read', 'tables:read', 'orders:create', 'kot:create', 'billing:read', 'orders:open_item']);
    await open();
    button('+ Add open item')!.click();
    fixture.detectChanges();
    await Promise.resolve();
    http.expectOne(r => r.url.endsWith('/kitchen-stations')).flush([
      { id: 'st1', tenantId: 't', outletId: 'o', name: 'Main kitchen', sortOrder: 0, isActive: true, createdAt: '', updatedAt: '' }
    ]);
    http.expectOne(r => r.url.endsWith('/dining/open-items')).flush([{ name: 'Birthday cake', price: 450 }]);
    await fixture.whenStable();
    fixture.detectChanges();
    q<HTMLButtonElement>('.tk-past button').click();
    fixture.detectChanges();
    button('KOT')!.click();
    const req = http.expectOne(r => r.url.endsWith('/dining/sessions/s1/rounds'));
    expect(req.request.body.lines[0]).toEqual(jasmine.objectContaining({ openItemName: 'Birthday cake', stationId: 'st1', unitPrice: 450, quantity: 1 }));
  });

  it('hides Open item when the role cannot add one', async () => {
    await open();
    expect(button('+ Add open item')).toBeUndefined();
  });

  describe('prices for the place', () => {
    const menu = {
      items: [item('i1', 'Dal Tadka', { packingCharge: 10 }), item('i2', 'Poha')],
      prices: { variants: [], options: [], areaPrices: [{ areaId: 'a', menuItemId: 'i1', variantId: null, price: 150 }, { areaId: 'b', menuItemId: 'i1', variantId: null, price: 170 }],
        notOnSale: [{ menuItemId: 'i2', servedAt: 'Breakfast 07:00 to 11:00' }] },
    };
    const dish = (name: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.tk-dish')).find(b => b.textContent?.includes(name))!;

    it('shows and sends the area price of the table, and says when a timed dish is served', async () => {
      await open('', [], 0, menu);
      expect(dish('Dal Tadka').textContent).toContain('₹150');
      expect(dish('Poha').textContent).toContain('Breakfast 07:00 to 11:00');
      expect(dish('Poha').disabled).toBeTrue();
      dish('Dal Tadka').click(); fixture.detectChanges();
      button('KOT')!.click();
      expect(http.expectOne(r => r.url.endsWith('/dining/sessions/s1/rounds')).request.body.expectedSubtotal).toBe(150);
    });

    it('charges the takeaway price on a takeaway, and not what the dish costs at a table', async () => {
      await open('', [], 0, { ...menu, prices: { ...menu.prices, orderPrices: [{ orderType: 'takeaway', menuItemId: 'i1', variantId: null, price: 125 }, { orderType: 'delivery', menuItemId: 'i1', variantId: null, price: 145 }] } });
      dish('Dal Tadka').click(); fixture.detectChanges();
      expect(fixture.componentInstance.store.total()).toBe(150);
      fixture.componentInstance.takeaway.set({ sessionId: 's1', tokenNumber: 4, serviceDate: '', openedAt: '', customerName: null });
      fixture.detectChanges();
      expect(fixture.componentInstance.store.total()).toBe(135);
    });

    it('adds packing to items already waiting once the order turns out to be a takeaway', async () => {
      await open('', [], 0, menu);
      dish('Dal Tadka').click(); fixture.detectChanges();
      expect(fixture.componentInstance.store.total()).toBe(150);
      fixture.componentInstance.takeaway.set({ sessionId: 's1', tokenNumber: 4, serviceDate: '', openedAt: '', customerName: null });
      fixture.detectChanges();
      expect(fixture.componentInstance.store.total()).toBe(130);
    });
  });

  it('offers Print bill to billing staff and opens the bill without leaving the order', async () => {
    grants.set([...grants(), 'billing:checkout']);
    await open('served');
    button('Print bill')!.click(); fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/billing/sessions/s1/bill-request'));
    const box = fixture.nativeElement.querySelector('app-quick-bill') as HTMLElement;
    expect(box.textContent).toContain('Bill · Table T4');
    fixture.componentInstance.billPrinted(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-quick-bill')).toBeNull();
    // The order is read again, because a printed bill locks it.
    http.expectOne(r => r.url.endsWith('/dining/sessions/s1/ticket'));
  });

  it('hides Print bill from staff who can only read bills', async () => {
    await open('served');
    expect(button('Bill')).toBeTruthy();
    expect(button('Print bill')).toBeUndefined();
  });

  it('opens the payment dialog in one tap for staff who may take payment and close the bill', async () => {
    grants.set([...grants(), 'billing:checkout', 'payments:collect', 'billing:settle']);
    await open('served');
    const el = fixture.nativeElement as HTMLElement;
    expect(Array.from(el.querySelectorAll('.tk-foot button')).map(b => b.textContent!.trim().split(' ')[0])).toEqual(['Print', 'Settle']);
    el.querySelector<HTMLButtonElement>('[data-action="quick-settle"]')!.click(); fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/billing/sessions/s1/bill-request'));
    expect(el.querySelector('app-quick-bill app-table-bill')).not.toBeNull();
    expect(fixture.componentInstance.printOrder()?.settle).toBeTrue();
    fixture.componentInstance.closePrint(); fixture.detectChanges();
    expect(el.querySelector('app-quick-bill')).toBeNull();
  });

  it('shows the KOT buttons while there is something to send, and the bill buttons after it', async () => {
    grants.set([...grants(), 'billing:checkout', 'payments:collect', 'billing:settle']);
    await open('served');
    expect(button('KOT')).toBeUndefined();
    fixture.componentInstance.tapDish(fixture.componentInstance.dishes()[0]); fixture.detectChanges();
    expect(button('KOT')).toBeTruthy(); expect(button('KOT & Print')).toBeTruthy();
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-action="quick-settle"]')).toBeNull();
    expect(button('Print bill')).toBeUndefined();
  });

  it('says once when every dish of a KOT has the same status', async () => {
    await open('served');
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.tk-status').length).toBe(1);
    const c = fixture.componentInstance, t = c.store.ticket()!, r = t.rounds[0];
    c.store.ticket.set({ ...t, rounds: [{ ...r, lines: [r.lines[0], { ...r.lines[0], itemId: 'it2', kitchenStatus: 'ready' }] }] }); fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.tk-sent-lines .tk-status').length).toBe(2);
  });

  it('offers printing but no way to settle until a dine-in table has been served', async () => {
    grants.set([...grants(), 'billing:checkout', 'payments:collect', 'billing:settle']);
    await open('queued');
    expect(button('Print bill')).toBeTruthy();
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-action="quick-settle"]')!.disabled).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('You can settle after the food is served.');
  });

  it('keeps the plain total for staff who do not take payment', async () => {
    await open('served');
    expect(fixture.nativeElement.querySelector('app-bill-summary')).toBeNull();
    expect(fixture.nativeElement.querySelector('.tk-total')).not.toBeNull();
  });

  it('hides Settle from staff who can print but not close bills', async () => {
    grants.set([...grants(), 'billing:checkout', 'payments:collect']);
    await open('served');
    expect(button('Print bill')).toBeTruthy();
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-action="quick-settle"]')).toBeNull();
  });
});

describe('Order details chosen before the first KOT', () => {
  const tables = [{ tableId: 'x', areaId: 'a', areaName: 'Patio', label: 'T4', seats: 4, status: 'available', version: 1, sessionId: null, guestCount: null }];
  let attached: unknown[] = [];
  const token = '00000000-0000-0000-0000-000000000009';
  const wait = () => new Promise(done => setTimeout(done));

  let floor = tables as unknown as LiveTable[];
  afterEach(() => { floor = tables as unknown as LiveTable[]; });
  async function openNew(query: Record<string, string> = {}) {
    attached = [];
    TestBed.configureTestingModule({
      imports: [TicketComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: GuestOrdersService, useValue: { enabled: () => false, canDecide: () => false, orders: () => [] } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({}), queryParamMap: convertToParamMap(query) }, paramMap: of(convertToParamMap({})), queryParamMap: of(convertToParamMap(query)) } },
        { provide: PermissionService, useValue: { hasAllPermissions: () => true, hasPermission: () => true, permissions: () => [] } },
        { provide: TenantService, useValue: { activeTenant: () => ({ tenantId: 't' }) } },
        { provide: OutletSelectionService, useValue: { selected: () => ({ id: 'o', tenantId: 't', isActive: true }) } },
        { provide: AuthService, useValue: { user: () => ({ id: 'u' }) } },
        { provide: LiveTablesService, useValue: { get: () => of(floor), readTakeaways: () => of([]), readDeliveries: () => of([]),
          openTakeaway: () => of({ sessionId: '00000000-0000-0000-0000-000000000009', tokenNumber: 3, serviceDate: '2026-12-29', openedAt: '2026-12-29T10:00:00Z', customerName: null }),
          customerCapture: () => of({ mode: 'optional' }), attachCustomer: (...args: unknown[]) => { attached = args; return of(undefined); } } },
        { provide: CART_STORAGE, useValue: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }],
    });
    TestBed.overrideProvider(LiveTablesRealtimeService, { useValue: { connect: () => () => {} } });
    stubSummary();
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(TicketComponent);
    fixture.detectChanges(); await Promise.resolve();
    http.expectOne(r => r.url.endsWith('/menu/categories')).flush([category]);
    http.expectOne(r => r.url.endsWith('/menu/items')).flush([item('i1', 'Dal Tadka')]);
    http.expectOne(r => r.url.endsWith('/orders/effective-prices')).flush({ variants: [], options: [] });
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { http, fixture, el, component: fixture.componentInstance };
  }

  it('offers table, customer, guests and order note in one row, and counts guests up to the seats', async () => {
    const { el, fixture, component } = await openNew();
    const row = el.querySelector('.tk-details')!;
    expect(row.querySelector('select[aria-label="Table"]')).not.toBeNull();
    expect(row.querySelector('app-ticket-customer')).not.toBeNull();
    expect(row.querySelector('.tk-guests output')?.textContent?.trim()).toBe('1');
    expect(row.querySelector('button[aria-label="Note for the whole order"]')).not.toBeNull();
    component.pickedTable.set('x');
    for (let i = 0; i < 9; i++) component.changePendingGuests(1);
    fixture.detectChanges();
    expect(row.querySelector('.tk-guests output')?.textContent?.trim()).toBe('4');
    expect(row.querySelector('.tk-pick span')?.textContent).toContain('Table T4');
  });

  const running = () => tables.map(t => ({ ...t, status: 'occupied', sessionId: 's6', guestCount: 2 })) as unknown as LiveTable[];
  const choose = (el: HTMLElement, id: string) => {
    const box = el.querySelector<HTMLSelectElement>('select[aria-label="Table"]')!;
    box.value = id; box.dispatchEvent(new Event('change'));
  };

  it('opens the running order when its table is chosen, and takes the dishes typed along', async () => {
    floor = running();
    const { el, component } = await openNew();
    const go = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const moved = spyOn(component.store, 'assign').and.callThrough();
    component.tapDish(component.dishes()[0]);
    choose(el, 'x');
    expect(moved).toHaveBeenCalledOnceWith({ session: 's6' });
    expect(component.store.cart().lines.length).toBe(1);
    expect(go).toHaveBeenCalledOnceWith(['/ticket/session', 's6'], { queryParams: { outlet: 'o' } });
  });

  it('opens the running order of a table a waiter opened after this screen loaded', async () => {
    const { el } = await openNew();
    const go = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    choose(el, 'x');
    expect(go).not.toHaveBeenCalled();
    floor = running();
    choose(el, 'x');
    expect(go).toHaveBeenCalledOnceWith(['/ticket/session', 's6'], { queryParams: { outlet: 'o' } });
  });

  it('says when a customer chosen on the new order is not added to a running table', async () => {
    floor = running();
    const { el, component } = await openNew();
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const said = spyOn(TestBed.inject(ToastService), 'info');
    component.pendingCustomer.set({ phone: '9876543210', name: 'Asha' });
    choose(el, 'x');
    expect(said).toHaveBeenCalledOnceWith('Table T4 is already running. The customer you chose was not added to it.');
    expect(attached).toEqual([]);
  });

  it('looks the same when opened from a table, with only that table chosen', async () => {
    const plain = await openNew();
    plain.component.pickedTable.set('x'); plain.fixture.detectChanges();
    const expected = plain.el.textContent;
    TestBed.resetTestingModule();
    const { el, component } = await openNew({ table: 'x' });
    expect(component.pickedTable()).toBe('x');
    expect(el.querySelector('.tk-pick span')?.textContent).toBe('Table T4');
    expect(el.querySelectorAll('.tk-type button').length).toBe(3);
    expect(el.textContent).toBe(expected);
  });

  it('sends an order opened from a table to that table, and saves the waiter picked for it', async () => {
    const { http, fixture, component } = await openNew({ table: 'x' });
    const go = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    component.tapDish(component.dishes()[0]);
    await component.changeWaiter('w1');
    fixture.detectChanges();
    const sending = component.send(false);
    await wait();
    const ticket = { sessionId: 's9', sessionOpen: true, billIssued: false, ticketVersion: 1, subtotal: 120, unsentDraftCount: 0, rounds: [] };
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/dining/tables/x/rounds')).flush({ replayed: false, ticket }, { status: 201, statusText: 'Created' });
    await wait();
    const waiter = http.expectOne(r => r.url.includes('/s9/') && r.url.endsWith('/waiter'));
    expect(JSON.stringify(waiter.request.body)).toContain('w1');
    waiter.flush(ticket);
    await sending;
    expect(go).toHaveBeenCalledWith(['/ticket/session', 's9'], { queryParams: { outlet: 'o' } });
  });

  it('can still be changed to takeaway after opening from a table', async () => {
    const { el, fixture, component } = await openNew({ table: 'x' });
    component.tapDish(component.dishes()[0]);
    [...el.querySelectorAll<HTMLButtonElement>('.tk-type button')].find(b => b.textContent === 'Takeaway')!.click(); fixture.detectChanges();
    expect(component.orderType()).toBe('takeaway');
    expect(component.readyToSend()).toBeTrue();
  });

  it('saves the guests and customer on the table once the first KOT has opened it', async () => {
    const { http, fixture, component } = await openNew();
    const go = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    component.tapDish(component.dishes()[0]);
    component.pickedTable.set('x');
    component.changePendingGuests(1);
    component.pendingCustomer.set({ phone: '9876543210', name: 'Asha' });
    fixture.detectChanges();
    const sending = component.send(false);
    await new Promise(done => setTimeout(done));
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/dining/tables/x/rounds'))
      .flush({ replayed: false, ticket: { sessionId: 's9', sessionOpen: true, billIssued: false, ticketVersion: 1, subtotal: 120, unsentDraftCount: 0, rounds: [] } }, { status: 201, statusText: 'Created' });
    await new Promise(done => setTimeout(done)); fixture.detectChanges();
    expect(go).not.toHaveBeenCalled();
    const guests = http.expectOne(r => r.url.includes('/s9/') && r.url.endsWith('/guests'));
    expect(guests.request.body).toEqual({ guests: 2 });
    guests.flush({ sessionId: 's9', sessionOpen: true, billIssued: false, ticketVersion: 2, subtotal: 120, unsentDraftCount: 0, rounds: [] });
    await sending;
    expect(attached.slice(1)).toEqual(['s9', { phone: '9876543210', name: 'Asha' }]);
    expect(go).toHaveBeenCalledWith(['/ticket/session', 's9'], { queryParams: { outlet: 'o' } });
  });

  it('offers to send and settle in one tap on a takeaway, not on a dine-in order', async () => {
    const { el, fixture, component } = await openNew();
    component.tapDish(component.dishes()[0]);
    component.pickedTable.set('x'); fixture.detectChanges();
    const shown = () => [...el.querySelectorAll<HTMLButtonElement>('.tk-foot button')].map(b => b.textContent!.trim());
    expect(shown()).toEqual(['Hold', 'KOT', 'KOT & Print']);
    component.orderType.set('takeaway'); fixture.detectChanges();
    expect(shown()).toEqual(['Hold', 'KOT', 'KOT & Print', 'Send KOT and settle']);
  });

  it('sends the KOT of a takeaway and opens the payment on its order screen, once', async () => {
    const { http, fixture, component } = await openNew();
    const go = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    component.orderType.set('takeaway');
    component.tapDish(component.dishes()[0]);
    fixture.detectChanges();
    const paying = component.payNow();
    await wait();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith(`/dining/sessions/${token}/rounds`))
      .flush({ replayed: false, ticket: { sessionId: token, sessionOpen: true, billIssued: false, ticketVersion: 1, subtotal: 120, unsentDraftCount: 0, rounds: [] } }, { status: 201, statusText: 'Created' });
    await paying;
    expect(go).toHaveBeenCalledWith(['/ticket/session', token], { queryParams: { outlet: 'o' } });
    const store = TestBed.inject(SettleNextStore);
    expect(store.take('another')).toBeFalse();
    expect(store.take(token)).toBeTrue();
    expect(store.take(token)).toBeFalse();
  });

  it('opens no payment when the KOT is refused', async () => {
    const { http, fixture, component } = await openNew();
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    component.orderType.set('takeaway');
    component.tapDish(component.dishes()[0]);
    fixture.detectChanges();
    const paying = component.payNow();
    await wait();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith(`/dining/sessions/${token}/rounds`)).flush({ code: 'item_unavailable' }, { status: 409, statusText: 'Conflict' });
    // Whatever the refusal asks to be read again is answered with nothing.
    for (let i = 0; i < 3; i++) {
      await wait();
      // Answering one read can cancel another, so each is checked just before it is answered.
      for (const request of http.match(() => true)) if (!request.cancelled) request.flush(null, { status: 500, statusText: 'x' });
    }
    await paying;
    expect(TestBed.inject(SettleNextStore).take(token)).toBeFalse();
  });
});
