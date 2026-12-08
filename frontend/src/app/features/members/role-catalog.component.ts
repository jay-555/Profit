import { Component, computed, signal, ChangeDetectionStrategy } from '@angular/core';
import { ROLE_PERMISSIONS, RESERVED_RESTAURANT_ROLES } from '../../core/models/rbac.models';

const proposed: Record<string, readonly string[]> = {
  manager: ['tenant:read','menu:read','tables:read','tables:manage','orders:read','orders:create','orders:update','orders:cancel','kot:read','kot:create','kot:update_status','billing:read','billing:checkout','payments:collect','discounts:apply','inventory:read','inventory:manage','reports:outlet_read'],
  cashier: ['tenant:read','menu:read','tables:read','orders:read','billing:read','billing:checkout','payments:collect'],
  waiter: ['tenant:read','menu:read','tables:read','orders:read','orders:create','orders:update','kot:read','kot:create'],
  kitchen_staff: ['tenant:read','menu:read','kot:read','kot:update_status'],
  accountant: ['tenant:read','billing:read','reports:outlet_read']
};
const descriptions: Record<string,string> = {
  owner:'Full active permission set; protected built-in role.',
  admin:'Existing restaurant administration permissions.',
  staff:'Existing employee operational permissions.',
  viewer:'Existing read-only permissions.',
  manager:'Assigned outlet supervision.',
  cashier:'Checkout and payment collection.',
  waiter:'Customer orders and table service.',
  kitchen_staff:'Kitchen order preparation.',
  accountant:'Assigned outlet financial review.'
};
export const ROLE_CATALOG = [
  ...Object.entries(ROLE_PERMISSIONS).map(([id, grants]) => ({id, label:id[0].toUpperCase()+id.slice(1), grants: grants as readonly string[], reserved:false})),
  ...RESERVED_RESTAURANT_ROLES.map(role => ({...role, grants:proposed[role.id], reserved:true}))
];
@Component({
  selector:'app-role-catalog', standalone:true,
  template: `
    <section class="book-card">
      <h2>Roles &amp; permissions</h2>
      <p class="book-note">Read-only reference. Planned templates are not assignable and grant no runtime access. Actual access also depends on tenant and outlet authorization.</p>
      <div class="role-layout">
        <nav aria-label="Role catalog">
          @for (role of roles; track role.id) {
            <button type="button" class="role-choice" [attr.aria-pressed]="selected() === role.id" (click)="selected.set(role.id)">
              <strong>{{role.label}}</strong><small>{{role.reserved ? 'Planned' : 'Active'}} · {{role.grants.length}} {{role.reserved ? 'proposed' : 'active'}} permissions</small>
            </button>
          }
        </nav>
        <div>
          <h3>{{current().label}}</h3>
          <p>{{descriptions[current().id]}}</p>
          @if (current().reserved) { <p class="book-note">Planned template — no effective grants.</p> }
          @if (current().id === 'owner') { <p class="book-note">Protected built-in role.</p> }
          <label for="compare-role">Compare with</label>
          <select id="compare-role" class="desk-input" [value]="comparison()" (change)="comparison.set($any($event.target).value)">
            <option value="">No comparison</option>
            @for (role of roles; track role.id) { <option [value]="role.id">{{role.label}} ({{role.reserved ? 'planned' : 'active'}})</option> }
          </select>
          @for (group of groups(); track group.name) {
            <h4>{{group.name}}</h4>
            @for (permission of group.permissions; track permission) {
              <div class="permission-row"><code>{{permission}}</code>
                <span>{{current().grants.includes(permission) ? (current().reserved ? 'Proposed' : 'Granted') : 'Not listed'}}</span>
                @if (compared(); as other) { <span>{{other.label}}: {{other.grants.includes(permission) ? (other.reserved ? 'Proposed' : 'Granted') : 'Not listed'}}</span> }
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
    .role-choice {display:block;width:100%;text-align:left;padding:.75rem;margin-bottom:.4rem;border:1px solid #DFD9CC;border-radius:8px;background:#FCFBF8;color:#191714;cursor:pointer}
    .role-choice[aria-pressed=true] {background:#FBF0EA;border-color:#B84A1A}
    .role-choice small {display:block;color:#726B60;margin-top:.25rem}
    .permission-row {display:flex;flex-wrap:wrap;gap:.5rem;justify-content:space-between;padding:.5rem 0;border-bottom:1px solid #DFD9CC;overflow-wrap:anywhere}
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
