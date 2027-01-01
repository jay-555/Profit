import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { TenantService } from '../../core/tenant/tenant.service';
import { TenantRole, TenantRolesService, roleKey } from '../../core/tenant/tenant-roles.service';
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

describe('Tenant role editing', () => {
  const tenant = signal({ tenantId: 'tenant-1', role: 'owner', permissions: ROLE_PERMISSIONS.owner });
  const tenantId = signal('tenant-1');
  const revision = signal(0);
  const admin: TenantRole = { id: 'role-admin', key: 'admin', label: 'Admin', isSystem: true, permissionKeys: ['tenant:read', 'members:read'], revision: 1 };
  const owner: TenantRole = { id: 'role-owner', key: 'owner', label: 'Owner', isSystem: true, permissionKeys: ['tenant:read', 'members:manage', 'roles:manage'], revision: 1 };

  async function render(save = jasmine.createSpy('save').and.resolveTo(undefined)) {
    const list = jasmine.createSpy('list').and.resolveTo({
      roles: [admin, owner],
      permissions: ['tenant:read', 'members:read', 'members:manage', 'roles:manage']
    });
    await TestBed.configureTestingModule({
      imports: [TenantRolesComponent],
      providers: [
        provideRouter([]),
        PermissionService,
        { provide: TenantService, useValue: { activeTenantId: () => tenantId(), activeTenant: tenant, accessRevision: revision } },
        { provide: TenantRolesService, useValue: { list, save, delete: () => Promise.resolve() } }
      ]
    }).compileComponents();
    const fixture = TestBed.createComponent(TenantRolesComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, list, save };
  }

  afterEach(() => {
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: ROLE_PERMISSIONS.owner });
    tenantId.set('tenant-1');
    revision.set(0);
    TestBed.resetTestingModule();
  });

  it('lets an owner grant Manage members on the seeded Admin role', async () => {
    const { fixture, save } = await render();
    const page = fixture.componentInstance;
    page.select(admin);
    fixture.detectChanges();
    expect(page.editable()).toBeTrue();
    const manage = [...fixture.nativeElement.querySelectorAll('label.grant')].find(label => label.textContent.includes('Manage members')) as HTMLLabelElement;
    expect(manage.querySelector('input')?.disabled).toBeFalse();
    page.toggle('members:manage', true);
    await page.save(page.editor()!);
    expect(save).toHaveBeenCalledWith(admin, 'admin', 'Admin', ['tenant:read', 'members:read', 'members:manage']);
  });

  it('keeps a draft until the owner confirms switching roles', async () => {
    const { fixture } = await render();
    const page = fixture.componentInstance;
    const confirm = spyOn(window, 'confirm').and.returnValues(false, true);
    page.select(null);
    page.editor()!.label = 'New floor role';
    page.select(admin);
    expect(page.editor()?.label).toBe('New floor role');
    page.select(admin);
    expect(page.editor()?.role).toBe(admin);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('keeps the owner role protected', async () => {
    const { fixture } = await render();
    fixture.componentInstance.select(owner);
    fixture.detectChanges();
    expect(fixture.componentInstance.editable()).toBeFalse();
    expect(fixture.nativeElement.textContent).not.toContain('Save role');
    expect(fixture.nativeElement.textContent).not.toContain('Delete role');
  });

  it('does not reload roles when the same tenant membership is refreshed', async () => {
    const { fixture, list } = await render();
    expect(list).toHaveBeenCalledTimes(1);
    tenant.set({ tenantId: 'tenant-1', role: 'owner', permissions: [...ROLE_PERMISSIONS.owner] });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(list).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.textContent).not.toContain('Loading roles');
  });
});
