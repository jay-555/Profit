export interface OutletClosure {
  closedOn: string;
  reason: string | null;
}

export type GstScheme = 'regular' | 'composition';
export type TaxMode = 'inclusive' | 'exclusive';

export interface RestaurantSetup {
  tradingName: string;
  legalName: string | null;
  pan: string | null;
  currency: string;
  timezone: string;
  city: string;
  state: string | null;
  pincode: string | null;
  address: string | null;
  phone: string | null;
  outletName: string;
  gstNumber: string | null;
  fssaiNumber: string | null;
  gstScheme: GstScheme;
  taxMode: TaxMode;
  invoicePrefix: string | null;
  openTime: string | null;
  closeTime: string | null;
  closures: OutletClosure[];
  isComplete: boolean;
  setupCompletedAt: string | null;
}

export interface SaveRestaurantSetup {
  tradingName: string;
  legalName: string | null;
  pan: string | null;
  currency: string;
  timezone: string;
  city: string;
  state: string | null;
  pincode: string | null;
  address: string | null;
  phone: string | null;
  outletName: string;
  gstNumber: string | null;
  fssaiNumber: string | null;
  gstScheme: GstScheme;
  taxMode: TaxMode;
  invoicePrefix: string | null;
  openTime: string | null;
  closeTime: string | null;
  closures: OutletClosure[];
}

export const defaultCurrency = 'INR';
export const defaultTimezone = 'Asia/Kolkata';

export interface SetupFormFields {
  tradingName: string;
  legalName: string;
  pan: string;
  currency: string;
  timezone: string;
  city: string;
  state: string;
  pincode: string;
  address: string;
  phone: string;
  outletName: string;
  gstNumber: string;
  fssaiNumber: string;
  gstScheme: GstScheme;
  taxMode: TaxMode;
  invoicePrefix: string;
  openTime: string;
  closeTime: string;
  closures: OutletClosure[];
}

/** Owners who have not finished setup land on /setup. Everyone else opens the desk. */
export function deskPathAfterSetup(role: string | undefined, setup: Pick<RestaurantSetup, 'isComplete'>): string {
  return role === 'owner' && !setup.isComplete ? '/setup' : '/';
}

export function hoursArePaired(openTime: string, closeTime: string): boolean {
  return (openTime.trim().length > 0) === (closeTime.trim().length > 0);
}

export function restaurantSetup(overrides: Partial<RestaurantSetup> = {}): RestaurantSetup {
  return {
    tradingName: 'Amber House',
    legalName: null,
    pan: null,
    currency: defaultCurrency,
    timezone: defaultTimezone,
    city: 'Jaipur',
    state: null,
    pincode: null,
    address: null,
    phone: null,
    outletName: 'Main hall',
    gstNumber: null,
    fssaiNumber: null,
    gstScheme: 'regular',
    taxMode: 'inclusive',
    invoicePrefix: null,
    openTime: null,
    closeTime: null,
    closures: [],
    isComplete: false,
    setupCompletedAt: null,
    ...overrides
  };
}

export function buildSaveRestaurantSetup(fields: SetupFormFields): SaveRestaurantSetup {
  const blank = (value: string) => {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  };

  return {
    tradingName: fields.tradingName.trim(),
    legalName: blank(fields.legalName),
    pan: blank(fields.pan)?.toUpperCase() ?? null,
    currency: (blank(fields.currency) ?? defaultCurrency).toUpperCase(),
    timezone: blank(fields.timezone) ?? defaultTimezone,
    city: fields.city.trim(),
    state: blank(fields.state),
    pincode: blank(fields.pincode),
    address: blank(fields.address),
    phone: blank(fields.phone),
    outletName: fields.outletName.trim(),
    gstNumber: blank(fields.gstNumber),
    fssaiNumber: blank(fields.fssaiNumber),
    gstScheme: fields.gstScheme,
    taxMode: fields.taxMode,
    invoicePrefix: blank(fields.invoicePrefix)?.toUpperCase() ?? null,
    openTime: blank(fields.openTime),
    closeTime: blank(fields.closeTime),
    closures: fields.closures.map((closure) => ({
      closedOn: closure.closedOn,
      reason: closure.reason
    }))
  };
}
