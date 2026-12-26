import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { InvoiceNumberPreviewComponent } from './invoice-number-preview.component';

describe('InvoiceNumberPreviewComponent', () => {
  it('uses read-only preview API and clears stale result', async () => {
    TestBed.configureTestingModule({ imports: [InvoiceNumberPreviewComponent], providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    const fixture = TestBed.createComponent(InvoiceNumberPreviewComponent);
    fixture.componentRef.setInput('prefix', 'INV');
    fixture.componentRef.setInput('outletId', 'outlet-1');
    const component = fixture.componentInstance;
    component.date = '01/04/2027';
    const pending = component.preview();
    const http = TestBed.inject(HttpTestingController);
    const request = http.expectOne(r => r.url.endsWith('/invoice-number-preview'));
    expect(request.request.headers.get('X-Outlet-Id')).toBe('outlet-1');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('date')).toBe('2027-04-01');
    expect(request.request.params.has('prefix')).toBeFalse();
    request.flush({ number: 'INV/2728/000001', financialYearStart: 2027, financialYearEnd: 2028, invoiceDate: '2027-04-01', sequence: 1 });
    await pending;
    expect(component.result()?.number).toBe('INV/2728/000001');
    component.clear();
    expect(component.result()).toBeNull();
    fixture.componentRef.setInput('prefix', 'TOOLONG');
    await component.preview();
    http.verify();
  });
});
