import { ComponentFixture, TestBed } from '@angular/core/testing';
import { restaurantSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { RestaurantSettingsComponent } from './restaurant-settings.component';

describe('RestaurantSettingsComponent', () => {
  let fixture: ComponentFixture<RestaurantSettingsComponent>;
  let setup: jasmine.SpyObj<Pick<RestaurantSetupService, 'get' | 'save'>>;

  const current = restaurantSetup({
    isComplete: true,
    setupCompletedAt: '2026-12-05T09:00:00Z'
  });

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
    expect(fixture.nativeElement.textContent).toContain('General Setup');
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

    expect(setup.save).toHaveBeenCalledWith(jasmine.objectContaining({
      tradingName: 'Amber House',
      city: 'Udaipur',
      phone: null,
      outletName: 'Main hall',
      gstNumber: null,
      fssaiNumber: null
    }));
  });

  it('saves address, composition GST, a daily window, and one closure', async () => {
    setup.save.and.resolveTo({
      ...current,
      address: 'MI Road',
      gstScheme: 'composition',
      openTime: '09:00',
      closeTime: '23:00',
      closures: [{ closedOn: '2026-12-25', reason: null }]
    });

    const component = fixture.componentInstance;
    component.address = 'MI Road';
    component.gstScheme = 'composition';
    component.openTime = '09:00';
    component.closeTime = '23:00';
    component.closureDate = '25/12/2026';
    component.addClosure();
    await component.save();
    fixture.detectChanges();

    expect(setup.save).toHaveBeenCalledWith(jasmine.objectContaining({
      address: 'MI Road',
      gstScheme: 'composition',
      taxMode: 'inclusive',
      openTime: '09:00',
      closeTime: '23:00',
      closures: [{ closedOn: '2026-12-25', reason: null }]
    }));
    expect(fixture.nativeElement.textContent).toContain('25/12/2026');
    expect(fixture.nativeElement.textContent).toContain('General setup saved.');
  });

  it('cancel restores the loaded closure list', () => {
    const component = fixture.componentInstance;
    component.closureDate = '25/12/2026';
    component.addClosure();
    expect(component.dirty()).toBeTrue();

    component.cancel();

    expect(component.closures).toEqual([]);
    expect(component.dirty()).toBeFalse();
  });
});
