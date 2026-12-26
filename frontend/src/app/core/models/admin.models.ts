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
}
