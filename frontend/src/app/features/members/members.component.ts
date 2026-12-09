import { EmployeeDetailsComponent } from './employee-details.component';
import { EmployeeInvitationsComponent } from './employee-invitations.component';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, computed, inject, signal, DestroyRef, effect, ChangeDetectionStrategy } from '@angular/core';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { TenantMember } from '../../core/models/rbac.models';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';

@Component({
  selector: 'app-members',
  standalone: true,
  imports: [FormsModule, RouterLink, EmployeeInvitationsComponent, EmployeeDetailsComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [".book-row-actions .member-remove { color: var(--status-danger-ink); border-color: var(--status-danger-border); } .book-table select { width: auto; min-height: 36px; }"],
  template: `
    <div class="book-page">
      <div class="book-bar">
        <h1 class="book-title">Team Members</h1>
        <div class="book-actions">
          @if (permissionService.hasPermission('roles:read')) {
            <a routerLink="/settings/roles" [class.disabled]="saving() || !!editing()">Roles &amp; permissions</a>
          }
          <a routerLink="/">Back to Dashboard</a>
        </div>
      </div>

      @if (errorMessage()) {
        <div class="alert-error">{{ errorMessage() }}</div>
      }

      @if (permissionService.hasPermission('members:manage')) {
        <app-employee-invitations/>
        <section class="book-card">
          <h2>Add existing registered account</h2>
          <form class="book-filters" (ngSubmit)="addMember()" style="display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: flex-end;">
            <div style="flex: 2 1 13rem; min-width: 0;">
              <label for="memberEmail">User Email</label>
              <input
                class="desk-input" id="memberEmail"
                name="memberEmail"
                type="email"
                required
                [(ngModel)]="newMemberEmail"
                placeholder="user@example.com" />
            </div>

            <div style="flex: 1 1 9rem; min-width: 0;">
              <label for="memberRole">Role</label>
              <select class="desk-input" id="memberRole" name="memberRole" [(ngModel)]="newMemberRole">
                <option value="" disabled>Choose a role</option>
                @for (role of assignableRoles(); track role.id) {
                  <option [ngValue]="role.id">{{ role.label }}</option>
                }
              </select>
            </div>

            <button class="book-primary" type="submit" [disabled]="saving() || !!editing() || !newMemberRole">
              {{ saving() ? 'Adding...' : 'Add Member' }}
            </button>
          </form>
        </section>
      }

      <section class="book-card">
        <div class="desk-form" style="margin-bottom:1rem;">
          <label for="team-search">Search members</label>
          <input id="team-search" class="desk-input" [ngModel]="search()" (ngModelChange)="search.set($event)" placeholder="Email or role" />
          <label for="team-status">Status</label>
          <select id="team-status" class="desk-input" [ngModel]="statusFilter()" (ngModelChange)="statusFilter.set($event)"><option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option></select>
        </div>
        @if (loading()) {
          <p>Loading members...</p>
        } @else {
          <div class="book-table-wrap"><table class="book-table">
            <thead>
              <tr style="text-align: left; border-bottom: 1px solid #e2e8f0;">
                <th style="padding: 0.5rem;">Email</th>
                <th style="padding: 0.5rem;">Role</th>
                <th style="padding: 0.5rem;">Status</th>
                @if (permissionService.hasPermission('members:manage')) {
                  <th style="padding: 0.5rem;">Actions</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (member of visibleMembers(); track member.memberId) {
                <tr style="border-bottom: 1px solid #f1f5f9;">
                  <td style="padding: 0.5rem;">{{ member.email }}</td>
                  <td style="padding: 0.5rem;">
                    @if (permissionService.hasPermission('members:manage') && roleIsAssignable(member.role)) {
                      <select class="desk-input" [attr.aria-label]="'Role for ' + member.email"
                        [ngModel]="member.role"
                        (ngModelChange)="changeRole(member, $event)"
                        [disabled]="saving() || !!editing()">
                        @for (role of assignableRoles(); track role.id) {
                          <option [ngValue]="role.id">{{ role.label }}</option>
                        }
                      </select>
                    } @else {
                      {{ roleLabel(member.role) }}
                    }
                  </td>
                  <td style="padding: 0.5rem;">{{ member.isActive ? 'Active' : 'Inactive' }}</td>
                  @if (permissionService.hasPermission('members:manage')) {
                    <td><div class="book-row-actions">
                      @if (permissionService.hasPermission('roles:manage') && member.role !== 'owner' && !isOwnMembership(member)) {
                        <a [routerLink]="['/members', member.memberId, 'access']">Staff access</a>
                      }
                      @if (permissionService.hasRole(['owner']) && member.role !== 'owner') {
                        <button type="button" [disabled]="saving() || !!editing()" (click)="openAssignments(member)">Manage outlets</button>
                        @if (!saving() && !editing()) { <app-employee-details [memberId]="member.memberId"/> }
                      }
                      @if (permissionService.hasRole(['owner']) && member.role !== 'owner') {
                        <button type="button" [disabled]="saving() || !!editing()" (click)="changeActivation(member)">{{member.isActive ? 'Deactivate' : 'Reactivate'}}</button>
                      }
                      <button
                        class="member-remove"
                        type="button"
                        (click)="removeMember(member)"
                        [disabled]="saving() || !!editing()">
                        Remove
                      </button>
                    </div></td>
                  }
                </tr>
              }
            </tbody>
          </table></div>
          @if (!visibleMembers().length) { <p class="book-note">No matching team members.</p> }
        }
      </section>
      @if (editing(); as member) {
        <section class="book-card" style="margin-top:1rem;" aria-labelledby="assignment-heading">
          <h2 id="assignment-heading">Outlet access</h2><p>{{member.email}}</p>
          @if (assignmentError()) { <p role="alert" class="alert-error">{{assignmentError()}}</p> }
          @if (assignmentBusy()) { <p role="status">Loading or saving assignments…</p> }
          @if (assignmentReady()) {
            @for (outlet of outletChoices(); track outlet.id) {
              <label style="display:flex;align-items:center;gap:.5rem;margin:.5rem 0;"><input type="checkbox" [checked]="assigned().includes(outlet.id)" [disabled]="assignmentBusy() || !member.isActive" (change)="toggleOutlet(outlet.id,$any($event.target).checked)" />{{outlet.name}}</label>
            }
            @if (!outletChoices().length) { <p>No active outlets.</p> }
            @if (hiddenAssignments()) { <p class="book-note">Saving removes assignments to outlets that are no longer active.</p> }
            @if (!assigned().length) { <p class="book-note">No outlet access will be assigned.</p> }
            @if (!member.isActive) { <p class="book-note">Reactivate this member before editing assignments.</p> }
          }
          <div class="book-actions"><button type="button" [disabled]="assignmentBusy()" (click)="closeAssignments()">Close</button><button type="button" class="book-primary" [disabled]="!assignmentReady() || assignmentBusy() || !member.isActive" (click)="saveAssignments()">Save assignments</button></div>
        </section>
      }
    </div>
  `
})
export class MembersComponent implements OnInit {
  private readonly membersService = inject(TenantMembersService);
  readonly permissionService = inject(PermissionService);

  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private generation = 0;
  readonly search = signal('');
  readonly statusFilter = signal('all');
  readonly visibleMembers = computed(() => this.members().filter(m =>
    (m.email + ' ' + m.role).toLowerCase().includes(this.search().trim().toLowerCase()) &&
    (this.statusFilter() === 'all' || m.isActive === (this.statusFilter() === 'active'))));
  readonly editing = signal<TenantMember | null>(null);
  readonly outletChoices = signal<{id:string;name:string}[]>([]);
  readonly assigned = signal<string[]>([]);
  readonly assignmentBusy = signal(false);
  readonly assignmentReady = signal(false);
  readonly assignmentError = signal<string | null>(null);
  readonly hiddenAssignments = signal(false);
  constructor() {
    effect(() => {
      this.tenant.activeTenantId(); this.auth.user()?.id;
      const canManage = this.permissionService.hasPermission('members:manage');
      const request = ++this.rolesRequest;
      this.assignableRoles.set([]);
      this.newMemberRole = '';
      this.closeAssignments();
      if (canManage) void this.loadAssignableRoles(request);
    });
    inject(DestroyRef).onDestroy(() => { this.generation++; this.rolesRequest++; });
  }
  closeAssignments(): void {
    this.generation++;
    this.editing.set(null); this.assignmentBusy.set(false); this.assignmentReady.set(false);
    this.assigned.set([]); this.outletChoices.set([]); this.assignmentError.set(null); this.hiddenAssignments.set(false);
  }
  async openAssignments(member: TenantMember): Promise<void> {
    if (!this.permissionService.hasRole(['owner']) || member.role === 'owner' || this.saving()) return;
    this.closeAssignments();
    const generation = this.generation;
    this.editing.set(member); this.assignmentBusy.set(true);
    try {
      const [outlets, result] = await Promise.all([this.membersService.availableOutlets(), this.membersService.getAssignments(member.memberId)]);
      if (generation !== this.generation) return;
      this.outletChoices.set(outlets);
      this.assigned.set(result.outletIds.filter(id => outlets.some(o => o.id === id)));
      this.hiddenAssignments.set(result.outletIds.some(id => !outlets.some(o => o.id === id)));
      this.assignmentReady.set(true);
    } catch (error) { if (generation === this.generation) this.assignmentError.set(extractApiErrorMessage(error)); }
    finally { if (generation === this.generation) this.assignmentBusy.set(false); }
  }
  toggleOutlet(id: string, checked: boolean): void {
    if (this.assignmentBusy() || !this.assignmentReady() || !this.outletChoices().some(o => o.id === id)) return;
    this.assigned.update(ids => checked ? [...new Set([...ids,id])] : ids.filter(x => x !== id));
  }
  async saveAssignments(): Promise<void> {
    const member = this.editing();
    if (!member?.isActive || !this.permissionService.hasRole(['owner']) || !this.assignmentReady() || this.assignmentBusy()) return;
    const generation = this.generation;
    this.assignmentBusy.set(true); this.assignmentError.set(null);
    try {
      await this.membersService.replaceAssignments(member.memberId, this.assigned());
      if (generation === this.generation) this.closeAssignments();
    } catch (error) { if (generation === this.generation) this.assignmentError.set(extractApiErrorMessage(error)); }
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
    return this.assignableRoles().find(role => role.id === key)?.label ?? key;
  }

  isOwnMembership(member: TenantMember): boolean {
    return member.userId === this.auth.user()?.id;
  }

  roleIsAssignable(role: string): boolean {
    return this.assignableRoles().some(option => option.id === role);
  }


  async ngOnInit(): Promise<void> {
    await this.loadMembers();
  }

  async loadMembers(): Promise<void> {
    this.loading.set(true);
    this.errorMessage.set(null);
    try {
      this.members.set(await this.membersService.getMembers());
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.loading.set(false);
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
      if (!(error instanceof HttpErrorResponse) || (error.status !== 404 && error.status !== 405)) {
        this.errorMessage.set(extractApiErrorMessage(error));
        return;
      }

      // A frontend reload can precede the API update in local development.
      const roles: {id: string; label: string}[] = [
        {id: 'admin', label: 'Admin'}, {id: 'staff', label: 'Staff'}, {id: 'viewer', label: 'Viewer'}
      ];
      if (this.permissionService.hasRole(['owner'])) roles.push({id: 'owner', label: 'Owner'});
      this.assignableRoles.set(roles);
      this.newMemberRole = 'staff';
    }
  }

  async addMember(): Promise<void> {
    if (this.saving() || !this.newMemberRole || !this.roleIsAssignable(this.newMemberRole)) return;
    this.saving.set(true);
    this.errorMessage.set(null);
    try {
      const created = await this.membersService.addMember({
        email: this.newMemberEmail.trim(),
        role: this.newMemberRole
      });
      this.members.update((list) => [...list, created]);
      this.newMemberEmail = '';
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async changeRole(member: TenantMember, role: string): Promise<void> {
    if (this.saving() || !this.roleIsAssignable(role)) return;
    this.saving.set(true);
    this.errorMessage.set(null);
    try {
      const updated = await this.membersService.updateMember(member.memberId, { role });
      this.members.update((list) =>
        list.map((m) => (m.memberId === member.memberId ? updated : m))
      );
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async changeActivation(member: TenantMember): Promise<void> {
    if (this.saving() || this.editing() || !this.permissionService.hasRole(['owner']) || member.role === 'owner') return;
    const active = !member.isActive;
    const message = active ? 'Reactivate this member and restore eligible outlet assignments?' : 'Deactivate this member? Their restaurant access will be blocked, but outlet assignments will be retained.';
    if (!window.confirm(message)) return;
    const tenantId = this.tenant.activeTenantId();
    const userId = this.auth.user()?.id;
    this.saving.set(true);
    this.errorMessage.set(null);
    try {
      const updated = await this.membersService.updateMember(member.memberId, {isActive: active});
      if (tenantId === this.tenant.activeTenantId() && userId === this.auth.user()?.id)
        this.members.update(list => list.map(m => m.memberId === member.memberId ? updated : m));
    } catch (error) {
      if (tenantId === this.tenant.activeTenantId() && userId === this.auth.user()?.id)
        this.errorMessage.set(extractApiErrorMessage(error));
    } finally { this.saving.set(false); }
  }

  async removeMember(member: TenantMember): Promise<void> {
    if (this.saving() || this.editing()) return;
    if (!window.confirm('Permanently remove this restaurant membership? Outlet assignments will also be removed. Use Deactivate to retain assignments.')) return;
    this.saving.set(true);
    this.errorMessage.set(null);
    try {
      await this.membersService.removeMember(member.memberId);
      this.members.update((list) => list.filter((m) => m.memberId !== member.memberId));
    } catch (error) {
      this.errorMessage.set(extractApiErrorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
