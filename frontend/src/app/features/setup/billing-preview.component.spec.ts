import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { BillingPreviewComponent } from './billing-preview.component';

describe('BillingPreviewComponent', () => {
  it('renders backend calculation and clears stale results', async () => {
    TestBed.configureTestingModule({ imports: [BillingPreviewComponent], providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(BillingPreviewComponent);
    fixture.componentRef.setInput('scheme', 'regular');
    fixture.componentRef.setInput('outletId', 'outlet-1');
    const component = fixture.componentInstance;
    component.classification = 'ordinary';
    const pending = component.calculate();
    const http = TestBed.inject(HttpTestingController);
    const request = http.expectOne(r => r.url.endsWith('/tenants/current/billing-preview'));
    expect(request.request.headers.get('X-Outlet-Id')).toBe('outlet-1');
    expect(request.request.method).toBe('POST');
    expect(request.request.body.classification).toBe('ordinary');
    request.flush({ amount: 1000, discount: 0, netAmount: 1000, rate: 5, cgst: 25, sgst: 25, total: 1050 });
    await pending;
    expect(component.result()?.total).toBe(1050);
    component.amount = null;
    await component.calculate();
    expect(component.error()).toContain('Enter an order amount');
    http.expectNone(r => r.url.endsWith('/billing-preview'));
    component.clear();
    expect(component.result()).toBeNull();
    http.verify();
  });
});
