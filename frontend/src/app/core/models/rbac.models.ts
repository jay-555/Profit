export type AppRole = 'owner' | 'admin' | 'staff' | 'viewer';

// Preview-only roles; excluded from AppRole and membership mutation requests.
export type ReservedRestaurantRole = 'manager' | 'cashier' | 'waiter' | 'kitchen_staff' | 'accountant';
export const RESERVED_RESTAURANT_ROLES: readonly { id: ReservedRestaurantRole; label: string }[] = [
  {id: 'manager', label: 'Manager'},
  {id: 'cashier', label: 'Cashier'},
  {id: 'waiter', label: 'Waiter'},
  {id: 'kitchen_staff', label: 'Kitchen Staff'},
  {id: 'accountant', label: 'Accountant'}
];

export type Permission =
  | 'tenant:read'
  | 'tenant:manage'
  | 'members:read'
  | 'members:manage'
  | 'properties:read'
  | 'properties:manage'
  | 'bookings:read'
  | 'bookings:manage'
  | 'guests:read'
  | 'guests:manage'
  | 'reports:read'
  | 'menu:read'
  | 'menu:manage'
  | 'menu:toggle_availability'
  | 'inventory:read'
  | 'inventory:manage';

export const ROLE_PERMISSIONS: Record<AppRole, readonly Permission[]> = {
  owner: [
    'tenant:read',
    'tenant:manage',
    'members:read',
    'members:manage',
    'properties:read',
    'properties:manage',
    'bookings:read',
    'bookings:manage',
    'guests:read',
    'guests:manage',
    'reports:read',
    'menu:read',
    'menu:manage',
    'menu:toggle_availability',
    'inventory:read',
    'inventory:manage'
  ],
  admin: [
    'tenant:read',
    'members:read',
    'members:manage',
    'properties:read',
    'properties:manage',
    'bookings:read',
    'bookings:manage',
    'guests:read',
    'guests:manage',
    'reports:read',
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
    'reports:read',
    'menu:read',
    'inventory:read'
  ]
};

export interface TenantMember {
  memberId: string;
  userId: string;
  email: string;
  fullName: string | null;
  role: AppRole;
  isActive: boolean;
  createdAt: string;
}

export interface AddTenantMemberRequest {
  email: string;
  role: AppRole;
}

export interface UpdateTenantMemberRequest {
  role?: AppRole;
  isActive?: boolean;
}
