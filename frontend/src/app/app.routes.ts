import { DESK_ACCESS, GUEST_ORDER_ACCESS, POS_ACCESS } from './core/auth/desk-access';
import { Routes } from '@angular/router';
import { platformAdminGuard } from './core/admin/platform-admin.guard';
import { authGuard } from './core/auth/auth.guard';
import { guestGuard } from './core/auth/guest.guard';
import { permissionGuard, tenantPermissionGuard } from './core/auth/permission.guard';
import { ticketFirstGuard } from './features/ticket/ticket-redirect.guard';
import { waiterWorkspaceGuard } from './core/auth/waiter-workspace.guard';
import { openAppGuard } from './core/pwa/open-app.guard';
import { setupRequiredGuard } from './core/tenant/setup.guard';
import { selectTenantGuard } from './core/tenant/select-tenant.guard';
import { tenantGuard } from './core/tenant/tenant.guard';
import { unsavedAccessGuard } from './features/super-admin/unsaved-access.guard';

export const routes: Routes = [
  {
    // Opened by guests from a table's QR code. No sign-in and no staff shell.
    path: 'q/:token',
    title: 'Menu',
    loadComponent: () =>
      import('./features/guest-order/guest-order.component').then((m) => m.GuestOrderComponent)
  },
  {
    // Where the installed app's icon starts: each person lands on their own screen.
    path: 'open',
    canActivate: [authGuard, openAppGuard],
    children: []
  },
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/auth/login.component').then((m) => m.LoginComponent)
  },
  {
    path: 'register',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/auth/register.component').then((m) => m.RegisterComponent)
  },
  {
    path: 'forgot-password',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/auth/forgot-password.component').then((m) => m.ForgotPasswordComponent)
  },
  {
    path: 'reset-password',
    loadComponent: () =>
      import('./features/auth/reset-password.component').then((m) => m.ResetPasswordComponent)
  },
  {
    path: 'staff/accept-invitation',
    loadComponent: () => import('./features/auth/employee-acceptance.component').then(m=>m.EmployeeAcceptanceComponent)
  },
  {
    path: 'select-tenant',
    canActivate: [authGuard, selectTenantGuard],
    loadComponent: () =>
      import('./features/tenant/select-tenant.component').then((m) => m.SelectTenantComponent)
  },
  {
    path: 'super-admin',
    canActivate: [authGuard, platformAdminGuard],
    loadComponent: () =>
      import('./features/super-admin/super-admin-shell.component').then(
        (m) => m.SuperAdminShellComponent
      ),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./features/super-admin/super-admin-overview.component').then(
            (m) => m.SuperAdminOverviewComponent
          )
      },
      {
        path: 'restaurants',
        loadComponent: () =>
          import('./features/super-admin/super-admin-restaurants.component').then(
            (m) => m.SuperAdminRestaurantsComponent
          )
      },
      {
        path: 'admins',
        loadComponent: () =>
          import('./features/super-admin/super-admin-admins.component').then(
            (m) => m.SuperAdminAdminsComponent
          )
      },
      {
        path: 'admins/register',
        loadComponent: () =>
          import('./features/super-admin/super-admin-register.component').then(
            (m) => m.SuperAdminRegisterComponent
          )
      },
      {
        path: 'admins/:membershipId/access',
        canDeactivate: [unsavedAccessGuard],
        loadComponent: () =>
          import('./features/super-admin/super-admin-access.component').then(
            (m) => m.SuperAdminAccessComponent
          )
      },
      {
        path: 'audit-logs',
        data: { platform: true },
        loadComponent: () => import('./features/audit-log/audit-log.component').then(m => m.AuditLogComponent)
      }
    ]
  },
  {
    // The old Platform Admin page, for saved links.
    path: 'admin/restaurants',
    redirectTo: '/super-admin',
    pathMatch: 'full'
  },
  {
    path: 'unauthorized',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/unauthorized/unauthorized.component').then((m) => m.UnauthorizedComponent)
  },
  {
    path: '',
    canActivate: [authGuard, tenantGuard],
    loadComponent: () =>
      import('./features/restaurant/restaurant-shell.component').then((m) => m.RestaurantShellComponent),
    children: [
      {
        path: '',
        canActivate: [permissionGuard(DESK_ACCESS.dashboard), setupRequiredGuard],
        loadComponent: () =>
          import('./features/dashboard/dashboard.component').then((m) => m.DashboardComponent)
      },
      {
        path: 'pos',
        canActivate: [permissionGuard(...POS_ACCESS), setupRequiredGuard],
        loadComponent: () => import('./features/pos/pos.component').then(m => m.PosComponent)
      },
      {
        path: 'reports/shift-close',
        canActivate: [permissionGuard(DESK_ACCESS.billingHistory)],
        loadComponent: () => import('./features/billing/shift-close.component').then(m => m.ShiftCloseComponent)
      },
      {
        path: 'reports',
        canActivate: [permissionGuard('tenant:read', 'reports:read', 'billing:read')],
        loadComponent: () => import('./features/reports/sales-reports.component').then(m => m.SalesReportsComponent)
      },
      {
        path: 'billing/history',
        canActivate: [permissionGuard(DESK_ACCESS.billingHistory)],
        loadComponent: () => import('./features/billing/invoice-history.component').then(m => m.InvoiceHistoryComponent)
      },
      {
        path: 'billing/dues',
        canActivate: [permissionGuard(DESK_ACCESS.billingHistory)],
        loadComponent: () => import('./features/billing/dues.component').then(m => m.DuesComponent)
      },
      {
        path: 'billing/history/:billId',
        canActivate: [permissionGuard(DESK_ACCESS.billingHistory)],
        loadComponent: () => import('./features/billing/invoice-detail.component').then(m => m.InvoiceDetailComponent)
      },
      {
        path: 'customers',
        canActivate: [permissionGuard(DESK_ACCESS.customers)],
        loadComponent: () => import('./features/customers/customers.component').then(m => m.CustomersComponent)
      },
      {
        path: 'customers/tags',
        canActivate: [permissionGuard(DESK_ACCESS.customersManage)],
        loadComponent: () => import('./features/customers/customer-tags.component').then(m => m.CustomerTagsComponent)
      },
      {
        path: 'customers/:customerId',
        canActivate: [permissionGuard(DESK_ACCESS.customers)],
        loadComponent: () => import('./features/customers/customer-profile.component').then(m => m.CustomerProfileComponent)
      },
      {
        path: 'live-tables',
        canActivate: [permissionGuard(DESK_ACCESS.liveTables), setupRequiredGuard],
        loadComponent: () => import('./features/live-tables/live-tables.component').then(m => m.LiveTablesComponent)
      },
      {
        path: 'waiter',
        data: { waiter: true },
        canActivate: [waiterWorkspaceGuard],
        runGuardsAndResolvers: 'always',
        loadComponent: () => import('./features/live-tables/live-tables.component').then(m => m.LiveTablesComponent)
      },
      {
        path: 'waiter/session/:sessionId',
        canActivate: [ticketFirstGuard],
        children: []
      },
      {
        path: 'guest-orders',
        canActivate: [permissionGuard(...GUEST_ORDER_ACCESS), setupRequiredGuard],
        loadComponent: () => import('./features/guest-orders/guest-orders.component').then(m => m.GuestOrdersComponent)
      },
      {
        path: 'print-station',
        canActivate: [permissionGuard(DESK_ACCESS.kitchen), setupRequiredGuard],
        loadComponent: () => import('./features/print-station/print-station.component').then(m => m.PrintStationComponent)
      },
      {
        path: 'kitchen',
        canActivate: [permissionGuard(DESK_ACCESS.kitchen), setupRequiredGuard],
        loadComponent: () => import('./features/kitchen/kitchen.component').then(m => m.KitchenComponent)
      },
      {
        path: 'pos/session/:sessionId',
        canActivate: [ticketFirstGuard],
        children: []
      },
      {
        path: 'ticket/table/:tableId',
        canActivate: [permissionGuard(DESK_ACCESS.orders, 'menu:read', DESK_ACCESS.liveTables), setupRequiredGuard],
        loadComponent: () => import('./features/ticket/ticket.component').then(m => m.TicketComponent)
      },
      {
        path: 'ticket/session/:sessionId',
        canActivate: [permissionGuard(DESK_ACCESS.orders, 'menu:read', DESK_ACCESS.liveTables), setupRequiredGuard],
        loadComponent: () => import('./features/ticket/ticket.component').then(m => m.TicketComponent)
      },
      {
        path: 'orders/session/:sessionId',
        canActivate: [ticketFirstGuard],
        children: []
      },
      {
        path: 'setup',
        canActivate: [permissionGuard(DESK_ACCESS.setup)],
        canActivateChild: [permissionGuard(DESK_ACCESS.setup)],
        children: [
          {
            path: '',
            pathMatch: 'full',
            loadComponent: () =>
              import('./features/setup/setup-hub.component').then((m) => m.SetupHubComponent)
          },
          {
            path: 'onboarding',
            loadComponent: () => import('./features/setup/onboarding.component').then(m => m.OnboardingComponent)
          },
          {
            path: 'general',
            loadComponent: () =>
              import('./features/settings/restaurant-settings.component').then((m) => m.RestaurantSettingsComponent)
          },
          {
            path: 'outlets',
            loadComponent: () =>
              import('./features/setup/outlet-setup.component').then((m) => m.OutletSetupComponent)
          },
          {
            path: 'billing',
            loadComponent: () =>
              import('./features/setup/billing-setup.component').then(m => m.BillingSetupComponent)
          },
          {
            path: 'coupons',
            loadComponent: () =>
              import('./features/setup/coupons.component').then(m => m.CouponsSetupComponent)
          },
          {
            path: 'tables',
            loadComponent: () =>
              import('./features/setup/table-setup.component').then((m) => m.TableSetupComponent)
          },
          {
            path: 'menu',
            redirectTo: '/menu/settings',
            pathMatch: 'full'
          }
        ]
      },
      {
        path: 'menu/outlet-pricing',
        canActivate: [permissionGuard(DESK_ACCESS.setup), setupRequiredGuard],
        loadComponent: () => import('./features/menu/outlet-pricing.component').then(m => m.OutletPricingComponent)
      },
      {
        path: 'menu/bulk-add',
        canActivate: [permissionGuard(DESK_ACCESS.menuSettings), setupRequiredGuard],
        loadComponent: () => import('./features/menu/bulk-add.component').then((m) => m.BulkAddComponent)
      },
      {
        path: 'menu/shared-addons',
        canActivate: [permissionGuard(DESK_ACCESS.menuSettings), setupRequiredGuard],
        loadComponent: () => import('./features/menu/shared-addons.component').then((m) => m.SharedAddonsComponent)
      },
      {
        path: 'menu/timed-menus',
        canActivate: [permissionGuard(DESK_ACCESS.menuSettings), setupRequiredGuard],
        loadComponent: () => import('./features/menu/timed-menus.component').then((m) => m.TimedMenusComponent)
      },
      {
        path: 'menu/area-prices',
        canActivate: [permissionGuard(DESK_ACCESS.menuSettings), setupRequiredGuard],
        canDeactivate: [(page: { mayLeave(): Promise<boolean> }) => page.mayLeave()],
        loadComponent: () => import('./features/menu/area-prices.component').then((m) => m.AreaPricesComponent)
      },
      {
        path: 'menu/settings',
        canActivate: [permissionGuard(DESK_ACCESS.menuSettings), setupRequiredGuard],
        data: { menuSettings: true },
        loadComponent: () =>
          import('./features/menu/menu.component').then((m) => m.MenuComponent)
      },
      {
        path: 'menu',
        canActivate: [permissionGuard(DESK_ACCESS.menu), setupRequiredGuard],
        loadComponent: () =>
          import('./features/menu/menu.component').then((m) => m.MenuComponent)
      },
      {
        path: 'inventory',
        canActivate: [permissionGuard(DESK_ACCESS.inventory), setupRequiredGuard],
        loadComponent: () =>
          import('./features/inventory/inventory.component').then((m) => m.InventoryComponent)
      },
      {
        path: 'members',
        canActivate: [tenantPermissionGuard(DESK_ACCESS.team), setupRequiredGuard],
        loadComponent: () =>
          import('./features/members/members.component').then((m) => m.MembersComponent)
      },
      {
        path: 'members/:memberId/access',
        canActivate: [tenantPermissionGuard('roles:read', 'roles:manage', 'members:manage')],
        loadComponent: () =>
          import('./features/members/member-access.component').then(m => m.MemberAccessComponent)
      },
      {
        path: 'settings/roles',
        canActivate: [tenantPermissionGuard('roles:read')],
        loadComponent: () =>
          import('./features/members/tenant-roles.component').then(m => m.TenantRolesComponent)
      },
      {
        path: 'activity-log',
        canActivate: [permissionGuard(DESK_ACCESS.activityLog)],
        loadComponent: () => import('./features/audit-log/audit-log.component').then(m => m.AuditLogComponent)
      },
      {
        path: 'settings',
        redirectTo: 'setup/general',
        pathMatch: 'full'
      }
    ]
  },
  {
    path: '**',
    redirectTo: ''
  }
];
