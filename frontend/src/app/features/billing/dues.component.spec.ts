import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { DueEntry, DuesComponent, groupDues, validDueList } from './dues.component';

const due = (over: Partial<DueEntry> = {}): DueEntry => ({ paymentId: 'p1', billId: 'b1', billNumber: 'TBL/1', customerId: 'c1', customerName: 'Asha',
  customerPhone: '+919800000001', dueMinor: 50000, collectedMinor: 0, outstandingMinor: 50000, recordedAt: '2026-12-21T10:00:00Z', ...over });

describe('Dues', () => {
  it('groups dues by customer, most owed first, and searches name, phone and bill', () => {
    const list = [due(), due({ paymentId: 'p2', billId: 'b2', billNumber: 'TBL/2', outstandingMinor: 20000, dueMinor: 20000 }),
      due({ paymentId: 'p3', customerId: 'c2', customerName: 'Ravi', customerPhone: '+919800000002', billNumber: 'TBL/3', dueMinor: 90000, outstandingMinor: 90000 })];
    expect(groupDues(list, '').map(c => [c.name, c.outstandingMinor, c.dues.length])).toEqual([['Ravi', 90000, 1], ['Asha', 70000, 2]]);
    expect(groupDues(list, 'tbl/2').map(c => c.name)).toEqual(['Asha']);
    expect(groupDues(list, '0002').map(c => c.name)).toEqual(['Ravi']);
  });

  it('refuses a list whose amounts do not add up', () => {
    expect(validDueList({ dues: [due()], outstandingMinor: 50000 })).toBeTrue();
    expect(validDueList({ dues: [due({ collectedMinor: 100 })], outstandingMinor: 50000 })).toBeFalse();
  });

  describe('screen', () => {
    let fixture: ComponentFixture<DuesComponent>;
    let http: HttpTestingController;
    let perms: string[];
    const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
    const el = <T extends HTMLElement>(sel: string) => (fixture.nativeElement as HTMLElement).querySelector(sel) as T | null;
    const settle = async () => { await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); };
    const typeIn = async (sel: string, v: string) => { const i = el<HTMLInputElement>(sel)!; i.value = v; i.dispatchEvent(new Event('input')); await settle(); };

    async function open() {
      perms ??= ['billing:read', 'payments:collect'];
      TestBed.configureTestingModule({
        imports: [DuesComponent],
        providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
          { provide: TenantService, useValue: { activeTenantId: signal('t') } },
          { provide: OutletSelectionService, useValue: { selected: signal({ id: 'o', tenantId: 't', name: 'Main', isActive: true }) } },
          { provide: PermissionService, useValue: { hasPermission: (p: string) => perms.includes(p), permissions: () => perms } }],
      });
      http = TestBed.inject(HttpTestingController);
      fixture = TestBed.createComponent(DuesComponent);
      fixture.detectChanges(); await settle();
      const req = http.expectOne(r => r.method === 'GET' && r.url.endsWith('/billing/dues'));
      expect(req.request.headers.get('X-Outlet-Id')).toBe('o');
      req.flush({ dues: [due()], outstandingMinor: 50000 }); await settle();
    }
    afterEach(() => { http.verify(); perms = undefined as unknown as string[]; });

    it('lists what each customer owes and collects part of it in cash', async () => {
      await open();
      expect(text()).toContain('Asha');
      expect(text()).toContain('₹500.00');
      el<HTMLButtonElement>('[data-action="open-collect"]')!.click(); await settle();
      expect(el<HTMLInputElement>('[data-collect="amount"]')!.value).toBe('500');
      await typeIn('[data-collect="amount"]', '300');
      await typeIn('[data-collect="tender"]', '500');
      expect(text()).toContain('Change to return');
      el<HTMLButtonElement>('[data-action="collect"]')!.click(); await settle();
      const post = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/billing/dues/p1/collect'));
      expect(post.request.body).toEqual(jasmine.objectContaining({ amountMinor: 30000, cashTenderedMinor: 50000 }));
      post.flush({ amountMinor: 30000, changeMinor: 20000, outstandingMinor: 20000 }); await settle();
      http.expectOne(r => r.method === 'GET' && r.url.endsWith('/billing/dues')).flush({ dues: [due({ collectedMinor: 30000, outstandingMinor: 20000 })], outstandingMinor: 20000 });
      await settle();
      expect(text()).toContain('Return change 200.00');
      expect(text()).toContain('200.00 is still Due Amount');
    });

    it('keeps the same retry id when the server does not answer', async () => {
      await open();
      el<HTMLButtonElement>('[data-action="open-collect"]')!.click(); await settle();
      el<HTMLButtonElement>('[data-action="collect"]')!.click(); await settle();
      const first = http.expectOne(r => r.method === 'POST');
      const op = first.request.body.operationId;
      first.flush(null, { status: 502, statusText: 'x' }); await settle();
      expect(text()).toContain('will not be recorded twice');
      el<HTMLButtonElement>('[data-action="collect"]')!.click(); await settle();
      const again = http.expectOne(r => r.method === 'POST');
      expect(again.request.body.operationId).toBe(op);
      again.flush({ code: 'more_than_due' }, { status: 409, statusText: 'Conflict' }); await settle();
      http.expectOne(r => r.method === 'GET').flush({ dues: [], outstandingMinor: 0 }); await settle();
      expect(text()).toContain('more than this customer still owes');
    });

    it('will not collect more than is left or less cash than the amount', async () => {
      await open();
      el<HTMLButtonElement>('[data-action="open-collect"]')!.click(); await settle();
      await typeIn('[data-collect="amount"]', '600');
      expect(text()).toContain('more than is left');
      await typeIn('[data-collect="amount"]', '300');
      await typeIn('[data-collect="tender"]', '200');
      expect(text()).toContain('less than the amount');
      expect(el<HTMLButtonElement>('[data-action="collect"]')!.disabled).toBeTrue();
    });

    it('shows dues read-only to a role that cannot take cash', async () => {
      perms = ['billing:read'];
      await open();
      expect(text()).toContain('Asha');
      expect(el('[data-action="open-collect"]')).toBeNull();
    });
  });
});
