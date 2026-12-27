export interface RestaurantSummary {
  tenantId: string;
  name: string;
  slug: string;
  isActive: boolean;
  activeMemberCount: number;
  createdAt: string;
}

export interface RegisterRestaurantRequest {
  name: string;
  slug: string;
  ownerEmail: string;
  ownerName?: string;
  ownerPassword?: string;
}

export interface RegisteredAdmin {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  createdAt: string;
  /** Null until the server that sends each admin's access is deployed. */
  permissions?: string[] | null;
}

export interface AdminAccessChange {
  at: string;
  changedBy: string | null;
  turnedOn: string[];
  turnedOff: string[];
  reason: string | null;
}

export interface AdminAccess {
  admin: RegisteredAdmin;
  onlyActiveOwner: boolean;
  history: AdminAccessChange[];
}
