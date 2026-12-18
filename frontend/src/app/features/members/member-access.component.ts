import { Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { Permission } from '../../core/models/rbac.models';
import { MemberAccess, TenantRolesService, permissionLabel } from '../../core/tenant/tenant-roles.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { toSignal } from '@angular/core/rxjs-interop';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';

@Component({
  selector: 'app-member-access',
  imports: [FormsModule, RouterLink, OperationsHeaderComponent],
  styles: [`.access-form { display: grid; gap: .75rem; max-width: 32rem; }
    label { display: grid; gap: .25rem; }`],
  template: `
    <div class="ops-page">
      <nav aria-label="Breadcrumb"><a routerLink="/members">Team</a> / Staff access</nav>
      <app-operations-header outlet="Restaurant team" heading="Staff access"
        detail="Change individual permissions here. Manage outlet assignments from Team." />
      @if (error()) { <p class="alert-error" role="alert">{{ error() }}</p> }
      @if (status()) { <p role="status">{{ status() }}</p> }
      @if (current(); as access) {
        <section class="book-card">
          <h2>Permission override</h2>
          <form class="access-form" (ngSubmit)="save()">
            <label>Permission
              <select class="desk-input" name="permission" [ngModel]="selection"
                (ngModelChange)="select($event)" [disabled]="busy()" required>
                <option value="">Choose a permission</option>
                @for (key of keys(); track key) {
                  <option [value]="key">{{ labelFor(key) }}</option>
                }
              </select>
            </label>
            @if (selection) {
              <p>Role access: {{ access.rolePermissions.includes(selection) ? 'Allowed' : 'Blocked' }}.
                Effective access: {{ access.effectivePermissions.includes(selection) ? 'Allowed' : 'Blocked' }}.</p>
              @if (existingExpiry) { <p>Existing expiry: {{ existingExpiry }}</p> }
              <label>Access
                <select class="desk-input" name="effect" [(ngModel)]="action" [disabled]="busy()">
                  <option value="inherit">Inherit from role</option>
                  <option value="allow">Allow</option>
                  <option value="block">Block</option>
                </select>
              </label>
              @if (action !== 'inherit') {
                <label>Expires (local time)<input class="desk-input" type="datetime-local" name="expires" [(ngModel)]="expiry" [disabled]="busy()" /></label>
                <label>Reason<textarea class="desk-input" name="reason" [(ngModel)]="reason" maxlength="500" [disabled]="busy()"></textarea></label>
              }
              <p class="book-note" aria-live="polite">
                {{ labelFor(selection) }} will be
                {{ (action === 'inherit' ? access.rolePermissions.includes(selection) : action === 'allow') ? 'allowed' : 'blocked' }}
                {{ action === 'inherit' ? 'by the role.' : expiry ? 'until the selected expiry.' : 'with no expiry.' }}
              </p>
              <div class="book-actions"><button class="book-primary" type="submit" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save access' }}</button></div>
            }
          </form>
        </section>
        <section class="book-card">
          <h2>Existing overrides</h2>
          <ul>
            @for (override of access.overrides; track override.permissionKey) {
              <li><button type="button" [disabled]="busy()" (click)="select(override.permissionKey)">
                {{ labelFor(override.permissionKey) }} · {{ override.allowed ? 'Allow' : 'Block' }}
              </button></li>
            } @empty {
              <li>No individual overrides.</li>
            }
          </ul>
        </section>
      } @else if (!error()) {
        <p role="status">Loading staff access…</p>
      }
    </div>
  `
})
export class MemberAccessComponent {
  private readonly api = inject(TenantRolesService);
  private readonly tenant = inject(TenantService);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  private generation = 0;

  readonly current = signal<MemberAccess | null>(null);
  readonly keys = signal<Permission[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly status = signal('');
  readonly labelFor = permissionLabel;
  selection: Permission | '' = '';
  action = 'inherit';
  expiry = '';
  existingExpiry = '';
  reason = '';

  constructor() {
    effect(() => {
      const tenant = this.tenant.activeTenantId();
      const generation = ++this.generation;
      this.current.set(null);
      this.error.set('');
      this.status.set('');
      this.busy.set(false);
      this.selection = '';
      if (tenant && this.memberId) void this.load(generation);
    });
    inject(DestroyRef).onDestroy(() => this.generation++);
  }

  select(key: Permission | ''): void {
    this.selection = key;
    const existing = this.current()?.overrides.find(override => override.permissionKey === key);
    this.action = existing ? existing.allowed ? 'allow' : 'block' : 'inherit';
    this.reason = existing?.reason ?? '';
    this.existingExpiry = '';
    this.expiry = '';
    if (existing?.expiresAt) {
      const date = new Date(existing.expiresAt);
      this.existingExpiry = date.toLocaleString();
      this.expiry = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }
  }

  async save(): Promise<void> {
    const key = this.selection;
    if (!key || this.busy()) return;
    const generation = this.generation;
    this.error.set('');
    this.status.set('');
    this.busy.set(true);
    try {
      const allowed = this.action === 'inherit' ? null : this.action === 'allow';
      if (allowed !== null && this.expiry && !(Date.parse(this.expiry) > Date.now())) {
        this.error.set('Choose a future expiry or clear the date for ongoing access.');
        return;
      }
      const expires = allowed !== null && this.expiry ? new Date(this.expiry).toISOString() : null;
      await this.api.setOverride(this.memberId, key, allowed, expires, allowed === null ? null : this.reason || null);
      if (generation !== this.generation) return;
      this.status.set('Staff access saved.');
      await this.load(generation);
      if (generation === this.generation) this.select(key);
    } catch (error) {
      if (generation === this.generation) this.error.set(extractApiErrorMessage(error));
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }

  private get memberId(): string {
    return this.params().get('memberId') ?? '';
  }

  private async load(generation: number): Promise<void> {
    try {
      const [access, catalog] = await Promise.all([this.api.memberAccess(this.memberId), this.api.list()]);
      if (generation !== this.generation) return;
      this.keys.set(catalog.permissions);
      this.current.set(access);
    } catch (error) {
      if (generation === this.generation) this.error.set(extractApiErrorMessage(error));
    }
  }
}
