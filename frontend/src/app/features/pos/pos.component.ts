import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { DiningCustomerScope } from '../../core/tenant/live-tables.service';
import { PermissionService } from '../../core/auth/permission.service';
import { POS_ACCESS } from '../../core/auth/desk-access';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { TakeawayPanelComponent } from './takeaway-panel.component';
import { DeliveryPanelComponent } from './delivery-panel.component';
import { ActiveBillsComponent } from './active-bills.component';
import { TicketComponent } from '../ticket/ticket.component';
import { HeaderSlot } from '../../shared/ui/header-slot';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

/**
 * Point of Sale, the "Take order" page. Dine-in tables are taken on the Live tables floor, the same screen for everyone,
 * so this page opens on a new order, lists takeaways and active bills, and sends staff to the floor when they pick Dine-in.
 */
@Component({ selector: 'app-pos', standalone: true, imports: [TakeawayPanelComponent, DeliveryPanelComponent, ActiveBillsComponent, TicketComponent], templateUrl: './pos.component.html', styleUrl: './pos.component.css', changeDetection: ChangeDetectionStrategy.OnPush })
export class PosComponent {
  readonly outlets = inject(OutletSelectionService);
  /** A new order puts its own header in the desk header, so this page's header would only repeat it. */
  readonly headerSlot = inject(HeaderSlot);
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
  private readonly route = inject(ActivatedRoute);
  /** Staff who can send to the kitchen land straight on dishes and the order; others on the takeaway list. */
  readonly canOrder = computed(() => this.permissions.hasAllPermissions(['orders:create', 'kot:create']));
  readonly serviceMode = signal<Mode>(modeFrom(this.route.snapshot.queryParamMap.get('mode')));
  /** A new order is being taken here, under the same header as the lists. */
  readonly ordering = computed(() => !!this.scope() && this.serviceMode() === 'new' && this.canOrder());

  constructor() {
    if (this.serviceMode() === 'dine-in') this.openFloor();
    // "Take order" in the menu comes back to the new order even when this page is already open.
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(q => this.serviceMode.set(modeFrom(q.get('mode'))));
  }

  show(mode: Mode): void {
    this.serviceMode.set(mode);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { mode: mode === 'new' ? null : mode, table: null }, queryParamsHandling: 'merge' });
  }

  /** Dine-in is the Live tables floor: tap a table to land on its ticket. */
  openFloor(): void { void this.router.navigateByUrl('/live-tables', { replaceUrl: true }); }
}

type Mode = 'new' | 'dine-in' | 'takeaway' | 'delivery' | 'bills';

function modeFrom(mode: string | null): Mode {
  return mode === 'dine-in' || mode === 'takeaway' || mode === 'delivery' || mode === 'bills' ? mode : 'new';
}
