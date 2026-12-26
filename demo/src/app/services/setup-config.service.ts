import { Injectable, computed, inject, signal } from '@angular/core';
import {
  BillingPaymentConfig,
  ChannelTimingRule,
  DayHours,
  DayOfWeek,
  FloorZoneConfig,
  HappyHourRule,
  KotRoutingRule,
  MenuDaypartSlot,
  OutletSetupBundle,
  ReservationPolicy,
  RestaurantFormatId,
  ScheduleOverride,
  ShiftDefinition,
  TableMergeGroup,
  TableTypeRule,
  TaxSlabRule,
  TokenQueueConfig,
} from '../models/setup-config.model';
import { CapabilityId, KITCHEN_STATIONS, SetupStepId } from '../models/hospitality.model';
import { HospitalityService } from './hospitality.service';
import { ToastService } from './toast.service';

export interface FormatPresetMeta {
  id: RestaurantFormatId;
  label: string;
  tagline: string;
  capabilities: CapabilityId[];
  tokenEnabled: boolean;
  serviceChargePercent: number;
}

export const FORMAT_PRESETS: FormatPresetMeta[] = [
  {
    id: 'fine-dine',
    label: 'Full-Service Dine-In',
    tagline: 'Multi-floor tables, reservations, course KOTs, service charge',
    capabilities: ['dine-in', 'takeaway-delivery'],
    tokenEnabled: false,
    serviceChargePercent: 5,
  },
  {
    id: 'cafe-qsr',
    label: 'Café & QSR Counter',
    tagline: 'Token queue, rapid counter billing, high-tea & breakfast slots',
    capabilities: ['dine-in', 'counter', 'takeaway-delivery'],
    tokenEnabled: true,
    serviceChargePercent: 0,
  },
  {
    id: 'cloud-kitchen',
    label: 'Cloud Kitchen',
    tagline: 'Delivery-only brands, aggregator auto-accept, zero floor tables',
    capabilities: ['cloud', 'takeaway-delivery'],
    tokenEnabled: true,
    serviceChargePercent: 0,
  },
  {
    id: 'bar-lounge',
    label: 'Bar & Rooftop Lounge',
    tagline: 'Bar counter seats, happy hours, late-night cutoff, liquor VAT',
    capabilities: ['dine-in', 'bar', 'takeaway-delivery'],
    tokenEnabled: false,
    serviceChargePercent: 10,
  },
  {
    id: 'food-court',
    label: 'Food Court Stall',
    tagline: 'Counter tokens, 1-tap UPI/cash settle, multi-station thermal pass',
    capabilities: ['counter', 'takeaway-delivery'],
    tokenEnabled: true,
    serviceChargePercent: 0,
  },
  {
    id: 'multi-chain',
    label: 'Hotel + Multi-Outlet Chain',
    tagline: 'Brand defaults with per-outlet overrides, room folios, all channels',
    capabilities: ['dine-in', 'takeaway-delivery', 'bar', 'rooms'],
    tokenEnabled: true,
    serviceChargePercent: 5,
  },
];

const DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function createDefaultWeeklyHours(weekendClose = '23:30'): DayHours[] {
  return DAYS.map((day) => {
    const isWeekend = day === 'Fri' || day === 'Sat' || day === 'Sun';
    return {
      day,
      isOpen: true,
      openTime: isWeekend ? '10:30' : '11:00',
      closeTime: isWeekend ? weekendClose : '23:00',
      kitchenCutoffTime: isWeekend ? '23:00' : '22:30',
      peakStart: '19:30',
      peakEnd: '22:00',
    };
  });
}

function createDefaultBundle(outletId: string, outletName: string, inheritsBrandDefaults: boolean): OutletSetupBundle {
  return {
    outletId,
    outletName,
    inheritsBrandDefaults,
    format: 'multi-chain',
    temporaryPauseOrders: false,
    pauseReason: '',
    zones: [
      { id: 'zn-ground', name: 'Ground Floor', floorLevel: 'Level 0', prefix: 'T', defaultType: 'dine-in', seatingCapacity: 32, smokingAllowed: false, serviceChargeOverride: null, active: true },
      { id: 'zn-rooftop', name: 'Rooftop Terrace', floorLevel: 'Level 3', prefix: 'R', defaultType: 'outdoor', seatingCapacity: 28, smokingAllowed: true, serviceChargeOverride: 10, active: true },
      { id: 'zn-family', name: 'Family Lounge', floorLevel: 'Level 1', prefix: 'F', defaultType: 'family', seatingCapacity: 30, smokingAllowed: false, serviceChargeOverride: null, active: true },
      { id: 'zn-courtyard', name: 'Courtyard', floorLevel: 'Garden', prefix: 'C', defaultType: 'vip', seatingCapacity: 20, smokingAllowed: false, serviceChargeOverride: null, active: true },
      { id: 'zn-bar', name: 'Amber Bar Counter', floorLevel: 'Level 3', prefix: 'B', defaultType: 'bar-counter', seatingCapacity: 12, smokingAllowed: true, serviceChargeOverride: 10, active: true },
      { id: 'zn-pdr', name: 'Royal Private Dining', floorLevel: 'Level 2', prefix: 'P', defaultType: 'private-room', seatingCapacity: 16, smokingAllowed: false, serviceChargeOverride: 10, active: true },
    ],
    mergeGroups: [
      { id: 'mg-1', name: 'Ground Banquet Pair', zone: 'Ground Floor', tableNumbers: ['T-02', 'T-03'], combinedCapacity: 8, allowSplitOrders: true },
      { id: 'mg-2', name: 'Family Celebration Long', zone: 'Family Lounge', tableNumbers: ['F-01', 'F-02'], combinedCapacity: 18, allowSplitOrders: true },
      { id: 'mg-3', name: 'Rooftop Sunset Deck', zone: 'Rooftop Terrace', tableNumbers: ['R-01', 'R-02', 'R-06'], combinedCapacity: 12, allowSplitOrders: false },
    ],
    tableTypeRules: [
      { type: 'dine-in', label: 'Standard Dine-In', minCovers: 1, maxCovers: 6, turnTargetMinutes: 50, minSpend: 0, reservable: true },
      { type: 'vip', label: 'VIP Heritage Booth', minCovers: 2, maxCovers: 6, turnTargetMinutes: 75, minSpend: 2500, reservable: true },
      { type: 'outdoor', label: 'Outdoor / Rooftop', minCovers: 2, maxCovers: 8, turnTargetMinutes: 65, minSpend: 0, reservable: true },
      { type: 'family', label: 'Family Section', minCovers: 4, maxCovers: 12, turnTargetMinutes: 75, minSpend: 0, reservable: true },
      { type: 'bar-counter', label: 'Bar Counter Stools', minCovers: 1, maxCovers: 2, turnTargetMinutes: 45, minSpend: 0, reservable: false },
      { type: 'private-room', label: 'Private Dining Room', minCovers: 6, maxCovers: 16, turnTargetMinutes: 120, minSpend: 12000, reservable: true },
    ],
    reservationPolicy: {
      enabled: true,
      holdGraceMinutes: 15,
      bufferBetweenTurnsMinutes: 15,
      maxAdvanceDays: 30,
      requireDepositAboveCovers: 6,
      depositPerGuest: 500,
      autoReleaseNoShow: true,
    },
    weeklyHours: createDefaultWeeklyHours(),
    channelTimings: [
      { channel: 'dine-in', label: 'Dine-In Floor Service', enabled: true, startTime: '11:00', endTime: '23:00', prepBufferMinutes: 15, note: 'Last seating 30 mins before close' },
      { channel: 'takeaway', label: 'Takeaway & Counter Pickup', enabled: true, startTime: '10:30', endTime: '23:15', prepBufferMinutes: 12, note: 'Token queue active at counter' },
      { channel: 'delivery', label: 'Direct & Aggregator Delivery', enabled: true, startTime: '11:00', endTime: '23:45', prepBufferMinutes: 20, note: 'Swiggy, Zomato & Direct Web' },
      { channel: 'kitchen', label: 'Hot Kitchen Pass', enabled: true, startTime: '10:30', endTime: '22:45', prepBufferMinutes: 18, note: 'KOT cutoff 15 mins prior to closing' },
    ],
    dayparts: [
      { id: 'dp-bf', name: 'Breakfast', startTime: '07:30', endTime: '11:00', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], activeCategories: ['beverages', 'starters'], enabled: true },
      { id: 'dp-ln', name: 'Lunch', startTime: '11:30', endTime: '15:30', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], activeCategories: ['starters', 'main-course', 'pizza', 'burgers', 'beverages', 'desserts'], enabled: true },
      { id: 'dp-ht', name: 'Evening High-Tea', startTime: '16:00', endTime: '18:30', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], activeCategories: ['starters', 'beverages', 'desserts'], enabled: true },
      { id: 'dp-dn', name: 'Dinner', startTime: '19:00', endTime: '23:00', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], activeCategories: ['starters', 'main-course', 'pizza', 'burgers', 'beverages', 'desserts'], enabled: true },
      { id: 'dp-lnight', name: 'Late Night', startTime: '23:00', endTime: '01:00', days: ['Fri', 'Sat'], activeCategories: ['burgers', 'pizza', 'beverages'], enabled: false },
    ],
    happyHours: [
      { id: 'hh-1', name: 'Sunset Rooftop Happy Hour', days: ['Mon', 'Tue', 'Wed', 'Thu'], startTime: '16:30', endTime: '19:30', discountPercent: 25, appliesTo: 'Beverages & Bar Mocktails', enabled: true },
      { id: 'hh-2', name: 'Late Lunch Corporate Combo', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], startTime: '14:30', endTime: '16:30', discountPercent: 15, appliesTo: 'Main Course & Thalis', enabled: true },
    ],
    overrides: [
      { id: 'ov-1', title: 'Jaipur Literature Fest Late Close', date: '2026-12-12', mode: 'modified-hours', openTime: '10:00', closeTime: '00:30', reason: 'Extended rooftop & delivery service', active: true },
      { id: 'ov-2', title: 'Holi Morning Maintenance', date: '2027-03-14', mode: 'closed', reason: 'Full property holiday closure until 5 PM', active: true },
    ],
    shifts: [
      { id: 'sh-morn', name: 'Morning', startTime: '07:30', endTime: '12:00', handoverGraceMinutes: 15, openingFloat: 3000, blindCashClose: true, varianceAlertLimit: 200, assignedRoles: ['manager', 'cashier', 'chef'], enabled: true },
      { id: 'sh-lunch', name: 'Lunch', startTime: '12:00', endTime: '16:30', handoverGraceMinutes: 15, openingFloat: 5000, blindCashClose: true, varianceAlertLimit: 250, assignedRoles: ['manager', 'cashier', 'chef', 'waiter'], enabled: true },
      { id: 'sh-eve', name: 'Evening', startTime: '16:30', endTime: '20:30', handoverGraceMinutes: 15, openingFloat: 5000, blindCashClose: true, varianceAlertLimit: 250, assignedRoles: ['manager', 'cashier', 'chef', 'waiter'], enabled: true },
      { id: 'sh-night', name: 'Night', startTime: '20:30', endTime: '00:30', handoverGraceMinutes: 20, openingFloat: 5000, blindCashClose: true, varianceAlertLimit: 300, assignedRoles: ['manager', 'cashier', 'chef', 'waiter'], enabled: true },
    ],
    taxSlabs: [
      { id: 'tax-5', name: 'Standard Restaurant GST', ratePercent: 5, cgstPercent: 2.5, sgstPercent: 2.5, appliesTo: 'Food & Non-Alc', inclusive: false, enabled: true },
      { id: 'tax-18', name: 'Heritage Hotel Dining GST', ratePercent: 18, cgstPercent: 9, sgstPercent: 9, appliesTo: 'Hotel Rooms', inclusive: false, enabled: false },
      { id: 'tax-bar', name: 'State Bar / Liquor VAT', ratePercent: 20, cgstPercent: 0, sgstPercent: 20, appliesTo: 'Liquor / Bar', inclusive: true, enabled: true },
    ],
    tokenQueue: {
      enabled: true,
      prefix: 'TK',
      startNumber: 101,
      resetCycle: 'daily',
      channels: ['takeaway', 'counter'],
      announceReadyOnScreen: true,
    },
    billing: {
      enabledTenders: { upi: true, card: true, cash: true, split: true, roomFolio: true, aggregatorWallet: true },
      packagingFeeType: 'flat',
      packagingFeeValue: 25,
      tipPresets: [5, 10, 15],
      autoAcceptAggregators: true,
      autoPrintBillOnSettle: true,
      allowPartialPayment: true,
      serviceChargeWaiverPinRequired: true,
    },
    kotRouting: KITCHEN_STATIONS.map((station, idx) => ({
      station,
      primaryPrinterId: idx === 4 ? 'prn-bar' : idx === 3 ? 'prn-cold' : 'prn-kitchen-main',
      backupPrinterId: 'prn-front',
      copies: 1,
      printOnBump: false,
      routeOnlineOrders: true,
    })),
  };
}

@Injectable({
  providedIn: 'root',
})
export class SetupConfigService {
  private readonly STORAGE_KEY = 'hospitalityos_v1_setup_bundles';
  private readonly hospitality = inject(HospitalityService);
  private readonly toast = inject(ToastService);

  readonly activeOutletScope = signal<string>('all');
  readonly bundles = signal<Record<string, OutletSetupBundle>>(this.loadBundles());

  readonly currentBundle = computed(() => {
    const scope = this.activeOutletScope();
    const map = this.bundles();
    if (map[scope]) return map[scope];
    return map['all'] || createDefaultBundle('all', 'Brand Default Template', false);
  });

  readonly setupCompletion = computed(() => {
    const progress = this.hospitality.houseProfile().setupProgress;
    const steps = Object.keys(progress) as SetupStepId[];
    const done = steps.filter((s) => progress[s] === 'done').length;
    return { done, total: steps.length, percent: Math.round((done / steps.length) * 100) };
  });

  constructor() {
    this.seedInitialPrintersIfEmpty();
    this.hospitality.registerDemoReset(() => {
      try {
        localStorage.removeItem(this.STORAGE_KEY);
      } catch {}
      this.bundles.set(this.buildInitialBundles());
      this.activeOutletScope.set('all');
      this.seedInitialPrintersIfEmpty();
    });
  }

  private seedInitialPrintersIfEmpty() {
    if (this.hospitality.printers().length > 0) return;
    const defaults = [
      { id: 'prn-front', name: 'Front Counter Thermal 80mm', address: '192.168.1.41:9100' },
      { id: 'prn-kitchen-main', name: 'Hot Kitchen KOT (Tandoor/Curry/Wok)', address: '192.168.1.42:9100' },
      { id: 'prn-bar', name: 'Rooftop Bar & Beverage Printer', address: '192.168.1.43:9100' },
      { id: 'prn-cold', name: 'Cold Pass & Dessert Printer', address: 'USB-COM3' },
    ];
    localStorage.setItem('hospitalityos_v1_printers', JSON.stringify(defaults));
    this.hospitality.printers.set(defaults);
  }

  private buildInitialBundles(): Record<string, OutletSetupBundle> {
    const result: Record<string, OutletSetupBundle> = {
      all: createDefaultBundle('all', 'Brand Default Template', false),
    };
    for (const outlet of this.hospitality.outlets()) {
      const b = createDefaultBundle(outlet.id, outlet.name, outlet.id !== 'jaipur-central');
      if (outlet.id === 'malviya-nagar') {
        b.format = 'cafe-qsr';
        b.weeklyHours = createDefaultWeeklyHours('22:30');
      }
      result[outlet.id] = b;
    }
    return result;
  }

  private loadBundles(): Record<string, OutletSetupBundle> {
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, OutletSetupBundle>;
        if (parsed && parsed['all']) return parsed;
      }
    } catch {}
    return this.buildInitialBundles();
  }

  private persist(next: Record<string, OutletSetupBundle>) {
    this.bundles.set(next);
    try {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }

  setOutletScope(outletId: string) {
    this.activeOutletScope.set(outletId);
    const map = this.bundles();
    if (!map[outletId]) {
      const outlet = this.hospitality.outlets().find((o) => o.id === outletId);
      const clone = structuredClone(map['all']);
      clone.outletId = outletId;
      clone.outletName = outlet?.name || outletId;
      clone.inheritsBrandDefaults = true;
      this.persist({ ...map, [outletId]: clone });
    }
  }

  updateCurrentBundle(mutator: (draft: OutletSetupBundle) => void, message?: string) {
    const scope = this.activeOutletScope();
    const map = this.bundles();
    const base = structuredClone(map[scope] || map['all']);
    mutator(base);
    if (scope !== 'all') base.inheritsBrandDefaults = false;
    this.persist({ ...map, [scope]: base });
    if (message) this.toast.success('Configuration Saved', message);
  }

  copyBrandDefaultsToCurrentOutlet() {
    const scope = this.activeOutletScope();
    if (scope === 'all') return;
    const map = this.bundles();
    const brand = structuredClone(map['all']);
    const outlet = this.hospitality.outlets().find((o) => o.id === scope);
    brand.outletId = scope;
    brand.outletName = outlet?.name || scope;
    brand.inheritsBrandDefaults = true;
    this.persist({ ...map, [scope]: brand });
    this.toast.info('Synced from Brand Defaults', `${brand.outletName} now inherits master brand rules.`);
  }

  applyFormatPreset(preset: FormatPresetMeta) {
    this.hospitality.saveBusinessProfile({
      capabilities: preset.capabilities,
    });
    this.hospitality.saveHouseProfile({
      ...this.hospitality.houseProfile(),
      serviceChargePercent: preset.serviceChargePercent,
    });
    this.updateCurrentBundle((bundle) => {
      bundle.format = preset.id;
      bundle.tokenQueue.enabled = preset.tokenEnabled;
      const dineChannel = bundle.channelTimings.find((c) => c.channel === 'dine-in');
      if (dineChannel) dineChannel.enabled = preset.capabilities.includes('dine-in');
    });
    this.hospitality.markSetupStep('business', 'done');
    this.toast.success('Format Preset Applied', `Configured for ${preset.label}.`);
  }

  toggleSetupStep(step: SetupStepId) {
    const current = this.hospitality.houseProfile().setupProgress[step];
    this.hospitality.markSetupStep(step, current === 'done' ? 'open' : 'done');
  }

  addZone(draft: Omit<FloorZoneConfig, 'id'>) {
    this.updateCurrentBundle((b) => {
      b.zones.push({ ...draft, id: 'zn-' + Date.now() });
    }, `Zone "${draft.name}" added.`);
    this.hospitality.markSetupStep('floor', 'done');
  }

  toggleZone(zoneId: string) {
    this.updateCurrentBundle((b) => {
      b.zones = b.zones.map((z) => (z.id === zoneId ? { ...z, active: !z.active } : z));
    }, 'Floor zone status updated.');
  }

  addMergeGroup(draft: Omit<TableMergeGroup, 'id'>) {
    this.updateCurrentBundle((b) => {
      b.mergeGroups.push({ ...draft, id: 'mg-' + Date.now() });
    }, `Merge group "${draft.name}" saved.`);
  }

  removeMergeGroup(id: string) {
    this.updateCurrentBundle((b) => {
      b.mergeGroups = b.mergeGroups.filter((m) => m.id !== id);
    }, 'Merge group removed.');
  }

  saveReservationPolicy(policy: ReservationPolicy) {
    this.updateCurrentBundle((b) => {
      b.reservationPolicy = { ...policy };
    }, 'Reservation & turn-time policy saved.');
  }

  saveTableTypeRules(rules: TableTypeRule[]) {
    this.updateCurrentBundle((b) => {
      b.tableTypeRules = rules.map((r) => ({ ...r }));
    }, 'Table type capacity & turn rules saved.');
  }

  saveWeeklyHours(hours: DayHours[], channels: ChannelTimingRule[]) {
    this.updateCurrentBundle((b) => {
      b.weeklyHours = hours.map((h) => ({ ...h }));
      b.channelTimings = channels.map((c) => ({ ...c }));
    }, 'Operating hours & channel windows saved.');
    this.hospitality.markSetupStep('outlet', 'done');
  }

  saveDaypartsAndHappyHours(dayparts: MenuDaypartSlot[], happyHours: HappyHourRule[]) {
    this.updateCurrentBundle((b) => {
      b.dayparts = dayparts.map((d) => ({ ...d, days: [...d.days], activeCategories: [...d.activeCategories] }));
      b.happyHours = happyHours.map((h) => ({ ...h, days: [...h.days] }));
    }, 'Menu dayparts & Happy Hour rules updated.');
    this.hospitality.markSetupStep('menu', 'done');
  }

  addScheduleOverride(override: Omit<ScheduleOverride, 'id'>) {
    this.updateCurrentBundle((b) => {
      b.overrides.unshift({ ...override, id: 'ov-' + Date.now() });
    }, `Schedule override "${override.title}" scheduled.`);
  }

  removeScheduleOverride(id: string) {
    this.updateCurrentBundle((b) => {
      b.overrides = b.overrides.filter((o) => o.id !== id);
    }, 'Schedule override removed.');
  }

  toggleTemporaryPause(paused: boolean, reason: string) {
    this.updateCurrentBundle((b) => {
      b.temporaryPauseOrders = paused;
      b.pauseReason = reason;
    }, paused ? 'Outlet temporarily paused for incoming orders.' : 'Outlet resumed live order acceptance.');
  }

  saveShifts(shifts: ShiftDefinition[]) {
    this.updateCurrentBundle((b) => {
      b.shifts = shifts.map((s) => ({ ...s, assignedRoles: [...s.assignedRoles] }));
    }, 'Shift schedules & cash register controls saved.');
  }

  saveTaxAndBilling(taxSlabs: TaxSlabRule[], tokenQueue: TokenQueueConfig, billing: BillingPaymentConfig) {
    this.updateCurrentBundle((b) => {
      b.taxSlabs = taxSlabs.map((t) => ({ ...t }));
      b.tokenQueue = { ...tokenQueue, channels: [...tokenQueue.channels] };
      b.billing = {
        ...billing,
        enabledTenders: { ...billing.enabledTenders },
        tipPresets: [...billing.tipPresets],
      };
    }, 'Taxes, order tokens & billing rules saved.');
    this.hospitality.markSetupStep('tax', 'done');
  }

  saveKotRouting(routing: KotRoutingRule[]) {
    this.updateCurrentBundle((b) => {
      b.kotRouting = routing.map((r) => ({ ...r }));
    }, 'Kitchen printer & KOT routing matrix updated.');
    this.hospitality.markSetupStep('printers', 'done');
  }
}
