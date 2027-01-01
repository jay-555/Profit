import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { OutletCouponsService, OutletCoupon } from '../../core/tenant/outlet-coupons.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { CouponsSetupComponent, readCoupon } from './coupons.component';

describe('Coupon setup', () => {
  const coupon: OutletCoupon = { id: 'c1', code: 'SAVE10', kind: 'percentage', value: 1000, minSubtotalMinor: 0, active: true, createdAt: '2026-12-24T00:00:00Z' };

  function setup(perms: string[], page = { available: true, coupons: [coupon] }) {
    const api = {
      list: jasmine.createSpy('list').and.resolveTo(page),
      create: jasmine.createSpy('create').and.resolveTo(coupon),
      disable: jasmine.createSpy('disable').and.resolveTo({ ...coupon, active: false }),
    };
    TestBed.configureTestingModule({
      imports: [CouponsSetupComponent],
      providers: [
        provideRouter([]),
        { provide: OutletCouponsService, useValue: api },
        { provide: OutletSelectionService, useValue: { selected: () => ({ id: 'o1', name: 'Main' }) } },
        { provide: PermissionService, useValue: { hasPermission: (p: string) => perms.includes(p) } },
      ],
    });
    const fixture = TestBed.createComponent(CouponsSetupComponent);
    return { fixture, api, el: fixture.nativeElement as HTMLElement };
  }
  async function ready(f: { detectChanges(): void; whenStable(): Promise<unknown> }) { f.detectChanges(); await f.whenStable(); f.detectChanges(); }
  function type(el: HTMLElement, sel: string, v: string) { const i = el.querySelector(sel) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); }

  it('lists outlet coupons for the owner', async () => {
    const { fixture, el } = setup(['tenant:manage']);
    await ready(fixture);
    expect(el.textContent).toContain('SAVE10');
    expect(el.textContent).toContain('10% off');
    expect(el.textContent).toContain('Active');
  });

  it('lets the owner create and disable a coupon', async () => {
    const { fixture, api, el } = setup(['tenant:manage']);
    await ready(fixture);
    type(el, '[data-coupon="code"]', 'diwali');
    type(el, '[data-coupon="amount"]', '10');
    fixture.detectChanges();
    (el.querySelector('[data-action="create-coupon"]') as HTMLButtonElement).click();
    await ready(fixture);
    expect(api.create).toHaveBeenCalledWith('o1', { code: 'DIWALI', kind: 'percentage', value: 1000, minSubtotalMinor: 0 });
    (el.querySelector('[data-action="disable-SAVE10"]') as HTMLButtonElement).click();
    await ready(fixture);
    expect(api.disable).toHaveBeenCalledWith('o1', 'c1');
  });

  it('hides create and disable from staff who are not the owner', async () => {
    const { fixture, el } = setup(['billing:checkout']);
    await ready(fixture);
    expect(el.querySelector('[data-action="create-coupon"]')).toBeNull();
    expect(el.querySelector('[data-action="disable-SAVE10"]')).toBeNull();
    expect(el.textContent).toContain('Only the owner can create or disable coupons.');
  });

  it('says a database update is needed before coupons can be managed', async () => {
    const { fixture, el } = setup(['tenant:manage'], { available: false, coupons: [] });
    await ready(fixture);
    expect(el.textContent).toContain('need a database update');
  });

  it('reads percentage and rupee coupons into API units', () => {
    expect(readCoupon({ code: 'save10', kind: 'percentage', amount: '10', minimum: '200' }))
      .toEqual({ code: 'SAVE10', kind: 'percentage', value: 1000, minSubtotalMinor: 20000 });
    expect(readCoupon({ code: 'FLAT50', kind: 'fixed', amount: '50', minimum: '' }))
      .toEqual({ code: 'FLAT50', kind: 'fixed', value: 5000, minSubtotalMinor: 0 });
    expect(readCoupon({ code: 'A', kind: 'percentage', amount: '10', minimum: '' })).toContain('2 to 32');
  });
});
