import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { inputsWithoutHelp } from './input-help.testing';
import { OutletPricingComponent } from './outlet-pricing.component';

describe('OutletPricingComponent', () => {
  it('labels and explains every input and says how to correct a wrong price', async () => {
    const outlet = { id: 'o1', tenantId: 't1', name: 'Indiranagar', isActive: true };
    TestBed.configureTestingModule({
      imports: [OutletPricingComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: TenantService, useValue: { activeTenant: signal({ role: 'owner' }), activeTenantId: signal('t1') } },
        { provide: AuthService, useValue: { user: signal({ id: 'u1' }) } },
        { provide: OutletSelectionService, useValue: { selected: signal(outlet), registerBlocker: () => () => undefined } }
      ]
    });
    const fixture = TestBed.createComponent(OutletPricingComponent);
    const page = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const variant = { id: 'v1', tenantId: 't1', menuItemId: 'd1', name: 'Half', price: 180 };
    http.expectOne((request) => request.url.endsWith('/menu/items'))
      .flush([{ id: 'd1', tenantId: 't1', name: 'Paneer Tikka', archivedAt: null, variants: [variant], modifierGroups: [] }]);
    await fixture.whenStable();

    page.chooseDish('d1');
    const choosing = page.choose('variants', 'v1', 'Half');
    http.expectOne((request) => request.url.endsWith('/outlet-pricing')).flush({
      variantId: 'v1', catalogPrice: 180, catalogAvailable: true, priceOverride: null,
      outletAvailable: null, effectivePrice: 180, effectiveAvailable: true
    });
    await choosing;
    page.price.set('abc');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('input, select').length).toBe(3);
    expect(inputsWithoutHelp(root)).toEqual([]);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Enter a price such as 340');
    http.verify();
  });
});
