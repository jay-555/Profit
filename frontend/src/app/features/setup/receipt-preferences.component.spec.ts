import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ReceiptPreferencesComponent } from './receipt-preferences.component';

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
});
