import { Permission } from '../models/rbac.models';

// Shared requirements for implemented desk routes and sidebar visibility.
export const DESK_ACCESS = {
  dashboard: 'tenant:read',
  menu: 'menu:read',
  menuSettings: 'menu:manage',
  inventory: 'inventory:read',
  inventoryManage: 'inventory:manage',
  liveTables: 'tenant:manage',
  setup: 'tenant:manage',
  team: 'members:read'
} as const satisfies Record<string, Permission>;
