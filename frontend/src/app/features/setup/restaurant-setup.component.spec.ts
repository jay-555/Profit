import { ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { restaurantSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { RestaurantSetupComponent } from './restaurant-setup.component';

describe('RestaurantSetupComponent', () => {
  let fixture: ComponentFixture<RestaurantSetupComponent>;
  let setup: jasmine.SpyObj<Pick<RestaurantSetupService, 'get' | 'save'>>;

  const blank = restaurantSetup({
    city: '',
    outletName: '',
    isComplete: false,
    setupCompletedAt: null
  });

  beforeEach(async () => {
    setup = jasmine.createSpyObj('RestaurantSetupService', ['get', 'save']);
    setup.get.and.resolveTo(blank);

    await TestBed.configureTestingModule({
      imports: [RestaurantSetupComponent],
      providers: [
        provideRouter([]),
        { provide: RestaurantSetupService, useValue: setup },
        {
          provide: TenantService,
          useValue: { activeTenant: () => ({ tenantId: '1', name: 'Amber House', slug: 'amber', role: 'owner', permissions: [...ROLE_PERMISSIONS.owner] }) }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(RestaurantSetupComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('keeps finish disabled until trading name, city, and outlet are filled', () => {
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button.book-primary');
    expect(button.disabled).toBeTrue();

    const component = fixture.componentInstance;
    component.city = 'Jaipur';
    fixture.detectChanges();
    expect(button.disabled).toBeTrue();

    component.outletName = 'Main hall';
    fixture.detectChanges();
    expect(button.disabled).toBeFalse();
  });

  it('does not require GST or FSSAI', () => {
    const component = fixture.componentInstance;
    component.city = 'Jaipur';
    component.outletName = 'Main hall';
    component.gstNumber = '';
    component.fssaiNumber = '';
    fixture.detectChanges();

    expect(fixture.componentInstance.canSave()).toBeTrue();
  });

  it('keeps finish disabled when only one ordering time is set', () => {
    const component = fixture.componentInstance;
    component.city = 'Jaipur';
    component.outletName = 'Main hall';
    component.openTime = '09:00';
    fixture.detectChanges();

    expect(component.canSave()).toBeFalse();
  });

  it('saves and opens the desk', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    setup.save.and.resolveTo(restaurantSetup({ city: 'Jaipur', isComplete: true }));

    const component = fixture.componentInstance;
    component.city = 'Jaipur';
    component.outletName = 'Main hall';
    await component.save();

    expect(setup.save).toHaveBeenCalledWith({
      tradingName: 'Amber House',
      legalName: null,
      pan: null,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      city: 'Jaipur',
      state: null,
      pincode: null,
      address: null,
      phone: null,
      outletName: 'Main hall',
      gstNumber: null,
      fssaiNumber: null,
      gstScheme: 'regular',
      taxMode: 'inclusive',
      invoicePrefix: null,
      openTime: null,
      closeTime: null,
      closures: []
    });
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('saves address, composition GST, a daily window, and one closure', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    setup.save.and.resolveTo(restaurantSetup({ isComplete: true }));

    const component = fixture.componentInstance;
    component.city = 'Jaipur';
    component.outletName = 'Main hall';
    component.address = 'MI Road';
    component.gstScheme = 'composition';
    component.openTime = '09:00';
    component.closeTime = '23:00';
    component.closureDate = '25/12/2026';
    component.addClosure();
    await component.save();

    expect(setup.save).toHaveBeenCalledWith(jasmine.objectContaining({
      address: 'MI Road',
      gstScheme: 'composition',
      openTime: '09:00',
      closeTime: '23:00',
      closures: [{ closedOn: '2026-12-25', reason: null }]
    }));
  });
});
