import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { Permission } from '../../core/models/rbac.models';
import { TenantRole, TenantRolesService, permissionLabel, roleKey } from '../../core/tenant/tenant-roles.service';
import { TenantService } from '../../core/tenant/tenant.service';

interface RoleEditor {
  role: TenantRole | null;
  key: string;
  label: string;
  grants: Permission[];
}

@Component({
  selector: 'app-tenant-roles',
  imports: [OperationsHeaderComponent, FormsModule],
  templateUrl: './tenant-roles.component.html',
  styles: [`
    .role-workspace { display: grid; grid-template-columns: minmax(15rem, 1fr) minmax(0, 2fr); gap: 1rem; align-items: start; }
    .role-list { display: grid; gap: .5rem; }
    .role-list button {
      width: 100%; min-height: 3.5rem; padding: .5rem .75rem; font: inherit; text-align: left; overflow-wrap: anywhere;
      background: var(--bg-surface); color: var(--ink-primary); border: 1px solid var(--border-strong); border-radius: .5rem;
    }
    .role-list small { display: block; margin-top: .125rem; color: var(--ink-secondary); }
    .role-list button:hover:not(:disabled) { background: var(--bg-muted); }
    .role-list button[aria-pressed="true"] { background: var(--accent-tint); border-color: var(--accent-primary); color: var(--accent-ink); }
    .role-list button:focus-visible { outline: 2px solid var(--accent-hover); outline-offset: 2px; }
    .permission-tools { display:flex; align-items:center; gap:.85rem; flex-wrap:wrap; }
    .permission-tools input[type=search] { flex:1 1 12rem; min-width:0; min-height:44px; }
    .permission-tools label { display:flex; align-items:center; gap:.4rem; }
    .grant-summary { background:var(--bg-muted); padding:.75rem; border-radius:var(--radius-md); }
    .grant-summary p { margin:.25rem 0; }
    .grants { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: .75rem; }
    fieldset { min-width: 0; margin: 0; border: 1px solid var(--border-hairline); border-radius: .5rem; }
    legend { padding-inline: .25rem; font-weight: 600; color: var(--ink-secondary); }
    .grant { display: flex; align-items: center; gap: .5rem; min-height: 2.75rem; }
    .grant input { accent-color: var(--accent-primary); }
    .role-fields { display: grid; gap: .5rem; margin-bottom: 1rem; }
    .role-fields label { display: grid; gap: .25rem; }
    .book-actions { margin-top: .75rem; flex-wrap: wrap; }
    @media (max-width: 720px) { .role-workspace { grid-template-columns: 1fr; } }
  `]
})
export class TenantRolesComponent {
  private readonly api = inject(TenantRolesService);
  readonly tenant = inject(TenantService);
  private readonly permissions = inject(PermissionService);
  private generation = 0;

  readonly roles = signal<TenantRole[]>([]);
  readonly keys = signal<Permission[]>([]);
  readonly editor = signal<RoleEditor | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly status = signal('');
  readonly deletePending = signal(false);
  readonly canManage = computed(() => this.permissions.hasTenantPermission('roles:manage'));
  readonly editable = computed(() => {
    const role = this.editor()?.role;
    return this.canManage() && !(role?.isSystem && role.key === 'owner') &&
      (role?.permissionKeys.every(key => this.canDelegate(key)) ?? true);
  });
  readonly labelFor = permissionLabel;
  readonly permissionSearch = signal('');
  readonly selectedOnly = signal(false);
  readonly grantChanges = computed(() => {
    const form = this.editor();
    const initial = form?.role?.permissionKeys ?? [];
    const current = form?.grants ?? [];
    return {
      added: current.filter(key => !initial.includes(key)).map(permissionLabel),
      removed: initial.filter(key => !current.includes(key)).map(permissionLabel)
    };
  });
  readonly groups = computed(() => {
    const query = this.permissionSearch().trim().toLowerCase();
    const current = this.editor()?.grants ?? [];
    const groups = new Map<string, Permission[]>();
    for (const key of this.keys()) {
      if (this.selectedOnly() && !current.includes(key)) continue;
      if (query && !(permissionLabel(key) + ' ' + key).toLowerCase().includes(query)) continue;
      const area = key.split(':')[0];
      const name = ({ tenant: 'Restaurant', members: 'Team', roles: 'Roles', kot: 'Kitchen', audit: 'Activity log' } as Record<string, string>)[area]
        ?? area[0].toUpperCase() + area.slice(1);
      const group = groups.get(name) ?? [];
      group.push(key);
      groups.set(name, group);
    }
    return [...groups];
  });

  constructor() {
    effect(() => {
      const id = this.tenant.activeTenantId();
      this.tenant.accessRevision?.();
      const generation = ++this.generation;
      this.roles.set([]);
      this.keys.set([]);
      this.editor.set(null);
      this.busy.set(false);
      this.status.set('');
      this.loading.set(false);
      this.error.set('');
      if (id && untracked(() => this.permissions.hasTenantPermission('roles:read'))) void this.load(generation);
    });
    inject(DestroyRef).onDestroy(() => this.generation++);
  }

  async load(generation = this.generation, selectedKey?: string): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const data = await this.api.list();
      if (generation !== this.generation) return;
      this.roles.set(data.roles);
      this.keys.set(data.permissions);
      this.openEditor(data.roles.find(role => role.key === selectedKey) ?? data.roles.at(0) ?? null);
    } catch (error) {
      if (generation === this.generation) this.error.set(extractApiErrorMessage(error));
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  private canDiscard(): boolean {
    const form = this.editor();
    if (!form) return true;
    const changes = this.grantChanges();
    const dirty = form.label !== (form.role?.label ?? '') || form.key !== (form.role?.key ?? '') ||
      changes.added.length > 0 || changes.removed.length > 0;
    return !dirty || window.confirm('Discard unsaved changes to this role?');
  }

  select(role: TenantRole | null, template?: TenantRole): void {
    if (this.canDiscard()) this.openEditor(role, template);
  }

  private openEditor(role: TenantRole | null, template?: TenantRole): void {
    this.permissionSearch.set('');
    this.selectedOnly.set(false);
    this.deletePending.set(false);
    this.editor.set(role || template || this.canManage()
      ? { role, key: role?.key ?? '', label: role?.label ?? '', grants: [...(role ?? template)?.permissionKeys ?? []] }
      : null);
  }

  cancelCreate(): void {
    if (!this.canDiscard()) return;
    const firstRole = this.roles().at(0);
    if (firstRole) this.openEditor(firstRole);
    else this.editor.set(null);
  }

  canDelegate(key: Permission): boolean {
    return this.permissions.hasTenantPermission(key);
  }

  canUseTemplate(role: TenantRole): boolean {
    return role.permissionKeys.every(key => this.canDelegate(key));
  }

  toggle(key: Permission, checked: boolean): void {
    if (this.busy() || !this.editable() || !this.canDelegate(key)) return;
    this.editor.update(editor => editor && ({ ...editor,
      grants: checked ? [...new Set([...editor.grants, key])] : editor.grants.filter(grant => grant !== key)
    }));
  }

  async save(editor: RoleEditor): Promise<void> {
    if (this.busy() || !this.editable()) return;
    const key = editor.role ? editor.key : roleKey(editor.key);
    if (!key) {
      this.error.set('Role key must start with a letter and use only lowercase letters, numbers, and underscores.');
      return;
    }
    if (editor.grants.length === 0) {
      this.error.set('Choose at least one permission.');
      return;
    }
    this.editor.update(current => current && ({ ...current, key }));
    await this.mutate(() => this.api.save(editor.role, key, editor.label.trim(), editor.grants), 'Role saved.', key);
  }

  async remove(role: TenantRole): Promise<void> {
    if (this.busy() || !this.editable()) return;
    await this.mutate(() => this.api.delete(role.id), 'Role deleted.');
  }

  private async mutate(action: () => Promise<void>, message: string, selectedKey?: string): Promise<void> {
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    this.status.set('');
    try {
      await action();
      if (generation !== this.generation) return;
      this.status.set(message);
      await this.load(generation, selectedKey);
    } catch (error) {
      if (generation === this.generation) this.error.set(extractApiErrorMessage(error));
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
}
