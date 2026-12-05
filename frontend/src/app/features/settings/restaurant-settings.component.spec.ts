import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RestaurantSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { RestaurantSettingsComponent } from './restaurant-settings.component';

describe('RestaurantSettingsComponent', () => {
  let fixture: ComponentFixture<RestaurantSettingsComponent>;
  let setup: jasmine.SpyObj<Pick<RestaurantSetupService, 'get' | 'save'>>;

  const current: RestaurantSetup = {
    tradingName: 'Amber House',
    city: 'Jaipur',
    phone: null,
    outletName: 'Main hall',
    gstNumber: null,
    fssaiNumber: null,
    isComplete: true,
    setupCompletedAt: '2026-12-05T09:00:00Z'
  };

  beforeEach(async () => {
    setup = jasmine.createSpyObj('RestaurantSetupService', ['get', 'save']);
    setup.get.and.resolveTo(current);

    await TestBed.configureTestingModule({
      imports: [RestaurantSettingsComponent],
      providers: [{ provide: RestaurantSetupService, useValue: setup }]
    }).compileComponents();

    fixture = TestBed.createComponent(RestaurantSettingsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('keeps Save disabled until a field changes', () => {
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button.book-primary');
    expect(button.disabled).toBeTrue();

    fixture.componentInstance.city = 'Udaipur';
    fixture.componentInstance.touch();
    fixture.detectChanges();

    expect(button.disabled).toBeFalse();
  });

  it('saves without GST or FSSAI', async () => {
    setup.save.and.resolveTo({ ...current, city: 'Udaipur' });
    fixture.componentInstance.city = 'Udaipur';
    fixture.componentInstance.touch();
    await fixture.componentInstance.save();

    expect(setup.save).toHaveBeenCalledWith({
      tradingName: 'Amber House',
      city: 'Udaipur',
      phone: null,
      outletName: 'Main hall',
      gstNumber: null,
      fssaiNumber: null
    });
  });
});
