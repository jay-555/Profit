import { TestBed } from '@angular/core/testing';
import { PermissionService } from '../../core/auth/permission.service';
import { BillRules, BillRulesService } from '../../core/tenant/bill-rules.service';
import { BillRulesComponent, readRules } from './bill-rules.component';

describe('Bill rules settings', () => {
  const saved: BillRules = { roundToRupee: true, cashierDiscountLimitBps: 0, cashierDiscountCapMinor: null, configured: true };
  function setup(perms: string[], value: BillRules = saved) {
    const api = { get: jasmine.createSpy('get').and.resolveTo(value), save: jasmine.createSpy('save').and.callFake(async (v: Omit<BillRules, 'configured'>) => ({ ...v, configured: true })) };
    TestBed.configureTestingModule({ imports: [BillRulesComponent], providers: [
      { provide: BillRulesService, useValue: api },
      { provide: PermissionService, useValue: { permissions: () => perms, hasPermission: (p: string) => perms.includes(p) } }] });
    const fixture = TestBed.createComponent(BillRulesComponent);
    return { fixture, api, el: fixture.nativeElement as HTMLElement };
  }
  async function ready(f: { detectChanges(): void; whenStable(): Promise<unknown> }) { f.detectChanges(); await f.whenStable(); f.detectChanges(); }
  function type(el: HTMLElement, sel: string, v: string) { const i = el.querySelector(sel) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); }

  it('lets the owner set a 10% cashier limit with a ₹200 cap', async () => {
    const { fixture, api, el } = setup(['tenant:manage', 'billing:read']);
    await ready(fixture);
    expect((el.querySelector('[data-rule="round"]') as HTMLInputElement).checked).toBeTrue();
    type(el, '[data-rule="percent"]', '10'); type(el, '[data-rule="cap"]', '200'); fixture.detectChanges();
    (el.querySelector('[data-action="save-rules"]') as HTMLButtonElement).click();
    await ready(fixture);
    expect(api.save).toHaveBeenCalledWith({ roundToRupee: true, cashierDiscountLimitBps: 1000, cashierDiscountCapMinor: 20000 });
    expect(el.textContent).toContain('Bill rules saved.');
  });

  it('lets the owner switch dues off once the database has them, and hides the switch before', async () => {
    const { fixture, api, el } = setup(['tenant:manage'], { ...saved, duesEnabled: true });
    await ready(fixture);
    const box = el.querySelector('[data-rule="dues"]') as HTMLInputElement;
    expect(box.checked).toBeTrue();
    box.checked = false; box.dispatchEvent(new Event('change')); fixture.detectChanges();
    (el.querySelector('[data-action="save-rules"]') as HTMLButtonElement).click();
    await ready(fixture);
    expect(api.save).toHaveBeenCalledWith({ roundToRupee: true, cashierDiscountLimitBps: 0, cashierDiscountCapMinor: null, duesEnabled: false });
    TestBed.resetTestingModule();
    const older = setup(['tenant:manage'], { ...saved, duesEnabled: null });
    await ready(older.fixture);
    expect(older.el.querySelector('[data-rule="dues"]')).toBeNull();
  });

  it('is read-only for staff who are not the owner', async () => {
    const { fixture, el } = setup(['billing:read']);
    await ready(fixture);
    expect((el.querySelector('[data-rule="percent"]') as HTMLInputElement).disabled).toBeTrue();
    expect(el.querySelector('[data-action="save-rules"]')).toBeNull();
    expect(el.textContent).toContain('Only the owner can change these.');
  });

  it('says a database update is needed before the rules work', async () => {
    const { fixture, el } = setup(['tenant:manage'], { ...saved, roundToRupee: false, cashierDiscountLimitBps: 10000, configured: false });
    await ready(fixture);
    expect(el.textContent).toContain('need a database update');
    expect(el.querySelector('[data-rule="round"]')).toBeNull();
  });

  it('rejects limits it cannot save', () => {
    expect(readRules({ roundToRupee: true, percent: '101', cap: '' })).toContain('more than 100%');
    expect(readRules({ roundToRupee: true, percent: 'ten', cap: '' })).toContain('percentage');
    expect(readRules({ roundToRupee: true, percent: '12.5', cap: '-1' })).toContain('rupee cap');
    expect(readRules({ roundToRupee: false, percent: '12.5', cap: '' })).toEqual({ roundToRupee: false, cashierDiscountLimitBps: 1250, cashierDiscountCapMinor: null });
  });
});
