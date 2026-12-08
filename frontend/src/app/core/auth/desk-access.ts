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
  setup: 'tenant:manage',
  team: 'members:read'
} as const satisfies Record<string, Permission>;
