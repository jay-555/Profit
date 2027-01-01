import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { KitchenComponent, kitchenCardTitle, kitchenPlaceHeading } from './kitchen.component';

describe('Kitchen access and tickets', () => {
  const grants = signal<string[]>([]);
  const outlet = { id: 'east', tenantId: 'brand', isActive: true, name: 'East' };
  const selected = signal(outlet);
  const ticket = {
    id: '00000000-1234-4321-8000-000000000001', stationId: '00000000-1234-4321-8000-000000000002',
    stationName: 'Grill', version: 1, status: 'queued'
  };
  function fiveMinutesAgo() { return new Date(Date.now() - 5 * 60000).toISOString(); }
  const detail = { ticket, orderId: 'aaaaaaaa-1234-4321-8000-0000000000aa', sessionId: 'bbbbbbbb-1234-4321-8000-0000000000bb',
    kotNumber: 3, placeLabel: 'T4', sentAt: fiveMinutesAgo(),
    lines: [{ id: 'line', itemName: 'Paneer', quantity: 2, modifiers: [] }] };
  let fixture: ComponentFixture<KitchenComponent>;
  let kitchen: KitchenComponent;
  let get: jasmine.Spy;
  let post: jasmine.Spy;

  async function settle() {
    fixture.detectChanges();
    // The kitchen's periodic refresh keeps the zone active for the life of the view.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    detail.sentAt = fiveMinutesAgo();
    selected.set(outlet);
    grants.set(['kot:read']);
    get = jasmine.createSpy('get').and.callFake((url, options) => of(url.endsWith(ticket.id) ? detail : {
      tickets: options.params.status === 'queued' ? [ticket] : [],
      hasMore: false, offset: 0, limit: 20
    }));
    post = jasmine.createSpy('post').and.returnValue(of({ ...ticket, version: 2, status: 'preparing' }));
    TestBed.overrideComponent(KitchenComponent, { set: { providers: [
      { provide: LiveTablesRealtimeService, useValue: { connect: () => () => {}, state: () => 'subscribed' } }
    ] } });
    TestBed.configureTestingModule({
      imports: [KitchenComponent],
      providers: [
        { provide: HttpClient, useValue: { get, post } },
        { provide: AuthService, useValue: { user: () => ({ id: 'chef' }) } },
        { provide: TenantService, useValue: { activeTenantId: () => 'brand', accessRevision: () => 1 } },
        { provide: OutletSelectionService, useValue: { selected, selectionRevision: () => 1 } },
        { provide: PermissionService, useValue: { hasPermission: (key: string) => grants().includes(key) } }
      ]
    });
    fixture = TestBed.createComponent(KitchenComponent);
    kitchen = fixture.componentInstance;
    await settle();
  });

  it('reads the queue with kitchen access alone and rejects unauthorized changes', async () => {
    expect(kitchen.rows().length).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('Paneer');
    expect(fixture.nativeElement.querySelector('article button')).toBeNull();
    await kitchen.transition(kitchen.rows()[0]);
    expect(post).not.toHaveBeenCalled();
  });

  it('shows the KOT number, table, time sent and minutes waiting on each card', async () => {
    const card = fixture.nativeElement.querySelector('article') as HTMLElement;
    expect(card.textContent).toContain('KOT #3 · Table T4');
    expect(card.textContent).toContain('Sent');
    expect(card.textContent).toContain('5 min waiting');
    expect(card.textContent).not.toContain(ticket.id.slice(0, 8));
    expect(card.textContent).not.toContain(detail.orderId.slice(0, 8));
    expect(card.textContent).not.toContain(detail.sessionId.slice(0, 8));
    expect(card.textContent).not.toContain('Session');
    expect(card.textContent).not.toContain('Order ');
  });

  it('shows a takeaway token instead of a table on the kitchen card', async () => {
    get.and.callFake((url: string, options: { params?: { status?: string } }) => of(url.endsWith(ticket.id)
      ? { ...detail, placeLabel: 'Token 12' }
      : { tickets: options.params?.status === 'queued' ? [ticket] : [], hasMore: false, offset: 0, limit: 20 }));
    await kitchen.refresh();
    await settle();
    const card = fixture.nativeElement.querySelector('article') as HTMLElement;
    expect(card.textContent).toContain('KOT #3 · Token 12');
    expect(card.textContent).not.toContain('Table Token');
  });

  it('sends station and outlet filters to every queue page', async () => {
    get.calls.reset();
    kitchen.changeStation(ticket.stationId);
    await settle();
    const requests = get.calls.allArgs().filter(([, options]) => !!options.params);
    expect(requests.length).toBe(3);
    for (const [, options] of requests) {
      expect(options.params.stationId).toBe(ticket.stationId);
      expect(options.headers['X-Outlet-Id']).toBe('east');
    }
  });

  it('keeps the current lane visible while refreshing the same outlet', async () => {
    kitchen.focusLane.set('queued');
    const before = kitchen.rows();
    expect(before.length).toBe(1);
    const refresh = kitchen.refresh();
    expect(kitchen.rows()).toBe(before);
    await refresh;
    expect(kitchen.displayedLanes()).toEqual(['queued']);
    expect(kitchen.lanes()).toEqual(['queued', 'preparing', 'ready']);
  });

  it('clears kitchen data on outlet mismatch', async () => {
    selected.set({ ...outlet, tenantId: 'another-brand' });
    await settle();
    expect(kitchen.rows()).toEqual([]);
    expect(kitchen.stations()).toEqual([]);
    expect(kitchen.scope()).toBeNull();
  });

  it('shows reprint on a kitchen card and hides simulate printer failure', async () => {
    grants.set(['kot:read', 'kot:update_status']);
    await settle();
    const card = fixture.nativeElement.querySelector('article') as HTMLElement;
    expect(card.textContent).toContain('Reprint ticket');
    expect(card.textContent).not.toContain('Simulate printer failure');
    expect(card.textContent).not.toContain('Retry failed print');
  });

  it('sends a versioned start action only for a current ticket', async () => {
    grants.set(['kot:read', 'kot:update_status']);
    await settle();
    const row = kitchen.rows()[0];
    await kitchen.transition({ ...row });
    expect(post).not.toHaveBeenCalled();
    await kitchen.transition(row);
    expect(post).toHaveBeenCalledOnceWith(jasmine.stringMatching(/\/start$/), { version: 1 },
      { headers: { 'X-Tenant-Id': 'brand', 'X-Outlet-Id': 'east' } });
  });

  it('shows cancelled portions apart from what is left to cook, even when a whole dish was cancelled', async () => {
    get.and.callFake((url, options) => of(url.endsWith(ticket.id)
      ? { ...detail, lines: [{ id: 'line', itemName: 'Paneer', quantity: 2, cancelledQuantity: 1, modifiers: [] }, { id: 'gone', itemName: 'Roti', quantity: 0, cancelledQuantity: 2, modifiers: [] }] }
      : { tickets: options.params.status === 'queued' ? [ticket] : [], hasMore: false, offset: 0, limit: 20 }));
    await kitchen.refresh(); await settle();
    expect(kitchen.error()).toBe('');
    const dishes = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.dish')).map(d => d.textContent!.replace(/\s+/g, ' ').trim());
    expect(dishes).toEqual(['2 × PaneerCancelled: 1 × Paneer', 'Cancelled: 2 × Roti']);
    // A dish with nothing left and nothing cancelled is still bad data.
    get.and.callFake((url, options) => of(url.endsWith(ticket.id) ? { ...detail, lines: [{ id: 'line', itemName: 'Paneer', quantity: 0, modifiers: [] }] }
      : { tickets: options.params.status === 'queued' ? [ticket] : [], hasMore: false, offset: 0, limit: 20 }));
    await kitchen.refresh();
    expect(kitchen.error()).toContain('could not be verified');
  });
});

describe('Kitchen card headings', () => {
  it('formats dine-in tables and takeaway tokens without shortened ids', () => {
    expect(kitchenPlaceHeading('T4')).toBe('Table T4');
    expect(kitchenPlaceHeading('T4, T5')).toBe('Table T4, T5');
    expect(kitchenPlaceHeading('Token 12')).toBe('Token 12');
    expect(kitchenPlaceHeading('Takeaway 12')).toBe('Token 12');
    expect(kitchenCardTitle(3, 'T4')).toBe('KOT #3 · Table T4');
    expect(kitchenCardTitle(1, 'Token 7')).toBe('KOT #1 · Token 7');
    expect(kitchenPlaceHeading('Delivery 3')).toBe('Delivery 3');
    expect(kitchenCardTitle(2, 'Delivery 3')).toBe('KOT #2 · Delivery 3');
    expect(kitchenCardTitle(4, '7', true)).toBe('KOT #4 · Table 7 · QR');
  });
});
