import { ToastService } from '../../shared/ui/toast.service';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { StaffPinComponent } from './staff-pin.component';
import { TillsComponent } from './tills.component';
import { SignInHistoryComponent } from './sign-in-history.component';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { EmployeeDetailsComponent } from './employee-details.component';
import { EmployeeInvitationsComponent } from './employee-invitations.component';
import { Component, untracked, computed, inject, signal, DestroyRef, effect, ChangeDetectionStrategy, viewChild } from '@angular/core';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { AppRole, ROLE_LABELS, TenantMember } from '../../core/models/rbac.models';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';

@Component({
  selector: 'app-members',
  standalone: true,
  imports: [PageStateComponent, StaffPinComponent, TillsComponent, SignInHistoryComponent, OperationsHeaderComponent, FormsModule, RouterLink, EmployeeInvitationsComponent, EmployeeDetailsComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './members.component.css',
  templateUrl: './members.component.html'
})
export class MembersComponent {
  private readonly confirmDialog = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly membersService = inject(TenantMembersService);
  readonly permissionService = inject(PermissionService);
  readonly pins=viewChild(StaffPinComponent);
  /** Owners and admins (members:manage) or managers (staff:register) can register PIN staff. */
  canRegister(): boolean {
    return this.permissionService.hasTenantPermission('members:manage') || this.permissionService.hasTenantPermission('staff:register');
  }

  readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private generation = 0;
  identity(member: TenantMember): string {
    return member.email.endsWith('@staff.invalid')
      ? [member.fullName, member.email.split('.')[0].toUpperCase()].filter(Boolean).join(' · ')
      : member.email;
  }
  readonly panel = signal<'directory' | 'pin' | 'tills' | 'history' | 'invite' | 'existing'>('directory');
  readonly search = signal('');
  readonly statusFilter = signal('all');
  readonly activeCount = computed(() => this.members().filter(member => member.isActive).length);
  readonly roleFilter = signal('');
  readonly memberRoles = computed(() => [...new Set(this.members().map(member => member.role))].sort());
  readonly saved = signal('');
  readonly acknowledgeRemoval = signal(false);
  readonly originalAccess = signal<Record<string, string>>({});
  readonly changes = computed(() => {
    const previous = this.originalAccess();
    const assigned = this.assigned();
    return this.outletChoices().flatMap(outlet => {
      const before = previous[outlet.id];
      const after = assigned.includes(outlet.id) ? this.outletRoleFor(outlet.id) : undefined;
      if (before === after) return [];
      const label = (role?: string) => role === undefined ? 'No access' :
        role ? this.roleLabel(role) : 'Default role';
      return [outlet.name + ' · ' + label(before) + ' → ' + label(after)];
    });
  });
  private directoryRequest = 0;
  private tenantRevision = 0;
  readonly visibleMembers = computed(() => this.members().filter(m =>
    (!this.roleFilter() || m.role === this.roleFilter()) &&
    (m.email + ' ' + (m.fullName ?? '') + ' ' + m.role + ' ' + this.roleLabel(m.role)).toLowerCase().includes(this.search().trim().toLowerCase()) &&
    (this.statusFilter() === 'all' || m.isActive === (this.statusFilter() === 'active'))));
  readonly editing = signal<TenantMember | null>(null);
  readonly outletChoices = signal<{id:string;name:string}[]>([]);
  readonly assigned = signal<string[]>([]);
  readonly outletRoleOverrides = signal<Record<string, string>>({});
  readonly assignmentBusy = signal(false);
  readonly assignmentReady = signal(false);
  readonly assignmentError = signal<string | null>(null);
  readonly hiddenAssignments = signal(false);
  readonly canManageAsOwner = computed(() =>
    this.permissionService.isTenantOwner() && this.permissionService.hasTenantPermission('members:manage'));
  readonly nonOwnerAssignableRoles = computed(() =>
    this.assignableRoles().filter(role => role.id.toLowerCase() !== 'owner')
  );
  constructor() {
    effect(() => {
      this.tenant.activeTenantId(); this.tenant.accessRevision?.(); this.auth.user()?.id;
      const canManage = untracked(() => this.permissionService.hasTenantPermission('members:manage'));
      const request = ++this.rolesRequest;
      this.tenantRevision++;
      this.panel.set('directory');
      this.directoryRequest++;
      this.members.set([]);
      this.saved.set('');
      this.newMemberEmail = '';
      this.saving.set(false);
      this.loading.set(false);
      this.errorMessage.set(null);
      this.search.set('');
      this.statusFilter.set('all');
      this.roleFilter.set('');
      if (this.tenant.activeTenantId() && this.auth.user()?.id && untracked(() => this.permissionService.hasTenantPermission('members:read'))) untracked(() => void this.loadMembers());
      this.assignableRoles.set([]);
      this.newMemberRole = '';
      this.closeAssignments();
      if (canManage) void this.loadAssignableRoles(request);
    });
    inject(DestroyRef).onDestroy(() => { this.generation++; this.rolesRequest++; this.directoryRequest++; this.tenantRevision++;
      this.panel.set('directory'); });
  }
  closeAssignments(): void {
    this.generation++;
    this.originalAccess.set({}); this.acknowledgeRemoval.set(false);
    this.editing.set(null); this.assignmentBusy.set(false); this.assignmentReady.set(false);
    this.assigned.set([]); this.outletRoleOverrides.set({}); this.outletChoices.set([]); this.assignmentError.set(null); this.hiddenAssignments.set(false);
  }
  outletRoleFor(outletId: string): string {
    return this.outletRoleOverrides()[outletId] ?? '';
  }
  setOutletRole(outletId: string, roleKey: string): void {
    if (this.assignmentBusy() || !this.assignmentReady()) return;
    this.outletRoleOverrides.update(map => {
      const next = { ...map };
      if (roleKey) next[outletId] = roleKey;
      else delete next[outletId];
      return next;
    });
  }
  async openAssignments(member: TenantMember): Promise<void> {
    if (!this.canManageAsOwner() || member.role === 'owner' || this.saving()) return;
    this.closeAssignments();
    const generation = this.generation;
    this.editing.set(member); this.assignmentBusy.set(true);
    try {
      const [outlets, result] = await Promise.all([this.membersService.availableOutlets(), this.membersService.getAssignments(member.memberId)]);
      if (generation !== this.generation) return;
      this.outletChoices.set(outlets);
      const validIds = result.outletIds.filter(id => outlets.some(o => o.id === id));
      this.assigned.set(validIds);
      const overrides: Record<string, string> = {};
      for (const item of result.assignments ?? []) {
        if (validIds.includes(item.outletId) && item.roleKey) {
          overrides[item.outletId] = item.roleKey;
        }
      }
      this.originalAccess.set(Object.fromEntries(validIds.map(id => [id, overrides[id] ?? ''])));
      this.outletRoleOverrides.set(overrides);
      this.hiddenAssignments.set(result.outletIds.some(id => !outlets.some(o => o.id === id)));
      this.assignmentReady.set(true);
    } catch (error) { if (generation === this.generation) this.assignmentError.set('Could not load outlet access. ' + extractApiErrorMessage(error)); }
    finally { if (generation === this.generation) this.assignmentBusy.set(false); }
  }
  toggleOutlet(id: string, checked: boolean): void {
    if (this.assignmentBusy() || !this.assignmentReady() || !this.outletChoices().some(o => o.id === id)) return;
    this.assigned.update(ids => checked ? [...new Set([...ids,id])] : ids.filter(x => x !== id));
    if (!checked) this.setOutletRole(id, '');
  }
  async saveAssignments(): Promise<void> {
    const member = this.editing();
    if (this.hiddenAssignments() && !this.acknowledgeRemoval()) return;
    if (!member?.isActive || !this.canManageAsOwner() || !this.assignmentReady() || this.assignmentBusy()) return;
    const generation = this.generation;
    this.assignmentBusy.set(true); this.assignmentError.set(null);
    try {
      const ids = this.assigned();
      const assignments = ids.map(outletId => ({
        outletId,
        roleKey: this.outletRoleFor(outletId) || null
      }));
      await this.membersService.replaceAssignments(member.memberId, ids, assignments);
      if (generation === this.generation) {
        this.saved.set('Outlet access saved for ' + this.identity(member) + '.');
        this.closeAssignments();
      }
    } catch (error) { if (generation === this.generation) this.assignmentError.set('Could not save outlet access. ' + extractApiErrorMessage(error)); }
    finally { if (generation === this.generation) this.assignmentBusy.set(false); }
  }

  readonly members = signal<TenantMember[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly errorMessage = signal<string | null>(null);

  newMemberEmail = '';
  readonly assignableRoles = signal<{id: string; label: string}[]>([]);
  newMemberRole = '';
  private rolesRequest = 0;

  roleLabel(key: string): string {
    return this.assignableRoles().find(role => role.id === key)?.label ?? ROLE_LABELS[key as AppRole] ?? key;
  }

  isOwnMembership(member: TenantMember): boolean {
    return member.userId === this.auth.user()?.id;
  }

  roleIsAssignable(role: string): boolean {
    return this.assignableRoles().some(option => option.id === role);
  }


  async loadMembers(): Promise<void> {
    const request = ++this.directoryRequest;
    this.loading.set(true);
    this.errorMessage.set(null);
    try {
      const members = await this.membersService.getMembers();
      if (request === this.directoryRequest) this.members.set(members);
    } catch (error) {
      if (request === this.directoryRequest) this.errorMessage.set('Could not load staff. ' + extractApiErrorMessage(error));
    } finally {
      if (request === this.directoryRequest) this.loading.set(false);
    }
  }

  private async loadAssignableRoles(request: number): Promise<void> {
    try {
      const roles = await this.membersService.getAssignableRoles();
      if (request !== this.rolesRequest) return;
      this.assignableRoles.set(roles);
      this.newMemberRole = roles.find(role => role.id === 'staff')?.id ?? '';
    } catch (error) {
      if (request !== this.rolesRequest) return;
      this.assignableRoles.set([]);
      this.newMemberRole = '';
      this.errorMessage.set('Could not load available roles. ' + extractApiErrorMessage(error));
    }
  }

  async addMember(): Promise<void> {
    if (this.saving() || !this.newMemberRole || !this.roleIsAssignable(this.newMemberRole)) return;
    const revision = this.tenantRevision;
    if (this.loading() || !this.permissionService.hasTenantPermission('members:manage')) return;
    this.saved.set('');
    this.saving.set(true);
    this.errorMessage.set(null);
    try {
      const created = await this.membersService.addMember({
        email: this.newMemberEmail.trim(),
        role: this.newMemberRole
      });
      if (revision !== this.tenantRevision) return;
      this.members.update((list) => [...list, created]);
      this.panel.set('directory');
      this.search.set('');
      this.roleFilter.set('all');
      this.statusFilter.set('all');
      this.saved.set(created.email + ' can sign in with their existing password. Check their outlet access under Manage.');
      this.newMemberEmail = '';
    } catch (error) {
      if (revision === this.tenantRevision) this.errorMessage.set('Could not link this account. ' + extractApiErrorMessage(error));
    } finally {
      if (revision === this.tenantRevision) this.saving.set(false);
    }
  }

  async changeRole(member: TenantMember, role: string): Promise<void> {
    if (this.saving() || !this.roleIsAssignable(role)) return;
    const revision = this.tenantRevision;
    if (this.loading() || !this.permissionService.hasTenantPermission('members:manage')) return;
    this.saved.set('');
    this.saving.set(true);
    this.errorMessage.set(null);
    try {
      const updated = await this.membersService.updateMember(member.memberId, { role });
      if (revision !== this.tenantRevision) return;
      this.members.update((list) =>
        list.map((m) => (m.memberId === member.memberId ? updated : m))
      );
    } catch (error) {
      if (revision === this.tenantRevision) this.errorMessage.set('Could not change this role. ' + extractApiErrorMessage(error));
    } finally {
      if (revision === this.tenantRevision) this.saving.set(false);
    }
  }

  async changeActivation(member: TenantMember): Promise<void> {
    if (this.saving() || this.editing() || !this.canManageAsOwner() || member.role === 'owner') return;
    const active = !member.isActive;
    const message = active ? 'Reactivate this member and restore eligible outlet assignments?' : 'Deactivate this member? Their restaurant access will be blocked, but outlet assignments will be retained.';
    if (!(await this.confirmDialog.ask({ title: active ? 'Reactivate member?' : 'Deactivate member?', message, confirmLabel: active ? 'Reactivate' : 'Deactivate', tone: active ? 'default' : 'danger' }))) return;
    const tenantId = this.tenant.activeTenantId();
    const userId = this.auth.user()?.id;
    const revision = this.tenantRevision;
    if (this.loading() || !this.permissionService.hasTenantPermission('members:manage')) return;
    this.saved.set('');
    this.saving.set(true);
    this.errorMessage.set(null);
    try {
      const updated = await this.membersService.updateMember(member.memberId, {isActive: active});
      if (revision === this.tenantRevision && tenantId === this.tenant.activeTenantId() && userId === this.auth.user()?.id)
      {
        this.members.update(list => list.map(m => m.memberId === member.memberId ? updated : m));
        this.toast.success(active ? 'Member reactivated.' : 'Member deactivated. Their outlet assignments are kept.');
      }
    } catch (error) {
      if (revision === this.tenantRevision && tenantId === this.tenant.activeTenantId() && userId === this.auth.user()?.id)
        this.errorMessage.set('Could not change staff status. ' + extractApiErrorMessage(error));
    } finally { if (revision === this.tenantRevision) this.saving.set(false); }
  }

  async removeMember(member: TenantMember): Promise<void> {
    if (this.saving() || this.editing()) return;
    if (!(await this.confirmDialog.ask({ title: 'Remove member permanently?', message: 'Outlet assignments will also be removed. Use Deactivate to keep them.', confirmLabel: 'Remove', tone: 'danger' }))) return;
    const revision = this.tenantRevision;
    if (this.loading() || !this.permissionService.hasTenantPermission('members:manage')) return;
    this.saved.set('');
    this.saving.set(true);
    this.errorMessage.set(null);
    try {
      await this.membersService.removeMember(member.memberId);
      if (revision !== this.tenantRevision) return;
      this.members.update((list) => list.filter((m) => m.memberId !== member.memberId));
      this.toast.success('Member removed from the restaurant.');
    } catch (error) {
      if (revision === this.tenantRevision) this.errorMessage.set('Could not remove this person. ' + extractApiErrorMessage(error));
    } finally {
      if (revision === this.tenantRevision) this.saving.set(false);
    }
  }
}
