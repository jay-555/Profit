import { Component, computed, signal, ChangeDetectionStrategy } from '@angular/core';
import { AppRole, ROLE_LABELS, ROLE_PERMISSIONS } from '../../core/models/rbac.models';

const descriptions: Record<string,string> = {
  owner:'Full active permission set; protected built-in role.',
  admin:'Existing restaurant administration permissions.',
  staff:'Existing employee operational permissions.',
  viewer:'Existing read-only permissions.',
  manager:'Runs the floor, orders, kitchen tickets, and inventory for an assigned outlet.',
  cashier:'Reads orders, issues bills and collects payments for an assigned outlet.',
  waiter:'Takes orders and sends them to the kitchen.',
  kitchen_staff:'Kitchen order preparation.',
  accountant:'Reads bills. Does not issue them or open reports.'
};
export const ROLE_CATALOG = (Object.keys(ROLE_PERMISSIONS) as AppRole[]).map(id => ({
  id, label: ROLE_LABELS[id], grants: ROLE_PERMISSIONS[id] as readonly string[], reserved: false
}));
@Component({
  selector:'app-role-catalog', standalone:true,
  template: `
    <section class="book-card">
      <h2>Roles &amp; permissions</h2>
      <p class="book-note">Read-only reference. Assigning a role still requires an outlet assignment before live floor, orders, or kitchen calls succeed.</p>
      <div class="role-layout">
        <nav aria-label="Role catalog">
          @for (role of roles; track role.id) {
            <button type="button" class="role-choice" [attr.aria-pressed]="selected() === role.id" (click)="selected.set(role.id)">
              <strong>{{role.label}}</strong><small>Active · {{role.grants.length}} permissions</small>
            </button>
          }
        </nav>
        <div>
          <h3>{{current().label}}</h3>
          <p>{{descriptions[current().id]}}</p>
          @if (current().id === 'owner') { <p class="book-note">Protected built-in role.</p> }
          <label for="compare-role">Compare with</label>
          <select id="compare-role" class="desk-input" [value]="comparison()" (change)="comparison.set($any($event.target).value)">
            <option value="">No comparison</option>
            @for (role of roles; track role.id) { <option [value]="role.id">{{role.label}}</option> }
          </select>
          @for (group of groups(); track group.name) {
            <h4>{{group.name}}</h4>
            @for (permission of group.permissions; track permission) {
              <div class="permission-row"><code>{{permission}}</code>
                <span>{{current().grants.includes(permission) ? 'Granted' : 'Not listed'}}</span>
                @if (compared(); as other) { <span>{{other.label}}: {{other.grants.includes(permission) ? 'Granted' : 'Not listed'}}</span> }
              </div>
            }
          }
        </div>
      </div>
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles:[`
    .role-layout {display:grid;grid-template-columns:minmax(145px, 1fr) minmax(0, 3fr);gap:1.25rem}
    .role-choice {display:block;width:100%;text-align:left;padding:.75rem;margin-bottom:.4rem;border:1px solid var(--border-hairline);border-radius:8px;background:#FFFFFF;color:var(--ink-primary);cursor:pointer}
    .role-choice[aria-pressed=true] {background:var(--accent-tint);border-color:var(--accent-primary)}
    .role-choice small {display:block;color:var(--ink-muted);margin-top:.25rem}
    .permission-row {display:flex;flex-wrap:wrap;gap:.5rem;justify-content:space-between;padding:.5rem 0;border-bottom:1px solid var(--border-hairline);overflow-wrap:anywhere}
    @media(max-width:650px){.role-layout{grid-template-columns:1fr}}
  `]
})
export class RoleCatalogComponent {
  readonly roles = ROLE_CATALOG;
  readonly descriptions = descriptions;
  readonly selected = signal('owner');
  readonly comparison = signal('');
  readonly current = computed(() => this.roles.find(r=>r.id===this.selected()) ?? this.roles[0]);
  readonly compared = computed(() => this.roles.find(r=>r.id===this.comparison()));
  readonly groups = computed(() => {
    const permissions = [...new Set([...this.current().grants,...(this.compared()?.grants ?? [])])].sort();
    return [...new Set(permissions.map(p=>p.split(':')[0]))].map(name=>({name,permissions:permissions.filter(p=>p.startsWith(name+':'))}));
  });
}
