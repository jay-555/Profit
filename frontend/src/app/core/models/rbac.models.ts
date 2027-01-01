export type AppRole = 'owner' | 'admin' | 'staff' | 'viewer' | 'manager' | 'cashier' | 'waiter' | 'kitchen_staff' | 'accountant';

export const ROLE_LABELS: Record<AppRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  staff: 'Staff',
  viewer: 'Viewer',
  manager: 'Manager',
  cashier: 'Cashier',
  waiter: 'Waiter',
  kitchen_staff: 'Kitchen Staff',
  accountant: 'Accountant'
};

export type Permission =
  | 'tenant:read'
  | 'tenant:manage'
  | 'members:read'
  | 'members:manage'
  | 'staff:register'
  | 'roles:read'
  | 'roles:manage'
  | 'tables:read'
  | 'tables:manage'
  | 'orders:read'
  | 'orders:create'
  | 'orders:update'
  | 'orders:cancel'
  | 'orders:open_item'
  | 'kot:read'
  | 'kot:create'
  | 'kot:update_status'
  | 'billing:read'
  | 'billing:checkout'
  | 'billing:settle'
  | 'payments:collect'
  | 'properties:read'
  | 'properties:manage'
  | 'bookings:read'
  | 'bookings:manage'
  | 'guests:read'
  | 'guests:manage'
  | 'customers:read'
  | 'customers:manage'
  | 'customers:export'
  | 'customers:erase'
  | 'reports:read'
  | 'audit:read'
  | 'audit:export'
  | 'menu:read'
  | 'menu:manage'
  | 'menu:toggle_availability'
  | 'inventory:read'
  | 'inventory:manage';

// Design-only WTR keys: intentionally excluded from Permission and runtime role grants.
export const WTR_RESERVED_PERMISSIONS = [
  'dining:open_session',
  'dining:customer_read',
  'dining:customer_attach',
  'dining:payable_read',
  'dining:bill_request'
] as const;
export type WtrReservedPermission = typeof WTR_RESERVED_PERMISSIONS[number];

export const ROLE_PERMISSIONS: Record<AppRole, readonly Permission[]> = {
  owner: [
    'tenant:read',
    'tenant:manage',
    'roles:read',
    'roles:manage',
    'tables:read',
    'tables:manage',
    'orders:read',
    'orders:create',
    'orders:update',
    'orders:cancel',
    'orders:open_item',
    'kot:read',
    'kot:create',
    'kot:update_status',
    'billing:read',
    'billing:checkout',
    'billing:settle',
    'payments:collect',
    'members:read',
    'members:manage',
    'staff:register',
    'properties:read',
    'properties:manage',
    'bookings:read',
    'bookings:manage',
    'guests:read',
    'guests:manage',
    'customers:read',
    'customers:manage',
    'customers:export',
    'customers:erase',
    'reports:read',
    'audit:read',
    'audit:export',
    'menu:read',
    'menu:manage',
    'menu:toggle_availability',
    'inventory:read',
    'inventory:manage'
  ],
  admin: [
    'roles:read',
    'tenant:read',
    'members:read',
    'members:manage',
    'properties:read',
    'properties:manage',
    'bookings:read',
    'bookings:manage',
    'guests:read',
    'guests:manage',
    'customers:read',
    'customers:manage',
    'reports:read',
    'audit:read',
    'menu:read',
    'menu:manage',
    'menu:toggle_availability',
    'inventory:read',
    'inventory:manage'
  ],
  staff: [
    'tenant:read',
    'properties:read',
    'bookings:read',
    'bookings:manage',
    'guests:read',
    'guests:manage',
    'menu:read',
    'inventory:read'
  ],
  viewer: [
    'tenant:read',
    'properties:read',
    'bookings:read',
    'guests:read',
    'customers:read',
    'reports:read',
    'menu:read',
    'inventory:read'
  ],
  manager: [
    'tenant:read',
    'members:read',
    'staff:register',
    'guests:read',
    'guests:manage',
    'customers:read',
    'customers:manage',
    'menu:read',
    'tables:read',
    'tables:manage',
    'orders:read',
    'orders:create',
    'orders:update',
    'orders:cancel',
    'orders:open_item',
    'kot:read',
    'kot:create',
    'kot:update_status',
    'billing:read',
    'billing:checkout',
    'billing:settle',
    'payments:collect',
    'inventory:read',
    'inventory:manage'
  ],
  cashier: [
    'tenant:read',
    'guests:read',
    'guests:manage',
    'menu:read',
    'tables:read',
    'orders:read',
    'billing:read',
    'billing:checkout',
    'billing:settle',
    'payments:collect'
  ],
  waiter: [
    'tenant:read',
    'guests:read',
    'guests:manage',
    'menu:read',
    'tables:read',
    'orders:read',
    'orders:create',
    'orders:update',
    'orders:open_item',
    'kot:read',
    'kot:create'
  ],
  kitchen_staff: [
    'tenant:read',
    'menu:read',
    'kot:read',
    'kot:update_status'
  ],
  accountant: [
    'tenant:read',
    'billing:read'
  ]
};

export interface TenantMember {
  memberId: string;
  userId: string;
  email: string;
  fullName: string | null;
  role: string;
  isActive: boolean;
  createdAt: string;
}

export interface AddTenantMemberRequest {
  email: string;
  role: string;
}

export interface UpdateTenantMemberRequest {
  role?: string;
  isActive?: boolean;
}
