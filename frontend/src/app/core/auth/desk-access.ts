import { Permission } from '../models/rbac.models';

// Shared requirements for implemented desk routes and sidebar visibility.
export const DESK_ACCESS = {
  dashboard: 'tenant:read',
  menu: 'menu:read',
  menuSettings: 'menu:manage',
  inventory: 'inventory:read',
  inventoryManage: 'inventory:manage',
  liveTables: 'tables:read',
  kitchen: 'kot:read',
  orders: 'orders:read',
  billingHistory: 'billing:read',
  customers: 'customers:read',
  customersManage: 'customers:manage',
  setup: 'tenant:manage',
  team: 'members:read',
  activityLog: 'audit:read'
} as const satisfies Record<string, Permission>;

/** Accepting a guest's QR order sends it to the kitchen, so it needs the same rights as sending a KOT. */
export const GUEST_ORDER_ACCESS = [DESK_ACCESS.orders, 'orders:create', 'kot:create'] as const satisfies readonly Permission[];

export const POS_ACCESS = [DESK_ACCESS.orders, DESK_ACCESS.menu, DESK_ACCESS.liveTables] as const;

// Waiter presentation is intentionally focused. This is not a route authorization rule.
export function waiterNavigationPath(permissions: readonly Permission[]): string {
  if (permissions.includes(DESK_ACCESS.liveTables)) return '/live-tables';
  if (permissions.includes(DESK_ACCESS.menu)) return '/menu';
  return '/unauthorized';
}

/** Role is a preference, never a permission grant. */
export function deskLandingPath(role: string | undefined, permissions: readonly Permission[] = []): string {
  if (role === 'waiter') return waiterNavigationPath(permissions);
  const routes: { path: string; grants: readonly Permission[] }[] = [
    { path: '/live-tables', grants: [DESK_ACCESS.liveTables] },
    { path: '/pos', grants: POS_ACCESS },
    { path: '/kitchen', grants: [DESK_ACCESS.kitchen] },
    { path: '/billing/history', grants: [DESK_ACCESS.billingHistory] },
    { path: '/', grants: [DESK_ACCESS.dashboard] },
    { path: '/menu', grants: [DESK_ACCESS.menu] },
    { path: '/inventory', grants: [DESK_ACCESS.inventory] },
    { path: '/customers', grants: [DESK_ACCESS.customers] },
    { path: '/members', grants: [DESK_ACCESS.team] },
    { path: '/settings/roles', grants: ['roles:read'] },
    { path: '/activity-log', grants: [DESK_ACCESS.activityLog] },
    { path: '/setup', grants: [DESK_ACCESS.setup] }
  ];
  const preferred = role === 'manager' ? '/live-tables' :
    role === 'cashier' ? '/pos' : role === 'kitchen_staff' ? '/kitchen' :
    role === 'accountant' ? '/billing/history' : '/';
  const allowed = routes.filter(route => route.grants.every(grant => permissions.includes(grant)));
  return allowed.find(route => route.path === preferred)?.path ??
    allowed.find(route => route.path === '/')?.path ?? allowed[0]?.path ?? '/unauthorized';
}
