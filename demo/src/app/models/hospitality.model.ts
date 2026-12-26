export type OrderType = 'dine-in' | 'takeaway' | 'delivery' | 'parcel';

export type OrderStatus =
  | 'pending'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'served'
  | 'completed'
  | 'cancelled';

export type PaymentMethod = 'upi' | 'card' | 'cash' | 'split';
export type PaymentStatus = 'paid' | 'pending' | 'refunded';

export interface OrderItem {
  id: string;
  menuItemId: string;
  name: string;
  quantity: number;
  price: number;
  variant?: string;
  modifiers?: string[];
  instructions?: string;
}

export interface KotBatch {
  id: string;
  status: OrderStatus;
  items: OrderItem[];
}

export interface Order {
  id: string;
  orderNumber: string;
  type: OrderType;
  status: OrderStatus;
  items: OrderItem[];
  batches?: KotBatch[];
  outletId: string;
  outletName: string;
  tableNumber?: string;
  customerName: string;
  customerPhone: string;
  subtotal: number;
  tax: number;
  discount: number;
  serviceCharge: number;
  total: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  createdAt: string;
  prepTimeMinutes: number;
  elapsedMinutes?: number;
  serverName?: string;
  notes?: string;
}

export type MenuCategory =
  | 'all'
  | 'starters'
  | 'main-course'
  | 'pizza'
  | 'burgers'
  | 'beverages'
  | 'desserts';

export const KITCHEN_STATIONS = ['Tandoor', 'Wok', 'Curry', 'Cold', 'Bar'] as const;
export type KitchenStation = (typeof KITCHEN_STATIONS)[number];
export const DEFAULT_KITCHEN_STATION: KitchenStation = 'Curry';

export interface MenuModifierOption {
  name: string;
  price: number;
}

export interface MenuModifierGroup {
  name: string;
  options: MenuModifierOption[];
}

export interface MenuItemVariant {
  name: string;
  price: number;
}

export interface MenuItem {
  id: string;
  name: string;
  category: MenuCategory;
  station: KitchenStation;
  price: number;
  costPrice: number;
  description: string;
  isVeg: boolean;
  isBestseller?: boolean;
  isAvailable: boolean;
  image: string;
  preparationTime: number; // in mins
  outletsAvailable: string[];
  variants?: MenuItemVariant[];
  modifiers?: MenuModifierGroup[];
}

export type TableStatus = 'available' | 'occupied' | 'reserved' | 'billing';

export interface TableItem {
  id: string;
  tableNumber: string;
  capacity: number;
  zone: string;
  status: TableStatus;
  currentOrderId?: string;
  currentAmount?: number;
  occupiedSince?: string;
  durationMinutes?: number;
  guestCount?: number;
  server?: string;
  reservedFor?: {
    guestName: string;
    phone: string;
    time: string;
    partySize: number;
  };
}

export interface InventoryItem {
  id: string;
  name: string;
  category: 'Dairy' | 'Vegetables' | 'Grains & Flour' | 'Oils & Condiments' | 'Spices' | 'Beverages';
  currentStock: number;
  minStock: number;
  unit: 'kg' | 'L' | 'bags' | 'units' | 'crates';
  unitCost: number;
  supplierName: string;
  lastRestocked: string;
  status: 'healthy' | 'low' | 'critical';
  wastageThisMonth: number;
}

export type CustomerSegment = 'VIP' | 'Regular' | 'New' | 'At Risk';
export type LoyaltyTier = 'Silver' | 'Gold' | 'Platinum';

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string;
  segment: CustomerSegment;
  tier: LoyaltyTier;
  totalVisits: number;
  totalSpent: number;
  loyaltyPoints: number;
  lastVisitDate: string;
  favoriteItems: string[];
  notes: string;
  avatar?: string;
}

export interface LoyaltyCoupon {
  id: string;
  code: string;
  description: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  minSpend: number;
  maxDiscount?: number;
  validUntil: string;
  usageCount: number;
  isActive: boolean;
}

export type RoomStatus = 'available' | 'occupied' | 'reserved' | 'maintenance';
export type HousekeepingStatus = 'clean' | 'dirty' | 'inspecting' | 'in-progress';
export type RoomType = 'Deluxe' | 'Executive Suite' | 'Royal Heritage' | 'Presidential Villa';

export interface Room {
  id: string;
  roomNumber: string;
  type: RoomType;
  floor: number;
  pricePerNight: number;
  status: RoomStatus;
  housekeeping: HousekeepingStatus;
  amenities: string[];
  currentGuest?: {
    name: string;
    phone: string;
    checkIn: string;
    checkOut: string;
    folioAmount: number;
    adults: number;
  };
}

export interface Reservation {
  id: string;
  bookingNumber: string;
  guestName: string;
  guestPhone: string;
  guestEmail: string;
  roomNumber: string;
  roomType: RoomType;
  checkIn: string;
  checkOut: string;
  status: 'confirmed' | 'checked-in' | 'checked-out' | 'cancelled';
  totalAmount: number;
  paymentStatus: 'paid' | 'partial' | 'pending';
  nights: number;
}

export type HotelReservation = Reservation;

export const CAPABILITY_IDS = ['dine-in', 'counter', 'takeaway-delivery', 'bar', 'rooms', 'cloud'] as const;
export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export const SETUP_STEP_IDS = ['business', 'outlet', 'floor', 'tax', 'menu', 'printers', 'staff', 'review'] as const;
export type SetupStepId = (typeof SETUP_STEP_IDS)[number];
export type SetupStepStatus = 'open' | 'done';

/** One row per step. Maps to setup_progress (tenant_id, step_id, status). */
export type SetupProgress = Record<SetupStepId, SetupStepStatus>;

export type FssaiStatus = 'provided' | 'pending';
/** paise keeps the current bill maths. rupee is the later whole-rupee option. */
export type BillRounding = 'paise' | 'rupee';

/** One row per outlet. Maps to outlets (address, phone, opens, closes, timezone). */
export interface Outlet {
  id: string;
  name: string;
  location: string;
  address: string;
  phone: string;
  opens: string;
  closes: string;
  timezone: string;
  tablesCount: number;
  staffCount: number;
}

/** One row per printer. Maps to printers (name, address). */
export interface Printer {
  id: string;
  name: string;
  address: string;
}

export interface Tenant {
  id: string;
  name: string;
  slug?: string;
  legalEntity: string;
  city?: string;
  format?: string;
  plan: 'Starter' | 'Growth' | 'Enterprise';
  status: 'Active' | 'Trial' | 'Suspended';
  outletsCount: number;
  activeUsers: number;
  mrr: number;
  joinedDate: string;
  trialEndsAt?: string;
  suspendedReason?: string;
  contactEmail: string;
  primaryAdminName?: string;
  primaryAdminPhone?: string;
  outletQuotaOverride?: number | null;
  seatQuotaOverride?: number | null;
  kycStatus?: 'Verified' | 'Pending' | 'Needs Review';
}

export interface PlatformPlanConfig {
  id: 'Starter' | 'Growth' | 'Enterprise';
  monthlyPrice: number;
  outletsCap: number | null;
  staffSeatsCap: number | null;
  monthlyOrdersCap: number | null;
  tagline: string;
}

export interface PlatformAnnouncement {
  enabled: boolean;
  title: string;
  message: string;
  severity: 'info' | 'warning';
}

export interface TenantInvoice {
  id: string;
  tenantId: string;
  invoiceNumber: string;
  plan: 'Starter' | 'Growth' | 'Enterprise';
  amount: number;
  status: 'Paid' | 'Pending';
  issuedDate: string;
}

export interface TenantAdmin {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  phone: string;
  title: string;
  pin: string;
  active: boolean;
  isPrimary: boolean;
  createdAt: string;
}

export interface PlatformAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  source: string;
  category?: 'Provisioning' | 'Billing & Plans' | 'Admin Security' | 'Support' | 'Platform';
}

export type PlatformOpsRole = 'Super Admin' | 'Onboarding Ops' | 'Billing Ops' | 'Support Ops';

export interface PlatformOperator {
  id: string;
  name: string;
  email: string;
  role: PlatformOpsRole;
  title: string;
  active: boolean;
  createdAt: string;
}

export interface PlatformTicket {
  id: string;
  tenantId: string;
  subject: string;
  category: 'Hardware' | 'Billing' | 'KYC & Setup' | 'Upgrade';
  priority: 'High' | 'Normal';
  status: 'Open' | 'In Progress' | 'Resolved';
  createdAt: string;
  assignee: string;
}

export interface TenantOutlet {
  id: string;
  tenantId: string;
  name: string;
  city: string;
  code: string;
  status: 'Online' | 'Maintenance' | 'Suspended';
  posTerminals: number;
  swiggyZomatoSync: boolean;
  lastHeartbeat: string;
}

export interface TenantIntegration {
  tenantId: string;
  publicKey: string;
  webhookUrl: string;
  webhookEnabled: boolean;
  aggregatorStatus: 'Synced' | 'Degraded' | 'Paused';
  lastPosPing: string;
}

export interface FeatureEntitlement {
  id: string;
  name: string;
  module: 'Restaurant' | 'Hotel' | 'CRM' | 'Platform';
  description: string;
  starter: boolean;
  growth: boolean;
  enterprise: boolean;
  tenantOverrides?: Record<string, boolean>; // tenantId -> enabled
}

export type UserRole = 'superadmin' | 'manager' | 'cashier' | 'chef' | 'waiter';

export interface StaffPermissions {
  canTakeOrders: boolean;
  canSettleBills: boolean;
  canApplyDiscounts: boolean;
  canCancelOrders: boolean;
  canViewKitchen: boolean;
  canToggle86Menu: boolean;
  canEditMenuPrices: boolean;
  canAdjustInventory: boolean;
  canViewReports: boolean;
  canManageSettings: boolean;
  canAccessHotelPms: boolean;
}

export interface StaffUser {
  id: string;
  name: string;
  role: UserRole;
  title: string;
  /** The only place a PIN is stored. Hash this server-side when a backend exists. */
  pin: string;
  avatarText: string;
  outletId: string;
  outletName: string;
  description: string;
  allowedRoutes: string[];
  permissions: StaffPermissions;
  active: boolean;
  pinChangeRequired: boolean;
  isPlatformAdmin?: boolean;
}

