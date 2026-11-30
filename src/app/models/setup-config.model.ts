export type SetupSectionId =
  | 'overview'
  | 'outlets'
  | 'tables'
  | 'timings'
  | 'shifts'
  | 'tax-billing'
  | 'printers-roles';

export type RestaurantFormatId =
  | 'fine-dine'
  | 'cafe-qsr'
  | 'cloud-kitchen'
  | 'bar-lounge'
  | 'food-court'
  | 'multi-chain';

export type TableTypeId =
  | 'dine-in'
  | 'vip'
  | 'outdoor'
  | 'family'
  | 'bar-counter'
  | 'private-room';

export interface FloorZoneConfig {
  id: string;
  name: string;
  floorLevel: string;
  prefix: string;
  defaultType: TableTypeId;
  seatingCapacity: number;
  smokingAllowed: boolean;
  serviceChargeOverride?: number | null;
  active: boolean;
}

export interface TableMergeGroup {
  id: string;
  name: string;
  zone: string;
  tableNumbers: string[];
  combinedCapacity: number;
  allowSplitOrders: boolean;
}

export interface TableTypeRule {
  type: TableTypeId;
  label: string;
  minCovers: number;
  maxCovers: number;
  turnTargetMinutes: number;
  minSpend: number;
  reservable: boolean;
}

export interface ReservationPolicy {
  enabled: boolean;
  holdGraceMinutes: number;
  bufferBetweenTurnsMinutes: number;
  maxAdvanceDays: number;
  requireDepositAboveCovers: number;
  depositPerGuest: number;
  autoReleaseNoShow: boolean;
}

export type DayOfWeek = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';

export interface DayHours {
  day: DayOfWeek;
  isOpen: boolean;
  openTime: string;
  closeTime: string;
  kitchenCutoffTime: string;
  peakStart: string;
  peakEnd: string;
}

export interface ChannelTimingRule {
  channel: 'dine-in' | 'takeaway' | 'delivery' | 'kitchen';
  label: string;
  enabled: boolean;
  startTime: string;
  endTime: string;
  prepBufferMinutes: number;
  note: string;
}

export interface MenuDaypartSlot {
  id: string;
  name: 'Breakfast' | 'Lunch' | 'Evening High-Tea' | 'Dinner' | 'Late Night';
  startTime: string;
  endTime: string;
  days: DayOfWeek[];
  activeCategories: string[];
  enabled: boolean;
}

export interface HappyHourRule {
  id: string;
  name: string;
  days: DayOfWeek[];
  startTime: string;
  endTime: string;
  discountPercent: number;
  appliesTo: string;
  enabled: boolean;
}

export interface ScheduleOverride {
  id: string;
  title: string;
  date: string;
  mode: 'closed' | 'modified-hours' | 'pause-delivery';
  openTime?: string;
  closeTime?: string;
  reason: string;
  active: boolean;
}

export interface ShiftDefinition {
  id: string;
  name: 'Morning' | 'Lunch' | 'Evening' | 'Night';
  startTime: string;
  endTime: string;
  handoverGraceMinutes: number;
  openingFloat: number;
  blindCashClose: boolean;
  varianceAlertLimit: number;
  assignedRoles: string[];
  enabled: boolean;
}

export interface TaxSlabRule {
  id: string;
  name: string;
  ratePercent: number;
  cgstPercent: number;
  sgstPercent: number;
  appliesTo: 'Food & Non-Alc' | 'Liquor / Bar' | 'Packaged Goods' | 'Hotel Rooms';
  inclusive: boolean;
  enabled: boolean;
}

export interface TokenQueueConfig {
  enabled: boolean;
  prefix: string;
  startNumber: number;
  resetCycle: 'daily' | 'per-shift' | 'manual';
  channels: ('takeaway' | 'delivery' | 'counter')[];
  announceReadyOnScreen: boolean;
}

export interface BillingPaymentConfig {
  enabledTenders: {
    upi: boolean;
    card: boolean;
    cash: boolean;
    split: boolean;
    roomFolio: boolean;
    aggregatorWallet: boolean;
  };
  packagingFeeType: 'none' | 'flat' | 'percent';
  packagingFeeValue: number;
  tipPresets: number[];
  autoAcceptAggregators: boolean;
  autoPrintBillOnSettle: boolean;
  allowPartialPayment: boolean;
  serviceChargeWaiverPinRequired: boolean;
}

export interface KotRoutingRule {
  station: string;
  primaryPrinterId: string;
  backupPrinterId: string;
  copies: number;
  printOnBump: boolean;
  routeOnlineOrders: boolean;
}

export interface OutletSetupBundle {
  outletId: string;
  outletName: string;
  inheritsBrandDefaults: boolean;
  format: RestaurantFormatId;
  temporaryPauseOrders: boolean;
  pauseReason: string;
  zones: FloorZoneConfig[];
  mergeGroups: TableMergeGroup[];
  tableTypeRules: TableTypeRule[];
  reservationPolicy: ReservationPolicy;
  weeklyHours: DayHours[];
  channelTimings: ChannelTimingRule[];
  dayparts: MenuDaypartSlot[];
  happyHours: HappyHourRule[];
  overrides: ScheduleOverride[];
  shifts: ShiftDefinition[];
  taxSlabs: TaxSlabRule[];
  tokenQueue: TokenQueueConfig;
  billing: BillingPaymentConfig;
  kotRouting: KotRoutingRule[];
}
