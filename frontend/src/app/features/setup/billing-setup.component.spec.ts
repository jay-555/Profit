import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { PaymentPreferencesService } from '../../core/tenant/payment-preferences.service';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { RestaurantSetup } from '../../core/models/restaurant-setup.models';
import { BillingSetupComponent } from './billing-setup.component';

describe('BillingSetupComponent', () => {
  const config = { gstNumber: '08ABCDE1234F1Z5', gstScheme: 'regular', taxMode: 'inclusive', invoicePrefix: 'INV', currency: 'INR' } as RestaurantSetup;
  function setup() {
    const service = jasmine.createSpyObj<RestaurantSetupService>('RestaurantSetupService', ['get', 'save']);
    service.get.and.resolveTo(config);
    TestBed.configureTestingModule({ imports: [BillingSetupComponent], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: PaymentPreferencesService, useValue: { get: async () => ({ cash: true, upi: true, debitCard: true, creditCard: true }) } }, { provide: RestaurantSetupService, useValue: service }] });
    const fixture = TestBed.createComponent(BillingSetupComponent);
    return { fixture, service, component: fixture.componentInstance };
  }

  it('displays saved Indian billing preferences without writing settings', async () => {
    const { fixture, service } = setup();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(config.gstNumber!);
    expect(fixture.nativeElement.textContent).toContain('INR (₹)');
    expect(fixture.nativeElement.querySelector('a[href="/setup/general"]')).not.toBeNull();
    expect(service.save).not.toHaveBeenCalled();
  });

  it('clears stale data on load failure and supports retry', async () => {
    const { component, service } = setup();
    await component.load();
    service.get.and.rejectWith(new Error('Unavailable'));
    await component.load();
    expect(component.setup()).toBeNull();
    expect(component.error()).toBeTruthy();
    service.get.and.resolveTo(config);
    await component.load();
    expect(component.setup()).toEqual(config);
    expect(component.error()).toBeNull();
  });
});
