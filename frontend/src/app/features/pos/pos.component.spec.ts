import { signal } from '@angular/core';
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

describe('Point of Sale', () => {
  const outlet = { id: 'north', tenantId: 'brand', isActive: true, name: 'North' };
  let fixture: ComponentFixture<PosComponent>;
  let router: Router;

  function create(mode?: 'dine-in') {
    TestBed.configureTestingModule({
      imports: [PosComponent],
      providers: [
        provideRouter([{ path: 'live-tables', children: [] }, { path: 'pos', children: [] }]), provideHttpClient(), provideHttpClientTesting(),
        { provide: TenantService, useValue: { activeTenantId: () => 'brand' } },
        { provide: AuthService, useValue: { user: () => ({ id: 'employee' }) } },
        { provide: OutletSelectionService, useValue: { selected: signal(outlet), registerBlocker: () => () => {} } },
        { provide: PermissionService, useValue: { hasAllPermissions: () => true, hasPermission: () => true } },
        { provide: LiveTablesService, useValue: jasmine.createSpyObj('LiveTablesService', ['readTakeaways']) },
      ],
    });
    if (mode) spyOn(TestBed.inject(ActivatedRoute).snapshot.queryParamMap, 'get').and.returnValue(mode);
    router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(PosComponent);
    fixture.detectChanges();
  }

  it('opens on takeaway, so it can be reached from the Take order link', () => {
    create();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).querySelector('app-takeaway-panel')).not.toBeNull();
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
    expect(host.textContent).not.toContain('Open dining session');
  });

  it('opens the floor when Dine-in is tapped', () => {
    create();
    (router.navigateByUrl as jasmine.Spy).calls.reset();
    const dineIn = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.mode button')).find(b => b.textContent?.trim() === 'Dine-in') as HTMLButtonElement;
    dineIn.click();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/live-tables', { replaceUrl: true });
  });

  it('shows the active bills list when Active bills is tapped', () => {
    create();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('app-active-bills')).toBeNull();
    const bills = Array.from(host.querySelectorAll('.mode button')).find(b => b.textContent?.trim() === 'Active bills') as HTMLButtonElement;
    bills.click();
    fixture.detectChanges();
    expect(host.querySelector('app-active-bills')).not.toBeNull();
    expect(host.querySelector('app-takeaway-panel')).toBeNull();
  });
});
