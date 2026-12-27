import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RefusedAccessService } from '../../core/auth/refused-access.service';
import { Permission } from '../../core/models/rbac.models';
import { TenantService } from '../../core/tenant/tenant.service';
import { UnauthorizedComponent } from './unauthorized.component';

describe('UnauthorizedComponent', () => {
  function open(role: string, permission: Permission | null): string {
    const tenants = { activeTenant: signal({ role }), loadUserTenants: jasmine.createSpy().and.resolveTo(undefined) };
    TestBed.configureTestingModule({
      imports: [UnauthorizedComponent],
      providers: [provideRouter([]), { provide: TenantService, useValue: tenants }]
    });
    TestBed.inject(RefusedAccessService).permission = permission;
    const fixture = TestBed.createComponent(UnauthorizedComponent);
    fixture.detectChanges();
    expect(tenants.loadUserTenants).toHaveBeenCalledOnceWith(true);
    expect(TestBed.inject(RefusedAccessService).permission).toBeNull();
    return fixture.nativeElement.textContent;
  }

  it('tells an owner which feature the platform administrator turned off', () => {
    const text = open('owner', 'inventory:read');
    expect(text).toContain('Inventory is off for your account');
    expect(text).toContain('platform administrator');
  });

  it('sends staff to their own restaurant', () => {
    const text = open('waiter', 'billing:read');
    expect(text).toContain('Bills and payments is off for your account');
    expect(text).not.toContain('platform administrator');
  });

  it('does not call a feature off when only one action in it is missing', () => {
    expect(open('owner', 'menu:manage')).toContain('You can’t open this');
  });
});
