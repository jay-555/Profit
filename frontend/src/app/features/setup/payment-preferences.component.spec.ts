import { TestBed } from '@angular/core/testing';
import { PaymentPreferencesService } from '../../core/tenant/payment-preferences.service';
import { PaymentPreferencesComponent } from './payment-preferences.component';

describe('PaymentPreferencesComponent', () => {
  const initial = { cash: true, upi: true, debitCard: false, creditCard: false };
  function setup() {
    const api = jasmine.createSpyObj<PaymentPreferencesService>('PaymentPreferencesService', ['get', 'save']);
    api.get.and.resolveTo(initial);
    TestBed.configureTestingModule({ imports: [PaymentPreferencesComponent], providers: [{ provide: PaymentPreferencesService, useValue: api }] });
    return { api, component: TestBed.createComponent(PaymentPreferencesComponent).componentInstance };
  }
  it('saves changes and reloads persisted preferences', async () => {
    const { api, component } = setup();
    await component.load();
    component.toggle('cash', false);
    const updated = { ...initial, cash: false };
    api.save.and.resolveTo(updated);
    await component.save();
    expect(api.save).toHaveBeenCalledWith(updated);
    api.get.and.resolveTo(updated);
    await component.load();
    expect(component.draft()).toEqual(updated);
    expect(component.dirty()).toBeFalse();
  });
  it('blocks disabling all methods and supports cancel', async () => {
    const { api, component } = setup();
    await component.load();
    component.toggle('cash', false);
    component.toggle('upi', false);
    await component.save();
    expect(api.save).not.toHaveBeenCalled();
    component.cancel();
    expect(component.draft()).toEqual(initial);
  });
  it('retains unsaved changes after failure', async () => {
    const { api, component } = setup();
    await component.load();
    component.toggle('cash', false);
    api.save.and.rejectWith(new Error('Unavailable'));
    await component.save();
    expect(component.dirty()).toBeTrue();
    expect(component.error()).toBeTruthy();
  });
});
