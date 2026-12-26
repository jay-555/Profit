import { TestBed } from '@angular/core/testing';
import { PermissionService } from '../../core/auth/permission.service';
import { LoyaltyRules, LoyaltyRulesService } from '../../core/tenant/loyalty-rules.service';
import { LoyaltyRulesComponent, readLoyaltyRules } from './loyalty-rules.component';

describe('Loyalty points settings', () => {
  const saved: LoyaltyRules = { enabled: false, spendPerPointMinor: 5000, pointValueMinor: 100, minRedeemPoints: 50, maxRedeemBps: 5000, configured: true };
  function setup(perms: string[], value: LoyaltyRules = saved) {
    const api = { get: jasmine.createSpy('get').and.resolveTo(value), save: jasmine.createSpy('save').and.callFake(async (v: Omit<LoyaltyRules, 'configured'>) => ({ ...v, configured: true })) };
    TestBed.configureTestingModule({ imports: [LoyaltyRulesComponent], providers: [
      { provide: LoyaltyRulesService, useValue: api },
      { provide: PermissionService, useValue: { permissions: () => perms, hasPermission: (p: string) => perms.includes(p) } }] });
    const fixture = TestBed.createComponent(LoyaltyRulesComponent);
    return { fixture, api, el: fixture.nativeElement as HTMLElement };
  }
  async function ready(f: { detectChanges(): void; whenStable(): Promise<unknown> }) { f.detectChanges(); await f.whenStable(); f.detectChanges(); }

  it('lets the owner turn points on with a new rate', async () => {
    const { fixture, api, el } = setup(['tenant:manage']);
    await ready(fixture);
    const box = el.querySelector('[data-rule="enabled"]') as HTMLInputElement;
    expect(box.checked).toBeFalse();
    box.checked = true; box.dispatchEvent(new Event('change'));
    const spend = el.querySelector('[data-rule="spend"]') as HTMLInputElement;
    expect(spend.value).toBe('50');
    spend.value = '100'; spend.dispatchEvent(new Event('input'));
    const share = el.querySelector('[data-rule="share"]') as HTMLInputElement;
    expect(share.value).toBe('50');
    share.value = '25'; share.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (el.querySelector('[data-action="save-loyalty"]') as HTMLButtonElement).click();
    await ready(fixture);
    expect(api.save).toHaveBeenCalledWith({ enabled: true, spendPerPointMinor: 10000, pointValueMinor: 100, minRedeemPoints: 50, maxRedeemBps: 2500 });
    expect(el.textContent).toContain('Loyalty points saved.');
  });

  it('is read-only for staff who are not the owner', async () => {
    const { fixture, el } = setup(['billing:read']);
    await ready(fixture);
    expect((el.querySelector('[data-rule="enabled"]') as HTMLInputElement).disabled).toBeTrue();
    expect(el.querySelector('[data-action="save-loyalty"]')).toBeNull();
  });

  it('says a database update is needed before points work', async () => {
    const { fixture, el } = setup(['tenant:manage'], { ...saved, configured: false });
    await ready(fixture);
    expect(el.textContent).toContain('need a database update');
    expect(el.querySelector('[data-rule="enabled"]')).toBeNull();
  });

  it('keeps the form and shows the reason when saving fails', async () => {
    const { fixture, api, el } = setup(['tenant:manage']);
    api.save.and.rejectWith(new Error('offline'));
    await ready(fixture);
    fixture.componentInstance.edit({ enabled: true });
    await fixture.componentInstance.save();
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    expect(fixture.componentInstance.draft()!.enabled).toBeTrue();
  });

  it('rejects rules it cannot save', () => {
    const draft = { enabled: true, spend: '50', value: '1', minimum: '50', share: '50' };
    for (const spend of ['', '0', '0.5', 'abc', '-5', '1000001']) expect(typeof readLoyaltyRules({ ...draft, spend })).toBe('string');
    for (const bad of [{ value: '0' }, { value: '10001' }, { minimum: '0' }, { minimum: '1.5' }, { share: '0' }, { share: '101' }])
      expect(typeof readLoyaltyRules({ ...draft, ...bad })).toBe('string');
    expect(readLoyaltyRules({ ...draft, spend: '1000000', value: '0.5' })).toEqual({ enabled: true, spendPerPointMinor: 100000000, pointValueMinor: 50, minRedeemPoints: 50, maxRedeemBps: 5000 });
  });
});
