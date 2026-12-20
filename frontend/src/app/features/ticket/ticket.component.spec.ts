import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { LiveTablesService } from '../../core/tenant/live-tables.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { TicketComponent } from './ticket.component';
import { CART_STORAGE } from './ticket.store';

const category = { id: 'c1', tenantId: 't', name: 'Mains', isActive: true, archivedAt: null, sortOrder: 1 };
const item = (id: string, name: string, extra = {}) => ({ id, tenantId: 't', categoryId: 'c1', name, description: null, dietaryType: 'veg', basePrice: 120,
  isAvailable: true, archivedAt: null, variants: [], modifierGroups: [], outletOverrides: [], ...extra });

describe('Table ticket screen', () => {
  let fixture: ComponentFixture<TicketComponent>;
  let http: HttpTestingController;
  const grants = signal<string[]>(['orders:read', 'menu:read', 'tables:read', 'orders:create', 'kot:create', 'billing:read']);

  async function open() {
    grants.set(grants());
    TestBed.configureTestingModule({
      imports: [TicketComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ sessionId: 's1' }) }, paramMap: of(convertToParamMap({ sessionId: 's1' })) } },
        { provide: PermissionService, useValue: { hasAllPermissions: (p: string[]) => p.every(x => grants().includes(x)), hasPermission: (p: string) => grants().includes(p) } },
        { provide: TenantService, useValue: { activeTenant: () => ({ tenantId: 't' }) } },
        { provide: OutletSelectionService, useValue: { selected: () => ({ id: 'o', tenantId: 't', isActive: true }) } },
        { provide: AuthService, useValue: { user: () => ({ id: 'u' }) } },
        { provide: LiveTablesService, useValue: { get: () => of([{ tableId: 'x', areaId: 'a', areaName: 'Patio', label: 'T4', seats: 4, status: 'occupied', version: 1, sessionId: 's1', guestCount: 3 }]), readTakeaways: () => of([]) } },
        { provide: CART_STORAGE, useValue: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }],
    });
    TestBed.overrideProvider(LiveTablesRealtimeService, { useValue: { connect: () => () => {} } });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TicketComponent);
    fixture.detectChanges();
    await Promise.resolve();
    http.expectOne(r => r.url.endsWith('/dining/sessions/s1/ticket')).flush({ sessionId: 's1', sessionOpen: true, billIssued: false, ticketVersion: 0, subtotal: 0, unsentDraftCount: 0, rounds: [] });
    http.expectOne(r => r.url.endsWith('/menu/categories')).flush([category]);
    http.expectOne(r => r.url.endsWith('/menu/items')).flush([item('i1', 'Dal Tadka'), item('i2', 'Sold Out Curry', { isAvailable: false })]);
    http.expectOne(r => r.url.endsWith('/orders/effective-prices')).flush({ variants: [], options: [] });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const button = (label: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button, a')).find(b => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

  afterEach(() => { grants.set(['orders:read', 'menu:read', 'tables:read', 'orders:create', 'kot:create', 'billing:read']); });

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
  it('shows a plain access message instead of the screen without read access', async () => {
    grants.set(['menu:read']);
    TestBed.configureTestingModule({ imports: [TicketComponent], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ sessionId: 's1' }) }, paramMap: of(convertToParamMap({ sessionId: 's1' })) } },
      { provide: PermissionService, useValue: { hasAllPermissions: () => false, hasPermission: () => false } },
      { provide: TenantService, useValue: { activeTenant: () => null } }, { provide: OutletSelectionService, useValue: { selected: () => null } },
      { provide: AuthService, useValue: { user: () => null } }] });
    const f = TestBed.createComponent(TicketComponent);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('do not have access');
  });
});
