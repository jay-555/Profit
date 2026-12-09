import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { TenantService } from '../../core/tenant/tenant.service';
import { TenantRolesService, roleKey } from '../../core/tenant/tenant-roles.service';
import { TenantRolesComponent } from './tenant-roles.component';

describe('Tenant role creation', () => {
  it('turns a display name into a role key', () => {
    expect(roleKey('Floor captain')).toBe('floor_captain');
    expect(roleKey('9abc')).toBeNull();
  });

  it('saves Floor captain as floor_captain and keeps an invalid key off the API', async () => {
    const save = jasmine.createSpy('save').and.resolveTo(undefined);
    const tenant = signal({ tenantId: 'tenant-1', role: 'owner', permissions: ROLE_PERMISSIONS.owner });
    await TestBed.configureTestingModule({
      imports: [TenantRolesComponent],
      providers: [
        provideRouter([]),
        PermissionService,
        { provide: TenantService, useValue: { activeTenantId: () => tenant().tenantId, activeTenant: tenant } },
        { provide: TenantRolesService, useValue: { list: () => Promise.resolve({ roles: [], permissions: ['tenant:read'] }), save, delete: () => Promise.resolve() } }
      ]
    }).compileComponents();
    const fixture = TestBed.createComponent(TenantRolesComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const component = fixture.componentInstance;

    component.editor.set({ role: null, key: 'Floor captain', label: 'Floor captain', grants: ['tenant:read'] });
    await component.save(component.editor()!);
    expect(save).toHaveBeenCalledWith(null, 'floor_captain', 'Floor captain', ['tenant:read']);

    save.calls.reset();
    component.editor.set({ role: null, key: '9abc', label: 'Numbers', grants: ['tenant:read'] });
    await component.save(component.editor()!);
    expect(save).not.toHaveBeenCalled();
    expect(component.error()).toContain('Role key must start with a letter');
  });
});
