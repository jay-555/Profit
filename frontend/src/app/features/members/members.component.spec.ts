import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { TenantService } from '../../core/tenant/tenant.service';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';
import { MembersComponent } from './members.component';

describe('MembersComponent assignable roles', () => {
  const tenant = signal({ tenantId: 'tenant-1', role: 'owner', permissions: ROLE_PERMISSIONS.owner });

  async function render(assignable: jasmine.Spy): Promise<ComponentFixture<MembersComponent>> {
    await TestBed.configureTestingModule({
      imports: [MembersComponent],
      providers: [
        provideRouter([]),
        PermissionService,
        { provide: TenantService, useValue: { activeTenantId: () => tenant().tenantId, activeTenant: tenant } },
        { provide: AuthService, useValue: { user: () => ({ id: 'user-1' }) } },
        { provide: TenantMembersService, useValue: { getMembers: () => Promise.resolve([]), getAssignableRoles: assignable } }
      ]
    }).compileComponents();
    const fixture = TestBed.createComponent(MembersComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => TestBed.resetTestingModule());

  it('does not advertise unverified roles when the role list is not available', async () => {
    const fixture = await render(jasmine.createSpy().and.rejectWith(new HttpErrorResponse({ status: 404 })));
    const labels = [...fixture.nativeElement.querySelectorAll('#memberRole option')].map(option => (option as HTMLOptionElement).textContent?.trim());
    expect(fixture.componentInstance.assignableRoles()).toEqual([]);
    expect(fixture.componentInstance.errorMessage()).toBeTruthy();
    expect(labels).not.toContain('Manager');
    expect(labels).not.toContain('Cashier');
    expect(labels).not.toContain('Chef');
  });

  it('keeps a role the API did not return out of the list', async () => {
    const fixture = await render(jasmine.createSpy().and.resolveTo([{ id: 'staff', label: 'Staff' }]));
    const labels = [...fixture.nativeElement.querySelectorAll('#memberRole option')].map(option => (option as HTMLOptionElement).textContent?.trim());
    expect(labels).toContain('Staff');
    expect(labels).not.toContain('Manager');
    expect(labels).not.toContain('Chef');
  });
});
