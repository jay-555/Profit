import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { DiningCustomerScope } from '../../core/tenant/live-tables.service';
import { PermissionService } from '../../core/auth/permission.service';
import { POS_ACCESS } from '../../core/auth/desk-access';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { TakeawayPanelComponent } from './takeaway-panel.component';
import { ActiveBillsComponent } from './active-bills.component';

/**
 * Point of Sale, the "Take order" page. Dine-in tables are taken on the Live tables floor, the same screen for everyone,
 * so this page opens on takeaway, lists the outlet's active bills, and sends staff to the floor when they pick Dine-in.
 */
@Component({ selector: 'app-pos', standalone: true, imports: [TakeawayPanelComponent, ActiveBillsComponent], templateUrl: './pos.component.html', styleUrl: './pos.component.css', changeDetection: ChangeDetectionStrategy.OnPush })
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
  readonly canReadBilling = computed(() => this.permissions.hasPermission('billing:read'));
  readonly canReadCustomer = computed(() => this.permissions.hasAllPermissions(['tables:read', 'guests:read']));
  readonly serviceMode = signal<'dine-in' | 'takeaway' | 'bills'>(modeFrom(inject(ActivatedRoute).snapshot.queryParamMap.get('mode')));

  constructor() { if (this.serviceMode() === 'dine-in') this.openFloor(); }

  /** Dine-in is the Live tables floor: tap a table to land on its ticket. */
  openFloor(): void { void this.router.navigateByUrl('/live-tables', { replaceUrl: true }); }
}

function modeFrom(mode: string | null): 'dine-in' | 'takeaway' | 'bills' {
  return mode === 'dine-in' || mode === 'bills' ? mode : 'takeaway';
}
