export type AppRole = 'owner' | 'admin' | 'staff' | 'viewer';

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
  | 'reports:read';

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
    'reports:read'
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
    'reports:read'
  ],
  staff: [
    'tenant:read',
    'properties:read',
    'bookings:read',
    'bookings:manage',
    'guests:read',
    'guests:manage'
  ],
  viewer: [
    'tenant:read',
    'properties:read',
    'bookings:read',
    'guests:read',
    'reports:read'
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
