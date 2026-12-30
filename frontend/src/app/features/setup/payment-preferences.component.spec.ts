import { TestBed } from '@angular/core/testing';
import { PaymentPreferencesService } from '../../core/tenant/payment-preferences.service';
import { PaymentPreferencesComponent } from './payment-preferences.component';

describe('PaymentPreferencesComponent', () => {
  const initial = { cash: true, upi: true, debitCard: false, creditCard: false };
  function setup() {
    const api = jasmine.createSpyObj<PaymentPreferencesService>('PaymentPreferencesService', ['get', 'save']);
    api.get.and.resolveTo(initial);
    TestBed.configureTestingModule({ imports: [PaymentPreferencesComponent], providers: [{ provide: PaymentPreferencesService, useValue: api }] });
    const fixture = TestBed.createComponent(PaymentPreferencesComponent);
    return { api, fixture, component: fixture.componentInstance };
  }
  it('associates each label with its native checkbox and restores it on cancel', async () => {
    const { fixture, component } = setup();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const labels = fixture.nativeElement.querySelectorAll('label.desk-checkbox') as NodeListOf<HTMLLabelElement>;
    expect(labels.length).toBe(4);
    const cash = labels[0].control as HTMLInputElement;
    expect(cash.checked).toBeTrue();
    labels[0].click();
    expect(component.draft()?.cash).toBeFalse();
    fixture.detectChanges();
    component.cancel();
    fixture.detectChanges();
    expect(cash.checked).toBeTrue();
  });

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
  it('offers Other only when the server can keep it, and never as the only type left', async () => {
    const { api, component } = setup();
    api.get.and.resolveTo({ ...initial, other: null });
    await component.load();
    expect(component.shown().map(m => m.key)).toEqual(['cash', 'upi', 'debitCard', 'creditCard']);
    api.get.and.resolveTo({ ...initial, other: true });
    await component.load();
    expect(component.shown().at(-1)?.key).toBe('other');
    component.toggle('cash', false); component.toggle('upi', false);
    expect(component.valid()).toBeFalse();
    component.cancel(); component.toggle('other', false);
    expect(component.dirty()).toBeTrue();
    api.save.and.resolveTo({ ...initial, other: false });
    await component.save();
    expect(api.save).toHaveBeenCalledWith({ ...initial, other: false });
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
