import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { AppRole, TenantMember } from '../../core/models/rbac.models';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';

@Component({
  selector: 'app-members',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    <div style="max-width: 900px; margin: 2rem auto; padding: 0 1rem;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
        <h1 style="margin: 0; font-size: 1.25rem;">Team Members</h1>
        <a class="btn btn-secondary" routerLink="/">Back to Dashboard</a>
      </div>

      @if (errorMessage()) {
        <div class="alert-error">{{ errorMessage() }}</div>
      }

      @if (permissionService.hasPermission('members:manage')) {
        <section class="card" style="margin-bottom: 1.5rem;">
          <h2 style="margin-top: 0; font-size: 1rem;">Add Member</h2>
          <form (ngSubmit)="addMember()" style="display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: flex-end;">
            <div class="form-field" style="flex: 1; min-width: 220px; margin-bottom: 0;">
              <label for="memberEmail">User Email</label>
              <input
                id="memberEmail"
                name="memberEmail"
                type="email"
                required
                [(ngModel)]="newMemberEmail"
                placeholder="user@example.com" />
            </div>

            <div class="form-field" style="width: 150px; margin-bottom: 0;">
              <label for="memberRole">Role</label>
              <select id="memberRole" name="memberRole" [(ngModel)]="newMemberRole">
                <option value="admin">Admin</option>
                <option value="staff">Staff</option>
                <option value="viewer">Viewer</option>
                @if (permissionService.hasRole(['owner'])) {
                  <option value="owner">Owner</option>
                }
              </select>
            </div>

            <button class="btn btn-primary" type="submit" [disabled]="saving()">
              {{ saving() ? 'Adding...' : 'Add Member' }}
            </button>
          </form>
        </section>
      }

      <section class="card">
        @if (loading()) {
          <p>Loading members...</p>
        } @else {
          <table style="width: 100%; border-collapse: collapse;">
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
              @for (member of members(); track member.memberId) {
                <tr style="border-bottom: 1px solid #f1f5f9;">
                  <td style="padding: 0.5rem;">{{ member.email }}</td>
                  <td style="padding: 0.5rem;">
                    @if (permissionService.hasPermission('members:manage')) {
                      <select
                        [ngModel]="member.role"
                        (ngModelChange)="changeRole(member, $event)"
                        [disabled]="saving()">
                        <option value="owner">owner</option>
                        <option value="admin">admin</option>
                        <option value="staff">staff</option>
                        <option value="viewer">viewer</option>
                      </select>
                    } @else {
                      {{ member.role }}
                    }
                  </td>
                  <td style="padding: 0.5rem;">{{ member.isActive ? 'Active' : 'Inactive' }}</td>
                  @if (permissionService.hasPermission('members:manage')) {
                    <td style="padding: 0.5rem;">
                      <button
                        class="btn btn-danger"
                        type="button"
                        (click)="removeMember(member)"
                        [disabled]="saving()">
                        Remove
                      </button>
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        }
      </section>
    </div>
  `
})
export class MembersComponent implements OnInit {
  private readonly membersService = inject(TenantMembersService);
  readonly permissionService = inject(PermissionService);

  readonly members = signal<TenantMember[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly errorMessage = signal<string | null>(null);

  newMemberEmail = '';
  newMemberRole: AppRole = 'staff';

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

  async addMember(): Promise<void> {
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

  async changeRole(member: TenantMember, role: AppRole): Promise<void> {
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

  async removeMember(member: TenantMember): Promise<void> {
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
