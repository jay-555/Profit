import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { DiningCustomerScope } from '../../core/tenant/live-tables.service';
import { PermissionService } from '../../core/auth/permission.service';
import { POS_ACCESS } from '../../core/auth/desk-access';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { TakeawayPanelComponent } from './takeaway-panel.component';

/**
 * Point of Sale. Dine-in tables are taken on the Live tables floor, the same screen for everyone, so this page now
 * serves takeaway and sends dine-in staff to the floor.
 */
@Component({ selector: 'app-pos', standalone: true, imports: [TakeawayPanelComponent], templateUrl: './pos.component.html', styleUrl: './pos.component.css', changeDetection: ChangeDetectionStrategy.OnPush })
export class PosComponent {
  readonly outlets = inject(OutletSelectionService);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly permissions = inject(PermissionService);
  private readonly router = inject(Router);
  readonly allowed = computed(() => this.permissions.hasAllPermissions(POS_ACCESS));
  readonly scope = computed(() => {
    const outlet = this.outlets.selected(), tenant = this.tenant.activeTenantId(), user = this.auth.user()?.id;
    return this.allowed() && outlet?.isActive && outlet.tenantId === tenant && user
      ? JSON.stringify([tenant, outlet.id, user, this.tenant.accessRevision?.() ?? 0, this.outlets.selectionRevision?.() ?? 0]) : null;
  });
  readonly diningScope = computed<DiningCustomerScope | null>(() => {
    const o = this.outlets.selected(), t = this.tenant.activeTenantId();
    return this.scope() && o && t ? { tenantId: t, outletId: o.id } : null;
  });
  readonly canOpen = computed(() => this.permissions.hasPermission('tables:manage'));
  readonly canCustomer = computed(() => this.permissions.hasAllPermissions(['guests:read', 'guests:manage']));
  readonly userId = computed(() => this.auth.user()?.id ?? null);
  readonly serviceMode = signal<'dine-in' | 'takeaway'>(inject(ActivatedRoute).snapshot.queryParamMap.get('mode') === 'takeaway' ? 'takeaway' : 'dine-in');

  constructor() { if (this.serviceMode() === 'dine-in') this.openFloor(); }

  /** Dine-in is the Live tables floor: tap a table to land on its ticket. */
  openFloor(): void { void this.router.navigateByUrl('/live-tables', { replaceUrl: true }); }
}
