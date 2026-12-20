import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { PosSessionBillingComponent } from './pos-session-billing.component';

describe('PosSessionBillingComponent', () => {
  const scope = { tenantId: 'brand', outletId: 'north', userId: 'cashier-1' };
  const sessionId = '11111111-1111-4111-8111-111111111111';
  let fixture: ComponentFixture<PosSessionBillingComponent>;
  let http: jasmine.SpyObj<HttpClient>;

  async function render(options: { kitchenReady?: boolean; canCheckout?: boolean } = {}) {
    fixture = TestBed.createComponent(PosSessionBillingComponent);
    fixture.componentRef.setInput('scope', scope);
    fixture.componentRef.setInput('sessionId', sessionId);
    fixture.componentRef.setInput('kitchenReady', options.kitchenReady ?? true);
    fixture.componentRef.setInput('canCheckout', options.canCheckout ?? true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    http = jasmine.createSpyObj('HttpClient', ['get', 'post']);
    (http.get as unknown as jasmine.Spy).and.callFake((url: string) => {
      if (url.includes('bill-requests')) return of({ items: [] });
      return of({ sessionId, revision: 'A'.repeat(64), confirmedPayableMinor: 13126 });
    });
    await TestBed.configureTestingModule({
      imports: [PosSessionBillingComponent],
      providers: [
        provideRouter([]),
        { provide: HttpClient, useValue: http },
        { provide: PermissionService, useValue: { hasPermission: () => true, permissions: () => ['billing:settle'] } }
      ]
    }).compileComponents();
  });

  it('asks staff to wait until kitchen tickets are served', async () => {
    await render({ kitchenReady: false });
    expect(fixture.nativeElement.textContent).toContain('Checkout waits until all kitchen tickets are verified as served.');
    expect(fixture.nativeElement.querySelector('button')).toBeNull();
  });

  it('hides bill request when checkout permission is missing', async () => {
    await render({ canCheckout: false });
    expect(fixture.nativeElement.textContent).toContain('Ask a cashier to issue and settle this bill.');
    expect(http.get).not.toHaveBeenCalled();
  });

  it('requests a session bill from the server estimate', async () => {
    http.post.and.returnValue(of({ sessionId, revision: 'A'.repeat(64), requestId: '22222222-2222-4222-8222-222222222222' }));
    await render();
    expect(fixture.nativeElement.textContent).toContain('Request bill');
    await fixture.componentInstance.requestBill();
    fixture.detectChanges();
    expect(http.post).toHaveBeenCalled();
    expect(fixture.componentInstance.ready()).toBeTrue();
  });

  it('opens the existing session desk when a bill request is already open', async () => {
    (http.get as unknown as jasmine.Spy).and.callFake((url: string) => {
      if (url.includes('bill-requests')) {
        return of({ items: [{ request: { sessionId } }] });
      }
      return of({ items: [], offset: 0, limit: 20 });
    });
    await render();
    expect(fixture.nativeElement.querySelector('app-session-desk')).not.toBeNull();
  });

  it('asks the cashier to retry after a stale bill request', async () => {
    http.post.and.returnValue(throwError(() => new HttpErrorResponse({ status: 409, statusText: 'Conflict' })));
    await render();
    await fixture.componentInstance.requestBill();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('The visit changed. Refresh billing and request the bill again.');
  });
});
