import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RestaurantSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { RestaurantSetupComponent } from './restaurant-setup.component';

describe('RestaurantSetupComponent', () => {
  let fixture: ComponentFixture<RestaurantSetupComponent>;
  let setup: jasmine.SpyObj<Pick<RestaurantSetupService, 'get' | 'save'>>;

  const blank: RestaurantSetup = {
    tradingName: 'Amber House',
    city: '',
    phone: null,
    outletName: '',
    gstNumber: null,
    fssaiNumber: null,
    isComplete: false,
    setupCompletedAt: null
  };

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
          useValue: { activeTenant: () => ({ tenantId: '1', name: 'Amber House', slug: 'amber', role: 'owner' }) }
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

  it('saves and opens the desk', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    setup.save.and.resolveTo({ ...blank, city: 'Jaipur', outletName: 'Main hall', isComplete: true });

    const component = fixture.componentInstance;
    component.city = 'Jaipur';
    component.outletName = 'Main hall';
    await component.save();

    expect(setup.save).toHaveBeenCalledWith({
      tradingName: 'Amber House',
      city: 'Jaipur',
      phone: null,
      outletName: 'Main hall',
      gstNumber: null,
      fssaiNumber: null
    });
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });
});
