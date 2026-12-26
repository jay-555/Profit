import { Injectable, signal, computed } from '@angular/core';
import { formatIn } from '../in-number';
import {
  Customer,
  HotelReservation,
  InventoryItem,
  LoyaltyCoupon,
  DEFAULT_KITCHEN_STATION,
  MenuItem,
  KotBatch,
  Order,
  OrderItem,
  OrderStatus,
  OrderType,
  Outlet,
  PaymentMethod,
  Printer,
  BillRounding,
  CapabilityId,
  CAPABILITY_IDS,
  FssaiStatus,
  SETUP_STEP_IDS,
  SetupProgress,
  SetupStepId,
  Room,
  RoomStatus,
  HousekeepingStatus,
  TableItem,
  TableStatus,
  Tenant,
} from '../models/hospitality.model';
import {
  INITIAL_COUPONS,
  INITIAL_CUSTOMERS,
  INITIAL_HOTEL_RESERVATIONS,
  INITIAL_INVENTORY,
  INITIAL_MENU_ITEMS,
  INITIAL_ORDERS,
  INITIAL_OUTLETS,
  INITIAL_ROOMS,
  INITIAL_TABLES,
  INITIAL_TENANTS,
} from './hospitality-data';
import { ToastService } from './toast.service';
import { RoleService } from './role.service';

/**
 * One row per tenant. Field names match a future business_profile table:
 * brand_name, legal_entity, gstin, gst_percent, service_charge_percent,
 * capabilities, fssai_status, fssai_number, rounding, bill_prefix, wizard_completed.
 * setupProgress is the child setup_progress table.
 */
export interface HouseProfile {
  brandName: string;
  legalEntity: string;
  gstin: string;
  gstPercent: number;
  serviceChargePercent: number;
  capabilities: CapabilityId[];
  fssaiStatus: FssaiStatus;
  fssaiNumber: string;
  setupProgress: SetupProgress;
  rounding: BillRounding;
  billPrefix: string;
  wizardCompleted: boolean;
}

export const DEMO_CAPABILITIES: CapabilityId[] = ['dine-in', 'takeaway-delivery', 'bar', 'rooms'];

function openSetupProgress(): SetupProgress {
  return SETUP_STEP_IDS.reduce((progress, step) => {
    progress[step] = 'open';
    return progress;
  }, {} as SetupProgress);
}

const DEFAULT_HOUSE_PROFILE: HouseProfile = {
  brandName: 'The Royal Amber Hospitality',
  legalEntity: 'Amber Heritage Dining Pvt Ltd',
  gstin: '08AAACH7489M1Z8',
  gstPercent: 5,
  serviceChargePercent: 5,
  capabilities: [...DEMO_CAPABILITIES],
  fssaiStatus: 'pending',
  fssaiNumber: '',
  setupProgress: openSetupProgress(),
  rounding: 'paise',
  billPrefix: 'HOS',
  wizardCompleted: false,
};

export interface PosCartItem {
  id: string; // unique cart entry key
  menuItem: MenuItem;
  quantity: number;
  selectedVariant?: string;
  selectedModifiers: string[];
  unitPrice: number;
  specialInstructions?: string;
}

@Injectable({
  providedIn: 'root',
})
export class HospitalityService {
  private readonly STORAGE_PREFIX = 'hospitalityos_v1_';

  // Navigation & Platform State
  readonly isSuperAdmin = signal<boolean>(false);
  readonly selectedOutletId = signal<string>('all');
  readonly selectedDateRange = signal<'today' | 'yesterday' | 'week' | 'month'>('today');
  readonly searchQuery = signal<string>('');

  // Core Collections
  readonly outlets = signal<Outlet[]>(this.loadOutlets());
  readonly printers = signal<Printer[]>(this.loadPrinters());
  private readonly demoResetHooks: Array<() => void> = [];
  private outletCap: () => number | null = () => 5;
  private seatCap: () => number | null = () => 20;
  private moduleGate: (moduleId: 'tables' | 'rooms') => 'enabled' | 'hidden' | 'locked' | 'role' = () => 'enabled';
  readonly orders = signal<Order[]>(this.loadFromStorage('orders', INITIAL_ORDERS));
  readonly menuItems = signal<MenuItem[]>(this.withStations(this.loadFromStorage('menu', INITIAL_MENU_ITEMS)));
  readonly tables = signal<TableItem[]>(this.loadFromStorage('tables', INITIAL_TABLES));
  readonly inventory = signal<InventoryItem[]>(this.loadFromStorage('inventory', INITIAL_INVENTORY));
  readonly customers = signal<Customer[]>(this.loadFromStorage('customers', INITIAL_CUSTOMERS));
  readonly coupons = signal<LoyaltyCoupon[]>(this.loadFromStorage('coupons', INITIAL_COUPONS));
  readonly rooms = signal<Room[]>(this.loadFromStorage('rooms', INITIAL_ROOMS));
  readonly reservations = signal<HotelReservation[]>(this.loadFromStorage('reservations', INITIAL_HOTEL_RESERVATIONS));
  readonly tenants = signal<Tenant[]>(this.loadFromStorage('tenants', INITIAL_TENANTS));
  readonly houseProfile = signal<HouseProfile>(this.loadHouseProfile());

  // POS State
  readonly cartItems = signal<PosCartItem[]>([]);
  readonly posOrderType = signal<OrderType>('dine-in');
  readonly posSelectedTable = signal<string>('T-01');
  readonly posCustomerName = signal<string>('');
  readonly posCustomerPhone = signal<string>('');
  readonly posAppliedCoupon = signal<LoyaltyCoupon | null>(null);
  readonly posApplyServiceCharge = signal<boolean>(true);
  readonly posPaymentMethod = signal<PaymentMethod>('upi');

  // Filtered computed signals based on active outlet
  readonly currentOutlet = computed(() => {
    const id = this.selectedOutletId();
    if (id === 'all') return null;
    return this.outlets().find((o) => o.id === id) || null;
  });

  readonly filteredOrders = computed(() => {
    const outletId = this.selectedOutletId();
    const query = this.searchQuery().toLowerCase().trim();
    return this.orders().filter((order) => {
      const matchOutlet = outletId === 'all' || order.outletId === outletId;
      if (!matchOutlet) return false;
      if (!query) return true;
      return (
        order.orderNumber.toLowerCase().includes(query) ||
        order.customerName.toLowerCase().includes(query) ||
        order.customerPhone.toLowerCase().includes(query) ||
        (order.tableNumber && order.tableNumber.toLowerCase().includes(query))
      );
    });
  });

  readonly filteredTables = computed(() => {
    return this.tables();
  });

  // KPI Metrics computed for Dashboard
  readonly kpiMetrics = computed(() => {
    const ordersList = this.filteredOrders();
    const validOrders = ordersList.filter((o) => o.status !== 'cancelled');
    const totalRev = validOrders.reduce((sum, o) => sum + o.total, 0);
    const totalOrdCount = validOrders.length;
    const aov = totalOrdCount > 0 ? Math.round(totalRev / totalOrdCount) : 0;

    const tablesList = this.tables();
    const occupiedTables = tablesList.filter((t) => t.status === 'occupied' || t.status === 'billing').length;
    const totalTables = tablesList.length;

    const customersList = this.customers();
    const newCustCount = customersList.filter((c) => c.segment === 'New').length;
    const repeatCustCount = customersList.filter((c) => c.segment === 'Regular' || c.segment === 'VIP').length;
    const repeatRate = customersList.length > 0 ? Math.round((repeatCustCount / customersList.length) * 100) : 42;

    return {
      totalRevenue: totalRev > 0 ? totalRev : 184500,
      totalOrders: totalOrdCount > 0 ? totalOrdCount : 248,
      avgOrderValue: aov > 0 ? aov : 743,
      occupiedTables,
      totalTables,
      newCustomers: newCustCount > 0 ? newCustCount : 36,
      repeatCustomerRate: repeatRate,
    };
  });

  // POS Dynamic Cart Calculations
  readonly cartSubtotal = computed(() => {
    return this.cartItems().reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  });

  readonly cartDiscount = computed(() => {
    const sub = this.cartSubtotal();
    const coupon = this.posAppliedCoupon();
    if (!coupon || sub < coupon.minSpend) return 0;
    if (coupon.discountType === 'percentage') {
      const calc = (sub * coupon.discountValue) / 100;
      return coupon.maxDiscount ? Math.min(calc, coupon.maxDiscount) : calc;
    }
    return coupon.discountValue;
  });

  readonly cartTax = computed(() => {
    const discounted = Math.max(0, this.cartSubtotal() - this.cartDiscount());
    return Math.round(discounted * (this.houseProfile().gstPercent / 100) * 100) / 100;
  });

  readonly cartServiceCharge = computed(() => {
    if (!this.posApplyServiceCharge() || this.posOrderType() !== 'dine-in') return 0;
    const discounted = Math.max(0, this.cartSubtotal() - this.cartDiscount());
    return Math.round(discounted * (this.houseProfile().serviceChargePercent / 100) * 100) / 100;
  });

  readonly cartTotal = computed(() => {
    const sub = this.cartSubtotal();
    const disc = this.cartDiscount();
    const tax = this.cartTax();
    const sc = this.cartServiceCharge();
    const raw = sub - disc + tax + sc;
    if (this.houseProfile().rounding === 'rupee') return Math.round(raw);
    return Math.round(raw * 100) / 100;
  });

  constructor(
    private toast: ToastService,
    private role: RoleService
  ) {
    this.isSuperAdmin.set(this.role.isPlatformAdmin());
    this.role.registerPlatformModeHook((active) => this.isSuperAdmin.set(active));
    this.role.registerSeatCap(() => this.staffSeatCap());
    this.role.registerWizardFlag(() => this.houseProfile().wizardCompleted);
  }

  // Helper for localStorage
  private withStations(items: MenuItem[]): MenuItem[] {
    const seeded = new Map(INITIAL_MENU_ITEMS.map((item) => [item.id, item.station]));
    return items.map((item) => ({ ...item, station: item.station || seeded.get(item.id) || DEFAULT_KITCHEN_STATION }));
  }

  private loadPrinters(): Printer[] {
    try {
      const data = localStorage.getItem(this.STORAGE_PREFIX + 'printers');
      if (!data) return [];
      const parsed = JSON.parse(data) as Printer[];
      return parsed
        .map((printer) => ({ id: printer.id, name: (printer.name || '').trim(), address: (printer.address || '').trim() }))
        .filter((printer) => printer.id && printer.name && printer.address);
    } catch (e) {
      console.warn('Failed to parse printers from localStorage', e);
      return [];
    }
  }

  private loadOutlets(): Outlet[] {
    try {
      const data = localStorage.getItem(this.STORAGE_PREFIX + 'outlets');
      if (data) return (JSON.parse(data) as Outlet[]).map((outlet) => this.normalizeOutlet(outlet));
    } catch (e) {
      console.warn('Failed to parse outlets from localStorage', e);
    }
    return INITIAL_OUTLETS.map((outlet) => this.normalizeOutlet(outlet));
  }

  private normalizeOutlet(outlet: Outlet): Outlet {
    const location = (outlet.location || outlet.address || '').trim();
    return {
      id: outlet.id,
      name: (outlet.name || '').trim(),
      location,
      address: (outlet.address || location).trim(),
      phone: (outlet.phone || '').trim(),
      opens: outlet.opens || '11:00',
      closes: outlet.closes || '23:00',
      timezone: outlet.timezone || 'Asia/Kolkata',
      tablesCount: Number(outlet.tablesCount) || 0,
      staffCount: Number(outlet.staffCount) || 0,
    };
  }

  private loadHouseProfile(): HouseProfile {
    return this.normalizeHouse(this.loadFromStorage<Partial<HouseProfile>>('house-profile', DEFAULT_HOUSE_PROFILE));
  }

  private normalizeHouse(raw: Partial<HouseProfile>): HouseProfile {
    const capabilities = this.reconcileCapabilities(raw.capabilities ?? DEFAULT_HOUSE_PROFILE.capabilities);
    const progress = openSetupProgress();
    for (const step of SETUP_STEP_IDS) {
      progress[step] = raw.setupProgress?.[step] === 'done' ? 'done' : 'open';
    }
    const rounding: BillRounding = raw.rounding === 'rupee' ? 'rupee' : 'paise';
    const fssaiStatus: FssaiStatus = raw.fssaiStatus === 'provided' ? 'provided' : 'pending';
    return {
      brandName: (raw.brandName || DEFAULT_HOUSE_PROFILE.brandName).trim(),
      legalEntity: (raw.legalEntity || DEFAULT_HOUSE_PROFILE.legalEntity).trim(),
      gstin: (raw.gstin || DEFAULT_HOUSE_PROFILE.gstin).trim(),
      gstPercent: Math.min(28, Math.max(0, Math.round(Number(raw.gstPercent ?? DEFAULT_HOUSE_PROFILE.gstPercent) || 0))),
      serviceChargePercent: Math.min(20, Math.max(0, Math.round(Number(raw.serviceChargePercent ?? DEFAULT_HOUSE_PROFILE.serviceChargePercent) || 0))),
      capabilities,
      fssaiStatus,
      fssaiNumber: (raw.fssaiNumber || '').trim(),
      setupProgress: progress,
      rounding,
      billPrefix: (raw.billPrefix || DEFAULT_HOUSE_PROFILE.billPrefix).trim().toUpperCase() || 'HOS',
      wizardCompleted: raw.wizardCompleted === true,
    };
  }

  /** Cloud kitchen turns off the dining room and the counter. Delivery can stay. */
  private reconcileCapabilities(ids: readonly string[]): CapabilityId[] {
    const known = ids.filter((id): id is CapabilityId => (CAPABILITY_IDS as readonly string[]).includes(id));
    const unique = [...new Set(known)];
    if (!unique.includes('cloud')) return unique;
    return unique.filter((id) => id !== 'dine-in' && id !== 'counter');
  }

  private loadFromStorage<T>(key: string, fallback: T): T {
    try {
      const data = localStorage.getItem(this.STORAGE_PREFIX + key);
      if (data) {
        return JSON.parse(data);
      }
    } catch (e) {
      console.warn('Failed to parse ' + key + ' from localStorage', e);
    }
    return fallback;
  }

  private saveToStorage<T>(key: string, data: T) {
    try {
      localStorage.setItem(this.STORAGE_PREFIX + key, JSON.stringify(data));
    } catch (e) {
      console.warn('Failed to save ' + key + ' to localStorage', e);
    }
  }

  // Outlet Switching
  setOutlet(outletId: string) {
    this.selectedOutletId.set(outletId);
    const outletName = outletId === 'all' ? 'All Outlets' : this.outlets().find((o) => o.id === outletId)?.name || outletId;
    this.toast.info('Outlet Changed', `Switched view to ${outletName}`);
  }

  setDateRange(range: 'today' | 'yesterday' | 'week' | 'month') {
    this.selectedDateRange.set(range);
  }

  toggleSuperAdmin() {
    if (!this.role.isPlatformAdmin()) {
      this.toast.error('Not permitted', 'Super Admin is a separate non-operator account (superadmin@hospitalityos.in).');
      return;
    }
    this.isSuperAdmin.update((v) => !v);
    const mode = this.isSuperAdmin() ? 'Super Admin Portal' : 'Tenant Preview Mode';
    this.toast.info('View Switched', `Now in ${mode}`);
  }

  applyPreviewHouseProfile(brandName: string, legalEntity: string) {
    if (!this.role.isPlatformAdmin()) return;
    const saved = this.normalizeHouse({
      ...this.houseProfile(),
      brandName: brandName.trim() || DEFAULT_HOUSE_PROFILE.brandName,
      legalEntity: legalEntity.trim() || DEFAULT_HOUSE_PROFILE.legalEntity,
    });
    this.houseProfile.set(saved);
    this.saveToStorage('house-profile', saved);
  }

  setTenantStatus(tenantId: string, status: Tenant['status']) {
    if (!this.role.isPlatformAdmin() || !this.isSuperAdmin()) {
      this.toast.error('Not permitted', 'Open the platform desk before changing a tenant.');
      return;
    }
    let name = '';
    this.tenants.update((list) => {
      const updated = list.map((tenant) => {
        if (tenant.id !== tenantId) return tenant;
        name = tenant.name;
        return { ...tenant, status };
      });
      this.saveToStorage('tenants', updated);
      return updated;
    });
    if (name) this.toast.info('Tenant Status Changed', `${name} is now ${status}`);
  }

  saveHouseProfile(next: Pick<HouseProfile, 'brandName' | 'legalEntity' | 'gstin' | 'gstPercent' | 'serviceChargePercent'> & Partial<HouseProfile>): boolean {
    if (!this.role.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can save outlet settings.');
      return false;
    }
    const current = this.houseProfile();
    const saved = this.normalizeHouse({
      ...current,
      brandName: next.brandName.trim() || DEFAULT_HOUSE_PROFILE.brandName,
      legalEntity: next.legalEntity.trim() || DEFAULT_HOUSE_PROFILE.legalEntity,
      gstin: next.gstin.trim() || DEFAULT_HOUSE_PROFILE.gstin,
      gstPercent: Math.min(28, Math.max(0, Math.round(Number(next.gstPercent) || 0))),
      serviceChargePercent: Math.min(20, Math.max(0, Math.round(Number(next.serviceChargePercent) || 0))),
      capabilities: next.capabilities ?? current.capabilities,
      fssaiStatus: next.fssaiStatus ?? current.fssaiStatus,
      fssaiNumber: next.fssaiNumber ?? current.fssaiNumber,
      setupProgress: next.setupProgress ?? current.setupProgress,
      rounding: next.rounding ?? current.rounding,
      billPrefix: next.billPrefix ?? current.billPrefix,
      wizardCompleted: next.wizardCompleted ?? current.wizardCompleted,
    });
    this.houseProfile.set(saved);
    this.saveToStorage('house-profile', saved);
    this.toast.success('Settings Saved', 'Business profile and tax parameters updated.');
    return true;
  }

  /** Setup and Settings write this same house profile. */
  saveBusinessProfile(patch: Partial<Pick<HouseProfile, 'capabilities' | 'fssaiStatus' | 'fssaiNumber' | 'setupProgress' | 'rounding' | 'billPrefix' | 'wizardCompleted' | 'brandName' | 'legalEntity' | 'gstin'>>): boolean {
    if (!this.role.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can change setup.');
      return false;
    }
    const current = this.houseProfile();
    const saved = this.normalizeHouse({
      ...current,
      ...patch,
      capabilities: patch.capabilities !== undefined ? this.reconcileCapabilities(patch.capabilities) : current.capabilities,
      setupProgress: patch.setupProgress ? { ...current.setupProgress, ...patch.setupProgress } : current.setupProgress,
      billPrefix: patch.billPrefix !== undefined ? patch.billPrefix.trim().toUpperCase() || current.billPrefix : current.billPrefix,
      fssaiNumber: patch.fssaiNumber !== undefined ? patch.fssaiNumber.trim() : current.fssaiNumber,
    });
    this.houseProfile.set(saved);
    this.saveToStorage('house-profile', saved);
    return true;
  }

  /** Marks the wizard finished and forces a new manager PIN. The demo tenant does not call this. */
  completeWizard(): boolean {
    if (!this.role.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can finish setup.');
      return false;
    }
    const saved = this.saveBusinessProfile({ wizardCompleted: true });
    if (!saved) return false;
    return this.role.requirePinChange();
  }

  markSetupStep(step: SetupStepId, status: 'open' | 'done' = 'done'): boolean {
    return this.saveBusinessProfile({ setupProgress: { ...this.houseProfile().setupProgress, [step]: status } });
  }

  registerDemoReset(hook: () => void) {
    this.demoResetHooks.push(hook);
  }

  registerOutletCap(reader: () => number | null) {
    this.outletCap = reader;
  }

  registerSeatCap(reader: () => number | null) {
    this.seatCap = reader;
  }

  staffSeatCap(): number | null {
    return this.seatCap();
  }

  registerModuleGate(reader: (moduleId: 'tables' | 'rooms') => 'enabled' | 'hidden' | 'locked' | 'role') {
    this.moduleGate = reader;
  }

  /** True when a write must stop. Hidden and locked modules keep their stored rows. */
  private keepStored(moduleId: 'tables' | 'rooms'): boolean {
    const access = this.moduleGate(moduleId);
    if (access === 'enabled') return false;
    if (access !== 'role') this.toast.error(access === 'locked' ? 'Locked' : 'Hidden', 'Stored records stay as they are.');
    return true;
  }

  saveOutlet(draft: { id?: string; name: string; address: string; phone: string; opens: string; closes: string; timezone: string }): boolean {
    if (!this.role.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can save an outlet.');
      return false;
    }
    const name = draft.name.trim();
    const address = draft.address.trim();
    if (!name || !address) {
      this.toast.error('Outlet needs a name and address', 'Add both before saving.');
      return false;
    }
    const existing = draft.id ? this.outlets().find((outlet) => outlet.id === draft.id) : undefined;
    if (!existing) {
      const cap = this.outletCap();
      if (cap !== null && this.outlets().length >= cap) {
        this.toast.error('Outlet limit reached', `This plan allows ${cap} ${cap === 1 ? 'outlet' : 'outlets'}. Nothing already saved was removed.`);
        return false;
      }
    }
    const next = this.normalizeOutlet({
      id: existing?.id || 'outlet-' + Date.now(),
      name,
      location: address,
      address,
      phone: draft.phone,
      opens: draft.opens,
      closes: draft.closes,
      timezone: draft.timezone || 'Asia/Kolkata',
      tablesCount: existing?.tablesCount ?? 0,
      staffCount: existing?.staffCount ?? 0,
    });
    const updated = existing ? this.outlets().map((outlet) => (outlet.id === existing.id ? next : outlet)) : [...this.outlets(), next];
    this.outlets.set(updated);
    this.saveToStorage('outlets', updated);
    this.toast.success('Outlet saved', `${next.name} is on the book.`);
    return true;
  }

  savePrinter(draft: { id?: string; name: string; address: string }): boolean {
    if (!this.role.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can save a printer.');
      return false;
    }
    const name = draft.name.trim();
    const address = draft.address.trim();
    if (!name || !address) {
      this.toast.error('Printer needs a name and address', 'Add both before saving.');
      return false;
    }
    const existing = draft.id ? this.printers().find((printer) => printer.id === draft.id) : undefined;
    const next: Printer = { id: existing?.id || 'printer-' + Date.now(), name, address };
    const updated = existing ? this.printers().map((printer) => (printer.id === existing.id ? next : printer)) : [...this.printers(), next];
    this.printers.set(updated);
    this.saveToStorage('printers', updated);
    this.toast.success('Printer saved', `${next.name} is on the book.`);
    return true;
  }

  // --- ORDER MANAGEMENT ACTIONS ---
  updateOrderStatus(orderId: string, newStatus: OrderStatus) {
    this.orders.update((list) => {
      const updated = list.map((order) => {
        if (order.id === orderId) {
          return {
            ...order,
            status: newStatus,
            batches: this.kotBatches(order).map((batch) => ({ ...batch, status: newStatus })),
          };
        }
        return order;
      });
      this.saveToStorage('orders', updated);
      return updated;
    });
    this.toast.success('Order Status Updated', `Order #${orderId} moved to ${newStatus.toUpperCase()}`);
  }

  bumpKotBatch(orderId: string, batchId: string, nextStatus: OrderStatus) {
    this.orders.update((list) => {
      const updated = list.map((order) => {
        if (order.id !== orderId) return order;
        const batches = this.kotBatches(order).map((batch) => (batch.id === batchId ? { ...batch, status: nextStatus } : batch));
        return { ...order, batches, status: this.leadStatus(batches), items: batches.flatMap((batch) => batch.items) };
      });
      this.saveToStorage('orders', updated);
      return updated;
    });
    this.toast.success('Order Status Updated', `KOT moved to ${nextStatus.toUpperCase()}`);
  }

  kotBatches(order: Order): KotBatch[] {
    if (order.batches?.length) return order.batches.map((batch) => ({ ...batch, items: [...batch.items] }));
    return [{ id: `${order.id}-kot`, status: order.status, items: [...order.items] }];
  }

  cancelOrder(orderId: string, reason?: string) {
    this.orders.update((list) => {
      const updated = list.map((order) => {
        if (order.id === orderId) {
          return { ...order, status: 'cancelled' as OrderStatus, notes: (order.notes ? order.notes + ' | ' : '') + 'Cancelled: ' + (reason || 'Customer requested') };
        }
        return order;
      });
      this.saveToStorage('orders', updated);
      return updated;
    });
    this.toast.warning('Order Cancelled', `Order #${orderId} has been cancelled.`);
  }

  createOrder(orderData: Partial<Order>): Order {
    const nextNum = Math.floor(2490 + Math.random() * 500);
    const newOrder: Order = {
      id: 'ord-' + Date.now(),
      orderNumber: `#HOS-${nextNum}`,
      type: orderData.type || 'dine-in',
      status: 'pending',
      items: orderData.items || [],
      outletId: orderData.outletId || (this.selectedOutletId() === 'all' ? 'jaipur-central' : this.selectedOutletId()),
      outletName: this.selectedOutletId() === 'all' ? 'Jaipur Central - MI Road' : this.currentOutlet()?.name || 'Jaipur Central',
      tableNumber: orderData.tableNumber,
      customerName: orderData.customerName || 'Walk-in Guest',
      customerPhone: orderData.customerPhone || '+91 98290 00000',
      subtotal: orderData.subtotal || 0,
      tax: orderData.tax || 0,
      discount: orderData.discount || 0,
      serviceCharge: orderData.serviceCharge || 0,
      total: orderData.total || 0,
      paymentMethod: orderData.paymentMethod || 'upi',
      paymentStatus: orderData.paymentStatus || 'paid',
      batches: [{ id: 'kot-' + Date.now(), status: 'pending', items: orderData.items || [] }],
      createdAt: 'Just now',
      prepTimeMinutes: orderData.prepTimeMinutes || 20,
      elapsedMinutes: 0,
      serverName: orderData.serverName || 'Lucky Jain',
      notes: orderData.notes,
    };

    this.orders.update((list) => {
      const updated = [newOrder, ...list];
      this.saveToStorage('orders', updated);
      return updated;
    });

    // If dine-in, mark table as occupied
    if (newOrder.type === 'dine-in' && newOrder.tableNumber) {
      this.updateTableStatus(newOrder.tableNumber, 'occupied', newOrder.id, newOrder.total);
    }

    this.toast.success('New Order Created', `${newOrder.orderNumber} for ₹${formatIn(newOrder.total, 0, 2)} placed successfully!`);
    return newOrder;
  }

  // --- POS CART ACTIONS ---
  addToCart(item: MenuItem, variantName?: string, modifiers: string[] = [], instructions?: string) {
    if (!item.isAvailable) {
      this.toast.error('86', `${item.name} is off the menu.`);
      return;
    }
    let unitPrice = item.price;
    if (variantName && item.variants) {
      const v = item.variants.find((vr) => vr.name === variantName);
      if (v) unitPrice = v.price;
    }
    // Add modifiers cost
    if (modifiers.length > 0 && item.modifiers) {
      item.modifiers.forEach((g) => {
        g.options.forEach((opt) => {
          if (modifiers.includes(opt.name)) {
            unitPrice += opt.price;
          }
        });
      });
    }

    const cartKey = `${item.id}-${variantName || 'default'}-${modifiers.sort().join('-')}`;

    this.cartItems.update((items) => {
      const existingIdx = items.findIndex((i) => i.id === cartKey);
      if (existingIdx > -1) {
        const next = [...items];
        next[existingIdx] = {
          ...next[existingIdx],
          quantity: next[existingIdx].quantity + 1,
        };
        return next;
      } else {
        return [
          ...items,
          {
            id: cartKey,
            menuItem: item,
            quantity: 1,
            selectedVariant: variantName,
            selectedModifiers: modifiers,
            unitPrice,
            specialInstructions: instructions,
          },
        ];
      }
    });

    this.toast.info('Item Added', `${item.name} added to current ticket`);
  }

  updateCartQuantity(cartItemId: string, change: number) {
    this.cartItems.update((items) => {
      return items
        .map((i) => {
          if (i.id === cartItemId) {
            const nextQty = i.quantity + change;
            return nextQty > 0 ? { ...i, quantity: nextQty } : null;
          }
          return i;
        })
        .filter(Boolean) as PosCartItem[];
    });
  }

  removeCartItem(cartItemId: string) {
    this.cartItems.update((items) => items.filter((i) => i.id !== cartItemId));
  }

  clearCart() {
    this.cartItems.set([]);
    this.posAppliedCoupon.set(null);
    this.posCustomerName.set('');
    this.posCustomerPhone.set('');
  }

  applyPosCoupon(couponCode: string): boolean {
    const found = this.coupons().find((c) => c.code.toUpperCase() === couponCode.trim().toUpperCase() && c.isActive);
    if (!found) {
      this.toast.error('Invalid Coupon', `Code "${couponCode}" is invalid or expired.`);
      return false;
    }
    if (this.cartSubtotal() < found.minSpend) {
      this.toast.warning('Minimum Spend Required', `Coupon requires min spend of ₹${formatIn(found.minSpend)}.`);
      return false;
    }
    this.posAppliedCoupon.set(found);
    this.toast.success('Coupon Applied', `Code "${found.code}" applied successfully!`);
    return true;
  }

  removePosCoupon() {
    this.posAppliedCoupon.set(null);
    this.toast.info('Coupon Removed', 'Coupon discount cleared.');
  }

  openOrderForTable(tableNumber: string): Order | undefined {
    return this.orders().find((order) => order.tableNumber === tableNumber && order.type === 'dine-in' && this.isOpenOrder(order));
  }

  sendKot(): Order | null {
    return this.commitCart();
  }

  requestBill(tableNumber?: string): boolean {
    if (!this.role.hasPermission('canTakeOrders')) {
      this.toast.error('Not permitted', 'This role cannot request a bill.');
      return false;
    }
    const table = tableNumber || this.posSelectedTable();
    const open = this.openOrderForTable(table);
    if (!open) {
      this.toast.error('No open ticket', `${table} has no running order to bill.`);
      return false;
    }
    this.updateTableStatus(table, 'billing', open.id, open.total);
    this.toast.success('Bill requested', `${table} is with the cashier.`);
    return true;
  }

  settleAndPrint(): Order | null {
    if (!this.role.hasPermission('canSettleBills')) {
      this.toast.error('Not permitted', 'Only a cashier or manager can settle a bill.');
      return null;
    }
    const table = this.posOrderType() === 'dine-in' ? this.posSelectedTable() : undefined;
    let order = table ? this.openOrderForTable(table) : undefined;
    if (this.cartItems().length > 0) {
      const sent = this.commitCart();
      if (sent) order = sent;
    }
    if (table) order = this.openOrderForTable(table) ?? order;
    if (!order) {
      this.toast.error('Nothing to settle', 'Send a KOT or add dishes before settling.');
      return null;
    }
    const method = this.posPaymentMethod();
    let settled = order;
    this.orders.update((list) => {
      const updated = list.map((entry) => {
        if (entry.id !== order.id) return entry;
        settled = { ...entry, status: 'completed', paymentStatus: 'paid', paymentMethod: method };
        return settled;
      });
      this.saveToStorage('orders', updated);
      return updated;
    });
    if (settled.tableNumber) {
      const stillOpen = this.orders().some((entry) => entry.tableNumber === settled.tableNumber && this.isOpenOrder(entry));
      if (!stillOpen) this.updateTableStatus(settled.tableNumber, 'available');
    }
    this.clearCart();
    this.toast.success('Bill settled', `${settled.orderNumber} collected via ${method.toUpperCase()}.`);
    return settled;
  }

  private commitCart(): Order | null {
    if (!this.role.hasPermission('canTakeOrders')) {
      this.toast.error('Not permitted', 'This role cannot send a KOT.');
      return null;
    }
    if (this.cartItems().length === 0) {
      this.toast.error('Cart empty', 'Add dishes before sending the KOT.');
      return null;
    }
    const table = this.posOrderType() === 'dine-in' ? this.posSelectedTable() : undefined;
    const existing = table ? this.openOrderForTable(table) : undefined;
    const lines = this.cartLines();
    if (existing) {
      const batches = this.kotBatches(existing);
      const firing = batches.find((batch) => batch.status === 'pending' || batch.status === 'accepted' || batch.status === 'preparing');
      if (firing) {
        firing.items = [...firing.items, ...lines];
      } else {
        batches.push({ id: 'kot-' + Date.now(), status: 'pending', items: lines });
      }
      const next: Order = {
        ...existing,
        batches,
        items: batches.flatMap((batch) => batch.items),
        subtotal: this.money(existing.subtotal + this.cartSubtotal()),
        tax: this.money(existing.tax + this.cartTax()),
        discount: this.money(existing.discount + this.cartDiscount()),
        serviceCharge: this.money(existing.serviceCharge + this.cartServiceCharge()),
        total: this.money(existing.total + this.cartTotal()),
        customerName: this.posCustomerName() || existing.customerName,
        customerPhone: this.posCustomerPhone() || existing.customerPhone,
        status: this.leadStatus(batches),
      };
      this.orders.update((list) => {
        const updated = list.map((order) => (order.id === existing.id ? next : order));
        this.saveToStorage('orders', updated);
        return updated;
      });
      if (table) this.updateTableStatus(table, 'occupied', next.id, next.total);
      this.clearCart();
      this.toast.success('KOT sent', `${next.orderNumber} updated on ${table}.`);
      return next;
    }
    const created = this.createOrder({
      type: this.posOrderType(),
      tableNumber: table,
      customerName: this.posCustomerName() || 'Guest Customer',
      customerPhone: this.posCustomerPhone() || '+91 98290 12345',
      items: lines,
      subtotal: this.cartSubtotal(),
      tax: this.cartTax(),
      discount: this.cartDiscount(),
      serviceCharge: this.cartServiceCharge(),
      total: this.cartTotal(),
      paymentMethod: this.posPaymentMethod(),
      paymentStatus: 'pending',
      serverName: this.role.currentUser().name,
    });
    this.clearCart();
    return created;
  }

  private cartLines(): OrderItem[] {
    return this.cartItems().map((item) => ({
      id: 'oi-' + Math.random().toString(36).substring(2, 7),
      menuItemId: item.menuItem.id,
      name: item.menuItem.name,
      quantity: item.quantity,
      price: item.unitPrice,
      variant: item.selectedVariant,
      modifiers: item.selectedModifiers,
      instructions: item.specialInstructions,
    }));
  }

  private leadStatus(batches: KotBatch[]): OrderStatus {
    const rank: Record<OrderStatus, number> = {
      pending: 0,
      accepted: 1,
      preparing: 2,
      ready: 3,
      served: 4,
      completed: 5,
      cancelled: 6,
    };
    return batches.reduce((lead, batch) => (rank[batch.status] < rank[lead] ? batch.status : lead), batches[0]?.status || 'pending');
  }

  private isOpenOrder(order: Order): boolean {
    return order.paymentStatus !== 'paid' && order.status !== 'cancelled' && order.status !== 'completed';
  }

  private money(value: number): number {
    return Math.round(value * 100) / 100;
  }

  // --- TABLE ACTIONS ---
  createTables(sectionName: string, count: number, seats = 4): boolean {
    if (!this.role.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can add tables.');
      return false;
    }
    if (this.keepStored('tables')) return false;
    const section = sectionName.trim();
    const howMany = Math.floor(Number(count));
    const capacity = Math.floor(Number(seats));
    if (!section || section.length > 40) {
      this.toast.error('Section needs a name', 'Use a short name for the section.');
      return false;
    }
    if (!Number.isFinite(howMany) || howMany < 1 || howMany > 40) {
      this.toast.error('Table count', 'Add between 1 and 40 tables.');
      return false;
    }
    if (!Number.isFinite(capacity) || capacity < 1 || capacity > 20) {
      this.toast.error('Seats', 'Each table needs between 1 and 20 seats.');
      return false;
    }
    const prefix = this.sectionPrefix(section);
    const used = new Set(this.tables().map((table) => table.tableNumber));
    let next = 1;
    const created: TableItem[] = [];
    for (let index = 0; index < howMany; index += 1) {
      while (used.has(`${prefix}-${String(next).padStart(2, '0')}`)) next += 1;
      const tableNumber = `${prefix}-${String(next).padStart(2, '0')}`;
      used.add(tableNumber);
      next += 1;
      created.push({
        id: `tbl-${Date.now()}-${index}`,
        tableNumber,
        capacity,
        zone: section,
        status: 'available',
      });
    }
    const updated = [...this.tables(), ...created];
    this.tables.set(updated);
    this.saveToStorage('tables', updated);
    this.toast.success('Tables added', `${created.length} in ${section}.`);
    return true;
  }

  private sectionPrefix(section: string): string {
    const known: Record<string, string> = {
      'ground floor': 'T',
      'rooftop terrace': 'R',
      'family lounge': 'F',
      courtyard: 'C',
    };
    const mapped = known[section.toLowerCase()];
    if (mapped) return mapped;
    const letters = section
      .split(/\s+/)
      .map((word) => word[0] || '')
      .join('')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 3);
    return letters || 'T';
  }

  updateTableStatus(tableNumberOrId: string, status: TableStatus, orderId?: string, amount?: number) {
    if (this.moduleGate('tables') !== 'enabled') return;
    this.tables.update((list) => {
      const updated = list.map((t) => {
        if (t.id === tableNumberOrId || t.tableNumber === tableNumberOrId) {
          return {
            ...t,
            status,
            currentOrderId: status === 'available' ? undefined : orderId || t.currentOrderId,
            currentAmount: status === 'available' ? undefined : amount !== undefined ? amount : t.currentAmount,
            occupiedSince: status === 'occupied' && !t.occupiedSince ? 'Just now' : status === 'available' ? undefined : t.occupiedSince,
            durationMinutes: status === 'available' ? undefined : t.durationMinutes || 5,
          };
        }
        return t;
      });
      this.saveToStorage('tables', updated);
      return updated;
    });
  }

  transferTable(sourceTableNumber: string, targetTableNumber: string) {
    if (this.keepStored('tables')) return;
    const source = this.tables().find((t) => t.tableNumber === sourceTableNumber);
    if (!source) return;

    this.tables.update((list) => {
      const updated = list.map((t) => {
        if (t.tableNumber === sourceTableNumber) {
          return { ...t, status: 'available' as TableStatus, currentOrderId: undefined, currentAmount: undefined, occupiedSince: undefined, durationMinutes: undefined, guestCount: undefined };
        }
        if (t.tableNumber === targetTableNumber) {
          return {
            ...t,
            status: 'occupied' as TableStatus,
            currentOrderId: source.currentOrderId,
            currentAmount: source.currentAmount,
            occupiedSince: source.occupiedSince,
            durationMinutes: source.durationMinutes,
            guestCount: source.guestCount,
            server: source.server,
          };
        }
        return t;
      });
      this.saveToStorage('tables', updated);
      return updated;
    });

    this.toast.success('Table Transferred', `Order transferred from ${sourceTableNumber} to ${targetTableNumber}.`);
  }

  // --- MENU ACTIONS ---
  toggleItemAvailability(itemId: string) {
    this.menuItems.update((list) => {
      const updated = list.map((item) => {
        if (item.id === itemId) {
          const next = !item.isAvailable;
          this.toast.info('Item Availability Updated', `${item.name} is now ${next ? 'Available' : 'Sold Out'}`);
          return { ...item, isAvailable: next };
        }
        return item;
      });
      this.saveToStorage('menu', updated);
      return updated;
    });
  }

  addMenuItem(itemData: Omit<MenuItem, 'id'>) {
    const newItem: MenuItem = {
      ...itemData,
      id: 'item-' + Date.now(),
    };
    this.menuItems.update((list) => {
      const updated = [newItem, ...list];
      this.saveToStorage('menu', updated);
      return updated;
    });
    this.toast.success('Menu Item Added', `${newItem.name} has been added to the catalog.`);
  }

  updateMenuItem(updatedItem: MenuItem) {
    this.menuItems.update((list) => {
      const updated = list.map((i) => (i.id === updatedItem.id ? updatedItem : i));
      this.saveToStorage('menu', updated);
      return updated;
    });
    this.toast.success('Menu Item Saved', `${updatedItem.name} updated successfully.`);
  }

  deleteMenuItem(itemId: string) {
    this.menuItems.update((list) => {
      const updated = list.filter((i) => i.id !== itemId);
      this.saveToStorage('menu', updated);
      return updated;
    });
    this.toast.warning('Item Removed', 'Menu item has been deleted.');
  }

  // --- INVENTORY ACTIONS ---
  adjustInventoryStock(itemId: string, adjustmentAmount: number, reason: string) {
    this.inventory.update((list) => {
      const updated = list.map((item) => {
        if (item.id === itemId) {
          const newStock = Math.max(0, Math.round((item.currentStock + adjustmentAmount) * 10) / 10);
          let newStatus: 'healthy' | 'low' | 'critical' = 'healthy';
          if (newStock <= item.minStock * 0.5) newStatus = 'critical';
          else if (newStock <= item.minStock) newStatus = 'low';

          return {
            ...item,
            currentStock: newStock,
            status: newStatus,
            lastRestocked: adjustmentAmount > 0 ? new Date().toISOString().split('T')[0] : item.lastRestocked,
          };
        }
        return item;
      });
      this.saveToStorage('inventory', updated);
      return updated;
    });
    this.toast.success('Stock Adjusted', `Stock adjusted by ${adjustmentAmount > 0 ? '+' : ''}${formatIn(adjustmentAmount, 0, 1)} (${reason}).`);
  }

  // --- HOTEL ACTIONS ---
  updateRoomStatus(roomId: string, status: RoomStatus, housekeeping?: HousekeepingStatus, quiet = false) {
    if (!this.role.hasPermission('canAccessHotelPms')) {
      this.toast.error('Not permitted', 'This role cannot change a room.');
      return;
    }
    if (this.keepStored('rooms')) return;
    this.rooms.update((list) => {
      const updated = list.map((rm) => {
        if (rm.id === roomId || rm.roomNumber === roomId) {
          return {
            ...rm,
            status,
            housekeeping: housekeeping || rm.housekeeping,
            currentGuest: status === 'available' ? undefined : rm.currentGuest,
          };
        }
        return rm;
      });
      this.saveToStorage('rooms', updated);
      return updated;
    });
    if (!quiet) this.toast.success('Room Updated', `Room status updated successfully.`);
  }

  checkInGuest(reservationId: string) {
    if (!this.role.hasPermission('canAccessHotelPms')) {
      this.toast.error('Not permitted', 'This role cannot check a guest in.');
      return;
    }
    if (this.keepStored('rooms')) return;
    this.reservations.update((list) => {
      const updated = list.map((res) => {
        if (res.id === reservationId) {
          this.updateRoomStatus(res.roomNumber, 'occupied', 'clean', true);
          this.rooms.update((rooms) => {
            const next = rooms.map((room) =>
              room.roomNumber === res.roomNumber
                ? {
                    ...room,
                    status: 'occupied' as RoomStatus,
                    housekeeping: 'clean' as HousekeepingStatus,
                    currentGuest: {
                      name: res.guestName,
                      phone: res.guestPhone,
                      checkIn: res.checkIn,
                      checkOut: res.checkOut,
                      folioAmount: room.currentGuest?.folioAmount ?? res.totalAmount,
                      adults: room.currentGuest?.adults ?? 1,
                    },
                  }
                : room
            );
            this.saveToStorage('rooms', next);
            return next;
          });
          return { ...res, status: 'checked-in' as const };
        }
        return res;
      });
      this.saveToStorage('reservations', updated);
      return updated;
    });
    this.toast.success('Guest Checked-In', 'Guest successfully checked-in and room marked occupied.');
  }

  checkOutGuest(reservationId: string) {
    if (!this.role.hasPermission('canAccessHotelPms')) {
      this.toast.error('Not permitted', 'This role cannot check a guest out.');
      return;
    }
    if (this.keepStored('rooms')) return;
    this.reservations.update((list) => {
      const updated = list.map((res) => {
        if (res.id === reservationId) {
          this.updateRoomStatus(res.roomNumber, 'available', 'dirty', true);
          return { ...res, status: 'checked-out' as const };
        }
        return res;
      });
      this.saveToStorage('reservations', updated);
      return updated;
    });
    this.toast.info('Guest Checked-Out', 'Guest checked-out. Room queued for housekeeping inspection.');
  }

  // --- CRM & COUPON ACTIONS ---
  addCustomer(customerData: Omit<Customer, 'id'>) {
    if (!this.role.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can add a guest.');
      return;
    }
    const newCust: Customer = {
      ...customerData,
      id: 'cust-' + Date.now(),
    };
    this.customers.update((list) => {
      const updated = [newCust, ...list];
      this.saveToStorage('customers', updated);
      return updated;
    });
    this.toast.success('Customer Added', `${newCust.name} added to CRM.`);
  }

  awardLoyaltyPoints(customerId: string, points: number) {
    if (!this.role.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can award points.');
      return;
    }
    const award = Math.max(0, Math.round(points));
    if (!award) return;
    this.customers.update((list) => {
      const updated = list.map((customer) => (customer.id === customerId ? { ...customer, loyaltyPoints: customer.loyaltyPoints + award } : customer));
      this.saveToStorage('customers', updated);
      return updated;
    });
    this.toast.success('Points awarded', `${formatIn(award)} points added to the guest ledger.`);
  }

  addCoupon(couponData: Omit<LoyaltyCoupon, 'id' | 'usageCount' | 'isActive'>) {
    if (!this.role.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can publish a coupon.');
      return;
    }
    const newCoupon: LoyaltyCoupon = {
      ...couponData,
      id: 'c-' + Date.now(),
      usageCount: 0,
      isActive: true,
    };
    this.coupons.update((list) => {
      const updated = [newCoupon, ...list];
      this.saveToStorage('coupons', updated);
      return updated;
    });
    this.toast.success('Coupon Created', `Coupon code ${newCoupon.code} is now active.`);
  }

  redeemCoupon(code: string): boolean {
    if (!this.role.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can redeem a code from the desk.');
      return false;
    }
    const match = code.trim().toUpperCase();
    const found = this.coupons().find((coupon) => coupon.code.toUpperCase() === match && coupon.isActive);
    if (!found) {
      this.toast.error('Invalid Coupon', `Code "${code}" is invalid or expired.`);
      return false;
    }
    this.coupons.update((list) => {
      const updated = list.map((coupon) => (coupon.id === found.id ? { ...coupon, usageCount: coupon.usageCount + 1 } : coupon));
      this.saveToStorage('coupons', updated);
      return updated;
    });
    this.toast.success('Coupon redeemed', `${found.code} recorded. The register still applies the same code at settlement.`);
    return true;
  }

  bookRoom(input: { guestName: string; guestPhone: string; guestEmail?: string; roomNumber: string; nights: number }): HotelReservation | null {
    if (!this.role.hasPermission('canAccessHotelPms')) {
      this.toast.error('Not permitted', 'This role cannot book a room.');
      return null;
    }
    if (this.keepStored('rooms')) return null;
    const room = this.rooms().find((entry) => entry.roomNumber === input.roomNumber && entry.status === 'available');
    if (!room || !input.guestName.trim()) {
      this.toast.error('Room unavailable', 'Choose an open room and a guest name.');
      return null;
    }
    const nights = Math.max(1, Math.round(input.nights) || 1);
    const checkIn = this.dayKey(new Date());
    const depart = new Date();
    depart.setDate(depart.getDate() + nights);
    const reservation: HotelReservation = {
      id: 'res-' + Date.now(),
      bookingNumber: '#RES-' + Math.floor(4500 + Math.random() * 400),
      guestName: input.guestName.trim(),
      guestPhone: input.guestPhone.trim() || '+91 98290 00000',
      guestEmail: input.guestEmail?.trim() || 'guest@stay.in',
      roomNumber: room.roomNumber,
      roomType: room.type,
      checkIn,
      checkOut: this.dayKey(depart),
      status: 'confirmed',
      totalAmount: room.pricePerNight * nights,
      paymentStatus: 'pending',
      nights,
    };
    this.reservations.update((list) => {
      const updated = [reservation, ...list];
      this.saveToStorage('reservations', updated);
      return updated;
    });
    this.rooms.update((list) => {
      const updated = list.map((entry) => (entry.id === room.id ? { ...entry, status: 'reserved' as RoomStatus } : entry));
      this.saveToStorage('rooms', updated);
      return updated;
    });
    this.toast.success('Room booked', `${reservation.bookingNumber} holds ${room.roomNumber} for ${nights} nights.`);
    return reservation;
  }

  checkInWalkIn(guestName: string, guestPhone: string, roomNumber: string, nights: number): boolean {
    if (!this.role.hasPermission('canAccessHotelPms')) {
      this.toast.error('Not permitted', 'This role cannot check a guest in.');
      return false;
    }
    if (this.keepStored('rooms')) return false;
    const room = this.rooms().find((entry) => entry.roomNumber === roomNumber);
    if (!room || (room.status !== 'available' && room.status !== 'reserved')) {
      this.toast.error('Room unavailable', 'That room is not ready for a walk-in.');
      return false;
    }
    const stay = Math.max(1, Math.round(nights) || 1);
    const checkIn = this.dayKey(new Date());
    const depart = new Date();
    depart.setDate(depart.getDate() + stay);
    const checkOut = this.dayKey(depart);
    this.rooms.update((list) => {
      const updated = list.map((entry) =>
        entry.id === room.id
          ? {
              ...entry,
              status: 'occupied' as RoomStatus,
              housekeeping: 'clean' as HousekeepingStatus,
              currentGuest: {
                name: guestName.trim() || 'Walk-in guest',
                phone: guestPhone.trim() || '+91 98290 00000',
                checkIn,
                checkOut,
                folioAmount: room.pricePerNight * stay,
                adults: 1,
              },
            }
          : entry
      );
      this.saveToStorage('rooms', updated);
      return updated;
    });
    const reservation: HotelReservation = {
      id: 'res-' + Date.now(),
      bookingNumber: '#RES-' + Math.floor(4500 + Math.random() * 400),
      guestName: guestName.trim() || 'Walk-in guest',
      guestPhone: guestPhone.trim() || '+91 98290 00000',
      guestEmail: 'walkin@stay.in',
      roomNumber: room.roomNumber,
      roomType: room.type,
      checkIn,
      checkOut,
      status: 'checked-in',
      totalAmount: room.pricePerNight * stay,
      paymentStatus: 'pending',
      nights: stay,
    };
    this.reservations.update((list) => {
      const updated = [reservation, ...list];
      this.saveToStorage('reservations', updated);
      return updated;
    });
    this.toast.success('Check-In Complete', `Guest ${reservation.guestName} checked into Room ${room.roomNumber}.`);
    return true;
  }

  addFolioCharge(roomNumber: string, amount: number) {
    if (!this.role.hasPermission('canAccessHotelPms')) {
      this.toast.error('Not permitted', 'This role cannot post a folio charge.');
      return;
    }
    if (this.keepStored('rooms')) return;
    const charge = Math.max(0, Math.round(amount));
    if (!charge) return;
    let posted = false;
    this.rooms.update((list) => {
      const updated = list.map((room) => {
        if (room.roomNumber !== roomNumber || !room.currentGuest) return room;
        posted = true;
        return { ...room, currentGuest: { ...room.currentGuest, folioAmount: room.currentGuest.folioAmount + charge } };
      });
      this.saveToStorage('rooms', updated);
      return updated;
    });
    if (!posted) {
      this.toast.error('No folio', 'Check the guest in before posting a charge.');
      return;
    }
    this.toast.success('Folio updated', `₹${formatIn(charge)} posted to room ${roomNumber}.`);
  }

  private dayKey(date: Date): string {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  }

  // --- RESET ALL DEMO DATA ---
  resetAllDemoData() {
    localStorage.clear();
    this.role.restoreDemoStaff();
    this.orders.set(INITIAL_ORDERS);
    this.menuItems.set(INITIAL_MENU_ITEMS);
    this.tables.set(INITIAL_TABLES);
    this.inventory.set(INITIAL_INVENTORY);
    this.customers.set(INITIAL_CUSTOMERS);
    this.coupons.set(INITIAL_COUPONS);
    this.rooms.set(INITIAL_ROOMS);
    this.reservations.set(INITIAL_HOTEL_RESERVATIONS);
    this.tenants.set(INITIAL_TENANTS);
    this.outlets.set(INITIAL_OUTLETS.map((outlet) => this.normalizeOutlet(outlet)));
    this.printers.set([]);
    const freshHouse = this.normalizeHouse({ ...DEFAULT_HOUSE_PROFILE, capabilities: [...DEMO_CAPABILITIES], setupProgress: openSetupProgress() });
    this.houseProfile.set(freshHouse);
    this.saveToStorage('house-profile', freshHouse);
    this.selectedOutletId.set('all');
    this.clearCart();
    this.demoResetHooks.forEach((hook) => hook());
    this.toast.success('Demo Data Reset', 'All database tables restored to pristine demonstration state.');
  }
}
