import { TestBed } from '@angular/core/testing';
import { DeliveryCustomer, DeliveryCustomerComponent } from './delivery-customer.component';

describe('DeliveryCustomerComponent', () => {
  function render(value: DeliveryCustomer) {
    const fixture = TestBed.createComponent(DeliveryCustomerComponent);
    fixture.componentRef.setInput('value', value);
    const saved: DeliveryCustomer[] = [];
    fixture.componentInstance.saved.subscribe(v => saved.push(v));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const button = (name: string) => [...el.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!;
    return { fixture, c: fixture.componentInstance, el, saved, button };
  }

  it('asks straight away on a new delivery and saves only complete details', () => {
    const { fixture, c, el, saved, button } = render({ phone: '', name: '', address: '' });
    expect(el.querySelector('dialog')?.open).toBeTrue();
    expect(button('Save').disabled).toBeTrue();
    c.patch({ phone: '98765', name: 'Asha' }); fixture.detectChanges();
    expect(el.textContent).toContain('Enter a valid mobile number.');
    c.save();
    expect(saved).toEqual([]);
    c.patch({ phone: '9876543210', address: '12 MG Road' }); fixture.detectChanges();
    button('Save').click(); fixture.detectChanges();
    expect(saved).toEqual([{ phone: '9876543210', name: 'Asha', address: '12 MG Road' }]);
    expect(el.querySelector('dialog')?.open).toBeFalse();
  });

  it('shows who it is for, and Cancel leaves the details as they were', () => {
    const { fixture, c, el, saved, button } = render({ phone: '9876543210', name: 'Asha', address: '12 MG Road' });
    expect(el.querySelector('dialog')?.open).toBeFalse();
    const chip = el.querySelector<HTMLButtonElement>('.tc-chip')!;
    expect(chip.textContent?.trim()).toBe('Asha');
    chip.click(); fixture.detectChanges();
    c.patch({ name: 'Ravi' }); fixture.detectChanges();
    button('Cancel').click(); fixture.detectChanges();
    expect(saved).toEqual([]);
    expect(chip.textContent).toContain('Asha');
  });
});
