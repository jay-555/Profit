import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ActiveBillPage } from '../../core/models/order.models';
import { OrdersService } from '../../core/tenant/orders.service';
import { ActiveBillsComponent } from './active-bills.component';

describe('Active bills', () => {
  const scope = { tenantId: 'brand', outletId: 'north' };
  const page: ActiveBillPage = {
    rows: [{
      id: 'check-1', sessionId: 'session-1', orderId: 'order-1', orderNumber: 'A1B2C3D4E5F6',
      invoiceNumber: null, tables: 'T07', customerName: 'Kavya', type: 'dine-in',
      status: 'draft', amount: 295, amountKind: 'estimate', updatedAt: '2026-12-19T10:00:00Z', consolidated: true
    }],
    nextCursor: null
  };
  let fixture: ComponentFixture<ActiveBillsComponent>;
  let api: jasmine.SpyObj<OrdersService>;

  const render = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    api = jasmine.createSpyObj('OrdersService', ['activeBills']);
    api.activeBills.and.returnValue(of(page));
    await TestBed.configureTestingModule({
      imports: [ActiveBillsComponent],
      providers: [provideRouter([]), { provide: OrdersService, useValue: api }]
    }).compileComponents();
    fixture = TestBed.createComponent(ActiveBillsComponent);
    fixture.componentRef.setInput('scope', scope);
    fixture.componentRef.setInput('canReadBilling', true);
    fixture.componentRef.setInput('canFindCustomers', true);
    await render();
  });

  it('lists an open dine-in draft with resume cart', async () => {
    await render();
    expect(fixture.nativeElement.textContent).toContain('#A1B2C3D4E5F6');
    expect(fixture.nativeElement.textContent).toContain('T07');
    expect(fixture.nativeElement.textContent).toContain('Draft');
    expect(fixture.nativeElement.textContent).toContain('Resume cart');
    expect(api.activeBills).toHaveBeenCalledWith(scope, '', false, null);
  });

  it('searches by table and shows an empty match', async () => {
    api.activeBills.and.returnValue(of({ rows: [], nextCursor: null }));
    fixture.componentInstance.search('no match');
    await render();
    await new Promise(resolve => setTimeout(resolve, 220));
    await render();
    expect(fixture.nativeElement.textContent).toContain('No active bills match this search.');
    expect(api.activeBills).toHaveBeenCalledWith(scope, 'no match', false, null);
  });

  it('shows a retry message when the list cannot be loaded', async () => {
    api.activeBills.and.returnValue(throwError(() => new Error('unavailable')));
    fixture.componentInstance.refresh();
    await render();
    expect(fixture.nativeElement.textContent).toContain('Active bills could not be loaded.');
  });

  it('filters payment-due bills for staff who can read billing', async () => {
    api.activeBills.and.returnValue(of({
      rows: [{ ...page.rows[0], status: 'payment-due', amount: 781, amountKind: 'due', invoiceNumber: 'INV-0186' }],
      nextCursor: null
    }));
    fixture.componentInstance.filter(true);
    await render();
    expect(fixture.nativeElement.textContent).toContain('Payment due');
    expect(fixture.nativeElement.textContent).toContain('Continue payment');
    expect(api.activeBills).toHaveBeenCalledWith(scope, '', true, null);
  });
});
