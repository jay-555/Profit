import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { KitchenComponent } from './kitchen.component';

describe('Kitchen access and tickets', () => {
  const grants = signal<string[]>([]);
  const outlet = { id: 'east', tenantId: 'brand', isActive: true, name: 'East' };
  const selected = signal(outlet);
  const ticket = {
    id: '00000000-1234-4321-8000-000000000001', stationId: '00000000-1234-4321-8000-000000000002',
    stationName: 'Grill', version: 1, status: 'queued'
  };
  const detail = { ticket, orderId: 'order', sessionId: 'session',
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
});
