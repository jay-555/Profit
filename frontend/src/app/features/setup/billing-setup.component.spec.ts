import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { PaymentPreferencesService } from '../../core/tenant/payment-preferences.service';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { RestaurantSetup } from '../../core/models/restaurant-setup.models';
import { BillingSetupComponent } from './billing-setup.component';

describe('BillingSetupComponent', () => {
  const config = { gstNumber: '08ABCDE1234F1Z5', gstScheme: 'regular', taxMode: 'inclusive', invoicePrefix: 'INV', currency: 'INR' } as RestaurantSetup;
  function setup(selectedOutlet: { id: string } | null = { id: 'outlet-1' }) {
    const service = jasmine.createSpyObj<RestaurantSetupService>('RestaurantSetupService', ['getOutlet', 'availableOutlets', 'save', 'saveOutlet']);
    service.availableOutlets.and.resolveTo([{ id: 'outlet-1', name: 'Main' }]);
    service.getOutlet.and.resolveTo(config);
    TestBed.configureTestingModule({ imports: [BillingSetupComponent], providers: [provideRouter([]), provideHttpClient(withXhr()), provideHttpClientTesting(), { provide: OutletSelectionService, useValue: { selected: () => selectedOutlet, loading: () => false, choices: () => [], registerBlocker: () => () => undefined } }, { provide: PaymentPreferencesService, useValue: { get: async () => ({ cash: true, upi: true, debitCard: true, creditCard: true }) } }, { provide: RestaurantSetupService, useValue: service }] });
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
    expect(service.saveOutlet).not.toHaveBeenCalled();
    expect(service.getOutlet).toHaveBeenCalledWith('outlet-1');
  });

  it('requires explicit selection for multiple outlets and loads the selected outlet', async () => {
    const { component, service } = setup(null);
    service.availableOutlets.and.resolveTo([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
    await component.load();
    expect(component.setup()).toBeNull();
    expect(service.getOutlet).not.toHaveBeenCalled();
    await component.switchOutlet('b');
    expect(service.getOutlet).toHaveBeenCalledWith('b');
    expect(component.setup()).toEqual(config);
  });

  it('clears stale data on load failure and supports retry', async () => {
    const { component, service } = setup();
    await component.load();
    service.getOutlet.and.rejectWith(new Error('Unavailable'));
    await component.load();
    expect(component.setup()).toBeNull();
    expect(component.error()).toBeTruthy();
    service.getOutlet.and.resolveTo(config);
    await component.load();
    expect(component.setup()).toEqual(config);
    expect(component.error()).toBeNull();
  });
});
