import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';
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
  const cards = (): HTMLButtonElement[] => Array.from(fixture.nativeElement.querySelectorAll('.live-table'));

  beforeEach(async () => {
    selected.set(outlet);
    api = jasmine.createSpyObj('LiveTablesService', ['get', 'change']);
    api.get.and.returnValue(of([available, occupied, cleaning]));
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
        { provide: LiveTablesService, useValue: api }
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

  it('uses area tabs to show only that area’s tables', () => {
    const tabs: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('.areas button'));
    expect(tabs.map(tab => tab.textContent?.trim())).toEqual(['All', 'Main hall', 'Garden']);
    tabs[1].click();
    fixture.detectChanges();
    expect(cards().map(card => card.querySelector('strong')?.textContent)).toEqual(['Table 1', 'Table 3']);
    expect(pos.visibleTables().every(table => table.areaName === 'Main hall')).toBeTrue();
  });

  it('filters by area name, then clears a status with no matches', () => {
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

  it('combines area and status filters and resets the complete floor', () => {
    pos.area.set('Garden');
    expect(pos.visibleTables()).toEqual([occupied]);
    pos.status.set('available');
    expect(pos.visibleTables()).toEqual([]);
    pos.clearFilters();
    expect(pos.visibleTables().length).toBe(3);
  });

  it('blocks cleaning tables and invalid party sizes', async () => {
    expect(cards()[2].disabled).toBeTrue();
    pos.selectTable('c');
    expect(pos.table()).toBe('');
    pos.selectTable('a');
    for (const count of [0, 1.5, 5, NaN]) {
      pos.guests.set(count);
      await pos.openSession();
    }
    expect(api.change).not.toHaveBeenCalled();
  });

  it('opens only the session at the selected outlet and clears it after a switch', async () => {
    (cards()[1].parentElement?.querySelector('.table-details') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a').textContent).toContain('Resume order');
    expect(fixture.nativeElement.querySelector('a').getAttribute('href'))
      .toContain('/pos/session/order-session?outlet=north');
    selected.set({ ...outlet, id: 'south', name: 'South' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a')).toBeNull();
    expect(api.get).toHaveBeenCalledWith('brand', 'south');
  });

  it('discards late results from the previous outlet', async () => {
    const pending = new Subject<LiveTable[]>();
    api.get.and.returnValues(pending, of([occupied]));
    const refresh = pos.refreshFloor();
    selected.set({ ...outlet, id: 'south', name: 'South' });
    fixture.detectChanges();
    pending.next([available]);
    await refresh;
    await fixture.whenStable();
    expect(pos.rows()).toEqual([occupied]);
  });
});
