import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { LiveTablesRealtimeService } from '../../core/tenant/live-tables-realtime.service';
import { PosComponent } from './pos.component';

describe('Dine-in POS', () => {
  const outlet = { id: 'north', tenantId: 'brand', isActive: true, name: 'North' };
  const selected = signal(outlet);
  const available: LiveTable = {
    tableId: 'a', areaId: 'hall', areaName: 'Main hall', label: 'Table 1',
    seats: 4, guestCount: null, status: 'available', version: 1, sessionId: null
  };
  const occupied: LiveTable = {
    ...available, tableId: 'b', areaId: 'garden', areaName: 'Garden', label: 'Table 2',
    status: 'occupied', sessionId: 'order-session', guestCount: 3
  };
  const cleaning: LiveTable = { ...available, tableId: 'c', label: 'Table 3', status: 'cleaning' };
  let fixture: ComponentFixture<PosComponent>;
  let pos: PosComponent;
  let api: jasmine.SpyObj<LiveTablesService>;
  let orders: jasmine.SpyObj<OrdersService>;
  const cards = (): HTMLButtonElement[] => Array.from(fixture.nativeElement.querySelectorAll('.live-table'));
  const openTables = async () => {
    pos.showView('tables');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    selected.set(outlet);
    api = jasmine.createSpyObj('LiveTablesService', ['get', 'change', 'seatForOrder']);
    api.get.and.returnValue(of([available, occupied, cleaning]));
    api.change.and.returnValue(of(undefined));
    api.seatForOrder.and.resolveTo('seated-session');
    orders = jasmine.createSpyObj('OrdersService', ['activeBills']);
    orders.activeBills.and.returnValue(of({ rows: [], nextCursor: null }));
    TestBed.configureTestingModule({
      imports: [PosComponent],
      providers: [
        provideRouter([]),
        { provide: TenantService, useValue: { activeTenantId: () => 'brand' } },
        { provide: AuthService, useValue: { user: () => ({ id: 'employee' }) } },
        { provide: OutletSelectionService, useValue: { selected, registerBlocker: () => () => {} } },
        { provide: PermissionService, useValue: {
          hasAllPermissions: (keys: string[]) => !keys.includes('guests:manage'),
          hasPermission: () => true
        } },
        { provide: LiveTablesService, useValue: api },
        { provide: OrdersService, useValue: orders }
      ]
    });
    TestBed.overrideComponent(PosComponent,{set:{providers:[{
      provide:LiveTablesRealtimeService,useValue:{connect:()=>()=>{}}
    }]}});
    fixture = TestBed.createComponent(PosComponent);
    pos = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('opens on active bills and can start a dine-in table pick', async () => {
    expect(fixture.nativeElement.textContent).toContain('Active bills');
    expect(fixture.nativeElement.textContent).toContain('There are no active bills for this outlet.');
    const dialog = fixture.nativeElement.querySelector('dialog.new-order-dialog') as HTMLDialogElement;
    spyOn(dialog, 'showModal').and.callFake(() => dialog.setAttribute('open', ''));
    fixture.nativeElement.querySelector('.book-primary').click();
    fixture.detectChanges();
    expect(dialog.open).toBeTrue();
    expect(dialog.textContent).toContain('Takeaway');
    (dialog.querySelector('.order-type') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(pos.view()).toBe('seat');
    expect(fixture.nativeElement.textContent).toContain('Choose a table');
  });

  it('uses area tabs to show only that area’s tables', async () => {
    await openTables();
    const tabs: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('.areas button'));
    expect(tabs.map(tab => tab.textContent?.trim())).toEqual(['All', 'Main hall', 'Garden']);
    tabs[1].click();
    fixture.detectChanges();
    expect(cards().map(card => card.querySelector('strong')?.textContent)).toEqual(['Table 1', 'Table 3']);
    expect(pos.visibleTables().every(table => table.areaName === 'Main hall')).toBeTrue();
  });

  it('filters by area name, then clears a status with no matches', async () => {
    await openTables();
    const search = fixture.nativeElement.querySelector('input[type=search]');
    search.value = ' GARDEN ';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(cards().length).toBe(1);
    expect(cards()[0].textContent).toContain('Table 2');
    fixture.nativeElement.querySelectorAll('app-floor-filter button')[1].click();
    fixture.detectChanges();
    expect(cards().length).toBe(0);
    fixture.nativeElement.querySelector('app-page-state button').click();
    fixture.detectChanges();
    expect(cards().length).toBe(3);
  });

  it('combines area and status filters and resets the complete floor', async () => {
    await openTables();
    pos.area.set('Garden');
    expect(pos.visibleTables()).toEqual([occupied]);
    pos.status.set('available');
    expect(pos.visibleTables()).toEqual([]);
    pos.clearFilters();
    expect(pos.visibleTables().length).toBe(3);
  });

  it('blocks cleaning tables and invalid party sizes', async () => {
    await openTables();
    expect(cards()[2].disabled).toBeTrue();
    pos.selectTable('c');
    expect(pos.table()).toBe('');
    pos.selectTable('a');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Seat guests');
    for (const count of [0, 1.5, 5, NaN]) {
      pos.guests.set(count);
      await pos.openSession();
    }
    expect(api.change).not.toHaveBeenCalled();
  });

  it('opens only the session at the selected outlet and clears it after a switch', async () => {
    await openTables();
    (cards()[1].parentElement?.querySelector('.table-details') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a').textContent).toContain('Resume order');
    expect(fixture.nativeElement.querySelector('a').getAttribute('href'))
      .toContain('/pos/session/order-session?outlet=north');
    selected.set({ ...outlet, id: 'south', name: 'South' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(pos.view()).toBe('bills');
    expect(fixture.nativeElement.querySelector('a')).toBeNull();
    await openTables();
    expect(api.get).toHaveBeenCalledWith('brand', 'south');
  });

  it('discards late results from the previous outlet', async () => {
    await openTables();
    const pending = new Subject<LiveTable[]>();
    api.get.and.returnValues(pending, of([occupied]));
    const refresh = pos.refreshFloor();
    selected.set({ ...outlet, id: 'south', name: 'South' });
    fixture.detectChanges();
    pending.next([available]);
    await refresh;
    await fixture.whenStable();
    await openTables();
    expect(pos.rows()).toEqual([occupied]);
  });

  it('seats guests with the legacy open and navigates to the workspace', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    api.get.and.returnValues(
      of([available, occupied, cleaning]),
      of([{ ...available, status: 'occupied', sessionId: 'legacy-session', guestCount: 1, version: 2 }, occupied, cleaning])
    );
    pos.showView('seat');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    pos.selectTable('a');
    fixture.detectChanges();
    await pos.openSession();
    expect(api.change).toHaveBeenCalledWith('brand', 'north', 'a', 'open', 1, 1, null);
    expect(api.seatForOrder).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/pos/session', 'legacy-session'], { queryParams: { outlet: 'north' } });
  });

  it('seats guests with order seating and navigates using the returned visit', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    const seated = { ...available, orderSeatingEnabled: true };
    api.get.and.returnValue(of([seated, occupied, cleaning]));
    await openTables();
    pos.selectTable('a');
    fixture.detectChanges();
    await pos.openSession();
    expect(api.seatForOrder).toHaveBeenCalledWith(
      { tenantId: 'brand', outletId: 'north' }, 'employee', seated, 1, null);
    expect(api.change).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/pos/session', 'seated-session'], { queryParams: { outlet: 'north' } });
  });

  it('keeps the table picker open when seating cannot be confirmed', async () => {
    api.change.and.returnValue(throwError(() => new Error('unavailable')));
    await openTables();
    pos.selectTable('a');
    fixture.detectChanges();
    await pos.openSession();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Session opening could not be confirmed.');
    expect(pos.view()).toBe('tables');
  });

  it('shows the seating error returned by the server', async () => {
    api.change.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 503, error: { detail: 'Consolidated order seating is unavailable.' }
    })));
    await openTables();
    pos.selectTable('a');
    fixture.detectChanges();
    await pos.openSession();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Consolidated order seating is unavailable.');
    expect(pos.view()).toBe('tables');
  });
});
