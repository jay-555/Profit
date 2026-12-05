export interface RestaurantSetup {
  tradingName: string;
  city: string;
  phone: string | null;
  outletName: string;
  gstNumber: string | null;
  fssaiNumber: string | null;
  isComplete: boolean;
  setupCompletedAt: string | null;
}

export interface SaveRestaurantSetup {
  tradingName: string;
  city: string;
  phone: string | null;
  outletName: string;
  gstNumber: string | null;
  fssaiNumber: string | null;
}

/** Owners who have not finished setup land on /setup. Everyone else opens the desk. */
export function deskPathAfterSetup(role: string | undefined, setup: Pick<RestaurantSetup, 'isComplete'>): string {
  return role === 'owner' && !setup.isComplete ? '/setup' : '/';
}
