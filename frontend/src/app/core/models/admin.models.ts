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
  ownerPassword?: string;
}
