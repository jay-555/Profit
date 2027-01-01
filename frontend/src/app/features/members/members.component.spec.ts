import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../environments/environment';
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
  const tenantId = signal('tenant-1');
  const revision = signal(0);

  async function render(assignable: jasmine.Spy, getMembers = jasmine.createSpy('getMembers').and.resolveTo([])): Promise<ComponentFixture<MembersComponent>> {
    await TestBed.configureTestingModule({
      imports: [MembersComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        PermissionService,
        { provide: TenantService, useValue: { activeTenantId: () => tenantId(), activeTenant: tenant, accessRevision: revision } },
        { provide: AuthService, useValue: { user: () => ({ id: 'user-1' }) } },
        { provide: TenantMembersService, useValue: { getMembers, getAssignableRoles: assignable, availableOutlets: () => Promise.resolve([]) } }
      ]
    }).compileComponents();
    const fixture = TestBed.createComponent(MembersComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    for (const request of http.match(environment.apiBaseUrl + '/staff-pin/roles')) request.flush([{ id: 'waiter', label: 'Waiter' }]);
    for (const request of http.match(environment.apiBaseUrl + '/staff-pin')) request.flush([]);
    for (const request of http.match(environment.apiBaseUrl + '/tenants/current/members/invitations/options')) {
      request.flush({ intentEnabled: false, deliveryEnabled: false, roles: [] });
    }
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: ROLE_PERMISSIONS.owner });
    tenantId.set('tenant-1');
    revision.set(0);
    TestBed.resetTestingModule();
  });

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

  it('shows Register New Member and Staff PIN to a member manager and hides them from a viewer', async () => {
    tenant.set({ tenantId: 'tenant-1', role: 'admin', permissions: ROLE_PERMISSIONS.admin });
    tenantId.set('tenant-1');
    const fixture = await render(jasmine.createSpy().and.resolveTo([{ id: 'waiter', label: 'Waiter' }]));
    expect(fixture.nativeElement.textContent).toContain('Register New Member');
    expect(fixture.nativeElement.textContent).toContain('Staff PIN');
    fixture.destroy();
    TestBed.resetTestingModule();
    tenant.set({ tenantId: 'tenant-1', role: 'viewer', permissions: ROLE_PERMISSIONS.viewer });
    tenantId.set('tenant-1');
    const denied = await render(jasmine.createSpy().and.resolveTo([]));
    expect(denied.nativeElement.textContent).not.toContain('Register New Member');
    expect(denied.nativeElement.textContent).not.toContain('Staff PIN');
  });

  it('does not reload the team list when the same tenant membership is refreshed', async () => {
    const getMembers = jasmine.createSpy('getMembers').and.resolveTo([]);
    const fixture = await render(jasmine.createSpy().and.resolveTo([{ id: 'waiter', label: 'Waiter' }]), getMembers);
    expect(getMembers).toHaveBeenCalledTimes(1);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: [...ROLE_PERMISSIONS.owner] });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(getMembers).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.textContent).not.toContain('Loading members');
  });

  it('shows Register New Member and Staff PIN to a manager without the member management tabs', async () => {
    tenant.set({ tenantId: 'tenant-1', role: 'manager', permissions: ROLE_PERMISSIONS.manager });
    tenantId.set('tenant-1');
    const assignable = jasmine.createSpy('assignable').and.resolveTo([]);
    const fixture = await render(assignable);
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Register New Member');
    expect(text).toContain('Staff PIN');
    expect(text).not.toContain('Invitations');
    expect(text).not.toContain('Existing account');
    expect(assignable).not.toHaveBeenCalled();
  });

  it('hides Register New Member from waiters, cashiers and kitchen staff', async () => {
    for (const role of ['waiter', 'cashier', 'kitchen_staff'] as const) {
      tenant.set({ tenantId: 'tenant-1', role, permissions: ROLE_PERMISSIONS[role] });
      tenantId.set('tenant-1');
      const fixture = await render(jasmine.createSpy().and.resolveTo([]));
      expect(fixture.nativeElement.textContent).not.toContain('Register New Member');
      fixture.destroy();
      TestBed.resetTestingModule();
    }
  });
});
