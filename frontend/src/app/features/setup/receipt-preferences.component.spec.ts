import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ReceiptPreferencesComponent } from './receipt-preferences.component';
import { restaurantSetup } from '../../core/models/restaurant-setup.models';

describe('ReceiptPreferencesComponent', () => {
  it('loads, cancels and saves preferences', async () => {
    TestBed.configureTestingModule({ imports: [ReceiptPreferencesComponent], providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const component = TestBed.createComponent(ReceiptPreferencesComponent).componentInstance;
    const http = TestBed.inject(HttpTestingController);
    const initial = { paperWidth: 80, footer: 'Thanks', showPayment: true, showGstin: true, showFssai: true, showAddress: false, showPhone: false, showLegalName: false };
    const loading = component.load();
    http.expectOne(r => r.url.endsWith('/receipt-preferences')).flush(initial);
    await loading;
    component.edit({ paperWidth: 58, showAddress: true });
    component.cancel();
    expect(component.draft()).toEqual(initial);
    component.edit({ paperWidth: 58, showAddress: true });
    const saving = component.save();
    const request = http.expectOne(r => r.url.endsWith('/receipt-preferences'));
    expect(request.request.method).toBe('PUT');
    expect(request.request.body.paperWidth).toBe(58);
    expect(request.request.body.showAddress).toBeTrue();
    request.flush({...initial, paperWidth: 58, showAddress: true});
    await saving;
    expect(component.dirty()).toBeFalse();
    const reloading = component.load();
    http.expectOne(r => r.url.endsWith('/receipt-preferences')).flush({...initial, paperWidth: 58, showAddress: true});
    await reloading;
    expect(component.draft()?.showAddress).toBeTrue();
    http.verify();
  });

  it('previews the bill with the settings on screen, and warns when a GST detail is off', async () => {
    TestBed.configureTestingModule({ imports: [ReceiptPreferencesComponent], providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(ReceiptPreferencesComponent);
    fixture.componentRef.setInput('setup', restaurantSetup({ gstNumber: '08ABCDE1234F1Z5', address: '12 MG Road' }));
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/receipt-preferences')).flush({ paperWidth: 80, footer: 'Thanks', showPayment: true,
      showGstin: true, showFssai: true, showAddress: false, showPhone: false, showLegalName: false,
      header: '', headerAlign: 'center', textSize: 'normal', showItemRate: true, showModifiers: true, showItemTax: false });
    await fixture.whenStable(); fixture.detectChanges();
    const paper = () => (fixture.nativeElement as HTMLElement).querySelector('app-bill-paper')!.shadowRoot!.textContent!;
    expect(paper()).toContain('SAMPLE - NOT AN INVOICE');
    expect(paper()).not.toContain('12 MG Road');
    expect(fixture.nativeElement.textContent).toContain('will not print: outlet address');
    fixture.componentInstance.edit({ showAddress: true, header: 'Pure veg' });
    fixture.detectChanges();
    expect(paper()).toContain('12 MG Road');
    expect(paper()).toContain('Pure veg');
    expect(fixture.nativeElement.textContent).not.toContain('will not print');
  });
});
