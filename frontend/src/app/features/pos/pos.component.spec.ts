import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { LiveTablesService } from '../../core/tenant/live-tables.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { PosComponent } from './pos.component';
import { TicketComponent } from '../ticket/ticket.component';

describe('Point of Sale', () => {
  const outlet = { id: 'north', tenantId: 'brand', isActive: true, name: 'North' };
  let fixture: ComponentFixture<PosComponent>;
  let router: Router;

  function create(mode?: 'dine-in' | 'takeaway' | 'bills', canOrder = false) {
    TestBed.configureTestingModule({
      imports: [PosComponent],
      providers: [
        provideRouter([{ path: 'live-tables', children: [] }, { path: 'pos', children: [] }]), provideHttpClient(), provideHttpClientTesting(),
        { provide: TenantService, useValue: { activeTenantId: () => 'brand' } },
        { provide: AuthService, useValue: { user: () => ({ id: 'employee' }) } },
        { provide: OutletSelectionService, useValue: { selected: signal(outlet), registerBlocker: () => () => {} } },
        { provide: PermissionService, useValue: { hasAllPermissions: (p: readonly string[]) => canOrder || !p.includes('kot:create'), hasPermission: () => true } },
        { provide: LiveTablesService, useValue: jasmine.createSpyObj('LiveTablesService', ['readTakeaways']) },
      ],
    });
    TestBed.overrideComponent(PosComponent, { remove: { imports: [TicketComponent] }, add: { schemas: [NO_ERRORS_SCHEMA] } });
    if (mode) spyOn(TestBed.inject(ActivatedRoute).snapshot.queryParamMap, 'get').and.returnValue(mode);
    router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(PosComponent);
    fixture.detectChanges();
  }

  it('opens straight on a new order for staff who can send to the kitchen', () => {
    create(undefined, true);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).querySelector('app-ticket')).not.toBeNull();
  });

  it('keeps the page header on a new order, with Orders in place of the mode strip', () => {
    create(undefined, true);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.pos-header h1')?.textContent).toContain('Point of Sale');
    expect(host.querySelector('.pos-views')).toBeNull();
    expect(host.querySelector('.pos-orders')?.textContent?.trim()).toBe('Orders');
    expect(host.querySelector('app-ticket')).not.toBeNull();
  });

  it('shows the takeaway list to someone who cannot send to the kitchen', () => {
    create();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('app-ticket')).toBeNull();
    expect(host.querySelector('app-takeaway-panel')).not.toBeNull();
  });

  it('sends dine-in staff to the same Live tables floor everyone else uses', () => {
    create('dine-in');
    expect(router.navigateByUrl).toHaveBeenCalledWith('/live-tables', { replaceUrl: true });
  });

  it('has no table grid, table details button or seating panel of its own', () => {
    create();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.live-grid')).toBeNull();
    expect(host.textContent).not.toContain('Table details');
    expect(host.textContent).not.toContain('Open table');
  });

  const press = (label: string) => {
    const button = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(b => b.textContent?.trim() === label)!;
    button.click();
    fixture.detectChanges();
  };

  it('opens the floor from the Orders view', () => {
    create();
    press('Orders');
    (router.navigateByUrl as jasmine.Spy).calls.reset();
    press('Dine-in floor');
    expect(router.navigateByUrl).toHaveBeenCalledWith('/live-tables', { replaceUrl: true });
  });

  it('shows the open orders list when Orders is tapped', () => {
    create();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('app-active-bills')).toBeNull();
    press('Orders');
    expect(host.querySelector('app-active-bills')).not.toBeNull();
    expect(host.querySelector('app-takeaway-panel')).toBeNull();
    expect(host.querySelector('.pos-header h1')?.textContent).toContain('Orders');
  });
});
