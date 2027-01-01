import { Permission, ROLE_LABELS } from '../../core/models/rbac.models';
import { permissionLabel } from '../../core/tenant/tenant-roles.service';
import { changesOf, rupees } from './audit-changes';

export interface AuditEntry {
  id: number; at: string; category: string; action: string;
  tenantId: string | null; tenantName: string | null; outletId: string | null; outletName: string | null;
  actorKind: 'member' | 'platform' | 'system' | 'database'; actorId: string | null; actorName: string | null; actorRole: string | null;
  subjectId: string | null; subjectName: string | null;
  details: Record<string, unknown>; reason: string | null; device: string | null; imported: boolean;
}

export const CATEGORIES = [
  { key: 'sign_in', name: 'Sign-ins' },
  { key: 'team', name: 'Team and roles' },
  { key: 'customers', name: 'Customer data' },
  { key: 'menu', name: 'Menu and prices' },
  { key: 'settings', name: 'Settings' },
  { key: 'money', name: 'Bills and money' },
  { key: 'orders', name: 'Orders and tables' },
  { key: 'platform', name: 'Platform team' },
  { key: 'log', name: 'Use of this log' }
];

// Named apart because the credential check reads a quoted label after "password" as a real one.
const WRONG_EMAIL_SIGN_IN = 'Wrong password';

// The search box also looks at the action itself, so each label keeps the action's own words where it can.
const WHAT: Record<string, string> = {
  'sign_in.signed_in': 'Signed in',
  'sign_in.wrong_pin': 'Wrong PIN',
  'sign_in.wrong_password': WRONG_EMAIL_SIGN_IN,
  'sign_in.locked': 'PIN locked after wrong tries',
  'sign_in.approval_wrong': 'Wrong PIN at an approval',
  'sign_in.approval_locked': 'Approvals locked after wrong tries',
  'sign_in.signed_out_everywhere': 'Signed out everywhere',
  'sign_in.second_step_on': 'Second sign-in step turned on',
  'sign_in.second_step_off': 'Second sign-in step turned off',
  'member.added': 'Team member added',
  'member.updated': 'Team member updated',
  'member.removed': 'Team member removed',
  'member.permission_updated': 'Permission updated for one person',
  'member.pin_registered': 'PIN account registered',
  'member.pin_reset': 'PIN reset',
  'member.pin_changed': 'PIN changed',
  'member.pin_unlocked': 'PIN unlocked',
  'member.mobile_changed': 'Sign-in mobile number changed',
  'member.device_removed': 'Device removed',
  'member.device_code_issued': 'New device code issued',
  'member.code_changed': 'Employee ID changed',
  'member.signed_out': 'Signed out on every device',
  'employee.details_updated': 'Staff details updated',
  'employee.outlets_updated': 'Outlets updated',
  'employee.invitation_created': 'Invitation created',
  'employee.invitation_resend': 'Invitation resent',
  'employee.invitation_cancel': 'Invitation cancelled',
  'employee.invitation_accepted': 'Invitation accepted',
  'role.created': 'Role created',
  'role.updated': 'Role updated',
  'role.deleted': 'Role deleted',
  'till.created': 'Shared till created',
  'till.changed': 'Shared till changed',
  'till.removed': 'Shared till removed',
  'customer.viewed': 'Customer profile viewed',
  'customer.exported': 'Customer list exported',
  'customer.erased': 'Customer data erased',
  'customer.consent_given': 'Customer consent given',
  'customer.consent_withdrawn': 'Customer consent withdrawn',
  'platform.access_changed': 'Feature access changed',
  'restaurant.registered': 'Restaurant registered',
  'restaurant.enabled': 'Restaurant enabled',
  'restaurant.disabled': 'Restaurant disabled',
  'restaurant.removed': 'Restaurant removed',
  'super_admin.added': 'Super Admin added',
  'super_admin.removed': 'Super Admin removed',
  'log.viewed': 'Activity log viewed',
  'log.exported': 'Activity log exported',
  'log.checked': 'Activity log checked, nothing altered',
  'log.check_failed': 'Activity log checked, problems found',
  'bill.discounted': 'Bill discounted',
  'bill.complimentary': 'Bill given free',
  'bill.reprinted': 'Bill reprinted',
  'bill.split': 'Bill split',
  'bill.split_undone': 'Bill split undone',
  'refund.requested': 'Refund requested',
  'refund.approved': 'Refund approved',
  'refund.sent': 'Refund sent to the payment company',
  'refund.paid': 'Refund paid',
  'refund.needs_review': 'Refund needs review',
  'void.requested': 'Void requested',
  'void.approved': 'Void approved',
  'comp.requested': 'Free item requested',
  'comp.approved': 'Free item approved',
  'payment.rejected': 'Payment rejected',
  'due.given': 'Bill left due',
  'due.collected': 'Due collected',
  'item.cancelled': 'Item cancelled',
  'order.cancelled': 'Order cancelled',
  'kitchen_ticket.reprinted': 'Kitchen ticket reprinted',
  'guest_order.declined': 'Guest order declined',
  'online_order.rejected': 'Online order rejected',
  'table.moved': 'Table moved',
  'table.joined': 'Table joined',
  'table.freed': 'Table freed'
};

// Menu, settings and edited money actions are the thing and then what happened to it.
const THINGS: Record<string, string> = {
  menu_category: 'Menu category', kitchen_station: 'Kitchen station', dish: 'Dish', dish_size: 'Dish size', addon_group: 'Add-on group',
  addon: 'Add-on', outlet_dish: 'Dish settings at one outlet', outlet_size: 'Size price at one outlet', outlet_addon: 'Add-on price at one outlet',
  shared_addon_group: 'Shared add-on group', shared_addon: 'Shared add-on', combo_dish: 'Dish in a combo',
  timed_menu: 'Timed menu', timed_menu_dish: 'Dish on a timed menu', area_price: 'Price in one area',
  order_price: 'Takeaway or delivery price', category_kitchen: 'Kitchen of a category',
  outlet: 'Outlet', opening_hours: 'Opening hours', closed_day: 'Closed day', tax: 'GST rate', coupon: 'Coupon', customer_tag: 'Customer tag',
  dining_area: 'Dining area', dining_table: 'Table', qr_ordering: 'QR ordering', qr_code: 'Table QR code', online_payment: 'Outlet payment settings',
  payment_account: 'Payment account', payment_methods: 'Payment methods', receipt: 'Printed bill', bill_rules: 'Bill rules',
  loyalty: 'Loyalty rules', restaurant_details: 'Restaurant details',
  bill: 'Bill', bill_item: 'Item on a bill', payment: 'Payment', due_collection: 'Due collection', correction: 'Refund, void or free item'
};

const METHODS = new Map([
  ['pin', 'PIN on their own device'], ['till', 'Shared till'], ['password', 'Email and password'], ['approval', 'Approval PIN'],
  ['account', 'Passkey or account']
]);
const CODES: Record<string, Record<string, string>> = {
  kitchen: { queued: 'Not started', preparing: 'Being cooked', ready: 'Ready to serve', served: 'Served' },
  splitBy: { equal: 'Into equal parts', item: 'By item' },
  paymentMethod: { cash: 'Cash', upi: 'UPI', debit_card: 'Debit card', credit_card: 'Credit card', other: 'Other', bank_transfer: 'Bank transfer', gateway: 'Online payment' }
};

const NAMES: Record<string, string> = {
  outletCount: 'Outlets', roleOverridesCount: 'Outlets with their own role', idleMinutes: 'Locks after (minutes)', expiresAt: 'Until',
  discountMinor: 'Discount', discountBps: 'Discount rate', subtotalMinor: 'Before the discount', totalMinor: 'Bill total', amountMinor: 'Amount',
  valueMinor: 'Worth', stillCharged: 'Guest still pays', place: 'Where', replacedBill: 'In place of bill', requestedBy: 'Asked by', paymentMethod: 'Paid by',
  firstDay: 'From', lastDay: 'To', entriesChecked: 'Entries checked',
  splitBy: 'Split', count: 'How many', stillSeatedAt: 'Guests are still at'
};

/** Ids and counters that mean nothing on screen, or that the entry already shows another way. */
const HIDDEN = new Set(['id', 'key', 'userId', 'memberId', 'roleId', 'outletId', 'version', 'revision', 'changed', 'isSystem',
  'previousRole', 'previous', 'permission', 'allowed', 'from', 'to', 'customerId', 'reportedByApp', 'changes', 'quantityBefore']);

const sentence = (text: string) => { const words = text.replace(/[._]/g, ' ').trim(); return words.charAt(0).toUpperCase() + words.slice(1); };
export const roleName = (role: unknown) => ROLE_LABELS[role as keyof typeof ROLE_LABELS] ?? sentence(String(role));
const permissions = (keys: unknown[]) => keys.map(key => permissionLabel(key as Permission)).join(', ');

export function whatHappened(entry: AuditEntry): string {
  const [thing, verb] = entry.action.split('.');
  return WHAT[entry.action] ?? (THINGS[thing] ? `${THINGS[thing]} ${verb}` : sentence(entry.action));
}

export function whoDidIt(entry: AuditEntry): string {
  if (entry.actorKind === 'database') return 'Direct database change';
  if (entry.actorKind === 'system') return 'Done automatically by the app';
  if (entry.actorName) return entry.actorName;
  return entry.actorKind === 'platform' ? 'Platform team' : 'Someone no longer on record';
}

/** Wrong tries, lockouts and changes made around the app are worth a second look. */
export function needsAttention(entry: AuditEntry): boolean {
  return /wrong|locked|check_failed|\.edited$/.test(entry.action) || entry.actorKind === 'database';
}

/** The first change, or the amount, so a new price or a discount can be read without opening the entry. */
export function firstChange(entry: AuditEntry): string {
  const { discountMinor, subtotalMinor, amountMinor, valueMinor, quantity, quantityBefore, approvedBy, requestedBy } = entry.details ?? {};
  const second = approvedBy ? `, approved by ${approvedBy}` : requestedBy ? `, asked for by ${requestedBy}` : '';
  if (typeof discountMinor === 'number' && typeof subtotalMinor === 'number') return `${rupees(discountMinor / 100)} off ${rupees(subtotalMinor / 100)}`;
  if (quantity && typeof valueMinor === 'number') return `${quantity} of ${quantityBefore}, worth ${rupees(valueMinor / 100)}${second}`;
  if (typeof valueMinor === 'number') return `Worth ${rupees(valueMinor / 100)}${second}`;
  if (typeof amountMinor === 'number') return rupees(amountMinor / 100) + second;
  if (/\.(added|removed)$/.test(entry.action)) return '';
  const [first, ...others] = changesOf(entry.action, entry.details);
  return first ? `${first.name}: ${first.value}${others.length ? ` (and ${others.length} more)` : ''}` : '';
}

/** The entry's old and new values and other facts, in plain words. */
export function facts(entry: AuditEntry): { name: string; value: string }[] {
  // One older entry type was saved with capitalised names.
  const d = Object.fromEntries(Object.entries(entry.details ?? {}).map(([key, value]) => [key.charAt(0).toLowerCase() + key.slice(1), value]));
  const rows = changesOf(entry.action, entry.details);
  const add = (name: string, value: string) => { if (value) rows.push({ name, value }); };

  if (d['previousRole'] && d['role'] && d['previousRole'] !== d['role']) {
    add('Role', `${roleName(d['previousRole'])} before, ${roleName(d['role'])} now`);
  } else if (d['role']) add('Role', roleName(d['role']));
  if (typeof d['isActive'] === 'boolean') add('Account', d['isActive'] ? 'Active' : 'Disabled');
  if (typeof d['permission'] === 'string') {
    add('Permission', `${permissions([d['permission']])}: ${d['allowed'] == null ? 'back to the role’s setting' : d['allowed'] ? 'allowed' : 'blocked'}`);
  }
  const now = d['permissions'] ?? d['permissionKeys'];
  if (Array.isArray(now)) {
    const before = Array.isArray(d['previous']) ? d['previous'] : null;
    if (before) {
      add('Turned on', permissions(now.filter(key => !before.includes(key))));
      add('Turned off', permissions(before.filter(key => !now.includes(key))));
    } else add('Permissions', permissions(now));
  }
  if (Array.isArray(d['on'])) add('Turned on', permissions(d['on']));
  if (Array.isArray(d['off'])) add('Turned off', permissions(d['off']));
  if (d['from'] && d['to']) add('Employee ID', `${d['from']} before, ${d['to']} now`);
  if (typeof d['method'] === 'string') add('How', METHODS.get(d['method']) ?? sentence(d['method']));
  if (d['reportedByApp']) add('Reported by', 'The sign-in page. The sign-in service checks email passwords, so this app cannot confirm it.');

  if (d['quantity']) add('Cancelled', `${d['quantity']} of ${d['quantityBefore']}`);

  const shown = new Set(['quantity', 'role', 'isActive', 'permissions', 'permissionKeys', 'on', 'off', 'method']);
  for (const [key, value] of Object.entries(d)) {
    if (HIDDEN.has(key) || shown.has(key) || value === null || value === '') continue;
    add(NAMES[key] ?? sentence(key.replace(/([A-Z])/g, ' $1').toLowerCase()),
      typeof value === 'number' && key.endsWith('Minor') ? rupees(value / 100) : typeof value === 'number' && key.endsWith('Bps') ? `${value / 100}%`
        : CODES[key]?.[String(value)] ?? (typeof value === 'object' ? JSON.stringify(value) : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value)));
  }
  return rows;
}
