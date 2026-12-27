import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { AdminAccess } from '../../core/models/admin.models';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { ACTION_KEYS } from './admin-features';
import { SuperAdminAccessComponent } from './super-admin-access.component';
import { unsavedAccessGuard } from './unsaved-access.guard';

function access(over: Partial<AdminAccess> = {}, permissions: string[] = ACTION_KEYS): AdminAccess {
  return {
    admin: {
      membershipId: 'm1', userId: 'u1', name: 'Meera Nair', email: 'meera@example.test', role: 'owner', isActive: true,
      tenantId: 't1', tenantName: 'Spice Route', tenantSlug: 'spice-route', createdAt: '2026-12-01T00:00:00Z', permissions
    },
    onlyActiveOwner: true, history: [], ...over
  };
}

describe('SuperAdminAccessComponent', () => {
  let service: jasmine.SpyObj<AdminRestaurantsService>;
  let fixture: ComponentFixture<SuperAdminAccessComponent>;
  const text = () => fixture.nativeElement.textContent as string;
  const button = (name: string) => [...fixture.nativeElement.querySelectorAll('button')]
    .find((el: HTMLElement) => (el.getAttribute('aria-label') ?? el.textContent!).trim() === name) as HTMLButtonElement;
  const click = async (name: string) => {
    button(name).click();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  async function open(value: AdminAccess): Promise<void> {
    service.getAdminAccess.and.resolveTo(value);
    fixture = TestBed.createComponent(SuperAdminAccessComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(() => {
    service = jasmine.createSpyObj<AdminRestaurantsService>('AdminRestaurantsService', ['getAdminAccess', 'updateAdminAccess']);
    TestBed.configureTestingModule({
      imports: [SuperAdminAccessComponent],
      providers: [
        provideRouter([]),
        { provide: AdminRestaurantsService, useValue: service },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ membershipId: 'm1' }) } } }
      ]
    });
  });

  it('reviews a switched-off feature, warns about the only primary admin, and saves just the changes', async () => {
    await open(access());
    expect(button('Review changes')).toBeUndefined();

    await click('Setup');
    await click('Inventory');
    expect([...fixture.nativeElement.querySelectorAll('.preview s')].map((el: HTMLElement) => el.textContent)).toEqual(['Inventory', 'Setup']);
    await click('Review changes');
    expect(fixture.componentInstance.offList()).toEqual(['Inventory', 'Setup']);
    expect(text()).toContain('Meera is the only primary admin at Spice Route. Without Setup,');

    fixture.componentInstance.reason.set(' Trial ');
    service.updateAdminAccess.and.resolveTo(access({
      history: [{ at: '2026-12-27T05:00:00Z', changedBy: null, turnedOn: [], turnedOff: ['inventory:manage', 'inventory:read', 'tenant:manage'], reason: 'Trial' }]
    }, ACTION_KEYS.filter(key => !key.startsWith('inventory:') && key !== 'tenant:manage')));
    await click('Save access');

    expect(service.updateAdminAccess).toHaveBeenCalledOnceWith('m1',
      { 'inventory:read': false, 'inventory:manage': false, 'tenant:manage': false }, 'Trial');
    expect(text()).toContain('Access saved.');
    expect(fixture.componentInstance.changed()).toBe(0);
    await click('History');
    expect(text()).toContain('Turned off Inventory; Setup');
    expect(text()).toContain('Reason: Trial');
  });

  it('keeps the changes and says why when saving fails', async () => {
    await open(access({ onlyActiveOwner: false }));
    await click('Reports');
    await click('Review changes');
    expect(fixture.componentInstance.risk()).toBe('');
    service.updateAdminAccess.and.rejectWith(new HttpErrorResponse({ status: 409, error: { detail: 'Run the database script first.' } }));
    await click('Save access');
    expect(text()).toContain('Run the database script first.');
    expect(fixture.componentInstance.changed()).toBe(1);
    await click('Discard');
    expect(fixture.componentInstance.changed()).toBe(0);
  });

  it('applies a preset and says when reports cannot open', async () => {
    await open(access({}, ['reports:read']));
    expect(text()).toContain('Reports also needs');
    await click('Full access');
    expect(text()).toContain('12 of 12 features on');
    expect(text()).not.toContain('Reports also needs');
  });

  it('explains that turning on does nothing for someone who is no longer an admin', async () => {
    const value = access();
    value.admin.role = 'waiter';
    await open(value);
    expect(text()).toContain('Meera is no longer an admin here.');
  });

  it('asks before leaving with unsaved changes', async () => {
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.resolveTo(false);
    const leave = (changed: number) => TestBed.runInInjectionContext(() =>
      unsavedAccessGuard({ changed: () => changed }, null!, null!, null!));
    expect(leave(0)).toBeTrue();
    expect(ask).not.toHaveBeenCalled();
    expect(await leave(2)).toBeFalse();
  });
});
