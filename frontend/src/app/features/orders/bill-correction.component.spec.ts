import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PermissionService } from '../../core/auth/permission.service';
import { BillCorrectionComponent, correctionEffect } from './bill-correction.component';

describe('Bill correction review', () => {
  it('shows kitchen, tax, inventory and balance before a void is confirmed', () => {
    expect(correctionEffect('void')).toContain('Kitchen ticket stays sent');
    expect(correctionEffect('void')).toContain('Issued tax stays unchanged');
    expect(correctionEffect('void')).toContain('Inventory is not restocked');
    expect(correctionEffect('void')).toContain('does not change the paid balance');
    expect(correctionEffect('comp')).toContain('comp');
    expect(correctionEffect('refund')).toContain('original payment');
  });
});

describe('Bill correction request', () => {
  const scope = { tenantId: 't', outletId: 'o', userId: 'requester' };
  const billId = 'b1';
  const itemId = '11111111-1111-4111-8111-111111111111';
  let fixture: ComponentFixture<BillCorrectionComponent>;
  let http: HttpTestingController;
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const button = (label: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(b => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const settle = async () => { await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); };

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [BillCorrectionComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(),
        { provide: PermissionService, useValue: { hasPermission: () => true, hasAllPermissions: () => true } }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(BillCorrectionComponent);
    fixture.componentRef.setInput('scope', scope);
    fixture.componentRef.setInput('billId', billId);
    fixture.componentRef.setInput('lines', [{ orderItemId: itemId, itemName: 'Paneer', totalMinor: 105000 }]);
    fixture.detectChanges();
    await settle();
    http.expectOne(r => r.url.endsWith(`/bills/${billId}/corrections`)).flush([]);
    http.expectOne(r => r.url.endsWith(`/bills/${billId}/payments`)).flush({ payments: [] });
    await settle();
  });
  afterEach(() => { fixture.destroy(); http.verify(); });

  it('requires a reason before a correction request is sent', async () => {
    const item = (fixture.nativeElement as HTMLElement).querySelectorAll('select')[1] as HTMLSelectElement;
    item.value = itemId; item.dispatchEvent(new Event('change'));
    const amount = (fixture.nativeElement as HTMLElement).querySelector('input') as HTMLInputElement;
    amount.value = '50'; amount.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Review correction')!.click();
    fixture.detectChanges();
    button('Confirm correction request')!.click();
    await settle();
    expect(text()).toContain('enter an amount and a reason');
    http.expectNone(r => r.method === 'POST');
  });

  it('hides approval from the person who requested the correction', async () => {
    fixture.componentInstance.rows.set([{
      id: 'c1', kind: 'void', status: 'pending', reason: 'Sent twice', amountMinor: 5000,
      requestedBy: 'requester', approvedBy: null,
    }]);
    fixture.detectChanges();
    expect(button('Approve correction')).toBeUndefined();
    expect(text()).toContain('The person who requested this cannot approve it');
  });
});
