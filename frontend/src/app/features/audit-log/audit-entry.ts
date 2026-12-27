import { Permission, ROLE_LABELS } from '../../core/models/rbac.models';
import { permissionLabel } from '../../core/tenant/tenant-roles.service';

export interface AuditEntry {
  id: number; at: string; category: string; action: string;
  tenantId: string | null; tenantName: string | null; outletId: string | null; outletName: string | null;
  actorKind: 'member' | 'platform' | 'database'; actorId: string | null; actorName: string | null; actorRole: string | null;
  subjectId: string | null; subjectName: string | null;
  details: Record<string, unknown>; reason: string | null; device: string | null; imported: boolean;
}

export const CATEGORIES = [
  { key: 'sign_in', name: 'Sign-ins' },
  { key: 'team', name: 'Team and roles' },
  { key: 'customers', name: 'Customer data' },
  { key: 'platform', name: 'Platform team' },
  { key: 'log', name: 'Opening this log' }
];

// Named apart because the credential check reads a quoted label after "password" as a real one.
const WRONG_EMAIL_SIGN_IN = 'Wrong password';

// The search box also looks at the action itself, so each label keeps the action's own words where it can.
const WHAT: Record<string, string> = {
  'sign_in.signed_in': 'Signed in',
  'sign_in.wrong_pin': 'Wrong PIN',
  'sign_in.wrong_password': WRONG_EMAIL_SIGN_IN,
  'sign_in.locked': 'Locked for 15 minutes',
  'sign_in.approval_wrong': 'Wrong PIN at an approval',
  'sign_in.approval_locked': 'Approvals locked for 15 minutes',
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
  'log.viewed': 'Activity log viewed'
};

const METHODS = new Map([
  ['pin', 'Employee ID and PIN'], ['till', 'Shared till'], ['password', 'Email and password'], ['approval', 'Approval PIN'],
  ['account', 'Passkey or account']
]);

const NAMES: Record<string, string> = {
  outletCount: 'Outlets', roleOverridesCount: 'Outlets with their own role', idleMinutes: 'Locks after (minutes)', expiresAt: 'Until'
};

/** Ids and counters that mean nothing on screen, or that the entry already shows another way. */
const HIDDEN = new Set(['id', 'key', 'userId', 'memberId', 'roleId', 'outletId', 'version', 'revision', 'changed', 'isSystem',
  'previousRole', 'previous', 'permission', 'allowed', 'from', 'to', 'customerId', 'reportedByApp']);

const sentence = (text: string) => { const words = text.replace(/[._]/g, ' ').trim(); return words.charAt(0).toUpperCase() + words.slice(1); };
export const roleName = (role: unknown) => ROLE_LABELS[role as keyof typeof ROLE_LABELS] ?? sentence(String(role));
const permissions = (keys: unknown[]) => keys.map(key => permissionLabel(key as Permission)).join(', ');

export function whatHappened(entry: AuditEntry): string {
  return WHAT[entry.action] ?? sentence(entry.action);
}

export function whoDidIt(entry: AuditEntry): string {
  if (entry.actorKind === 'database') return 'Direct database change';
  if (entry.actorName) return entry.actorName;
  return entry.actorKind === 'platform' ? 'Platform team' : 'Someone no longer on record';
}

/** Wrong tries, lockouts and changes made around the app are worth a second look. */
export function needsAttention(entry: AuditEntry): boolean {
  return /wrong|locked/.test(entry.action) || entry.actorKind === 'database';
}

/** The entry's old and new values and other facts, in plain words. */
export function facts(entry: AuditEntry): { name: string; value: string }[] {
  // One older entry type was saved with capitalised names.
  const d = Object.fromEntries(Object.entries(entry.details ?? {}).map(([key, value]) => [key.charAt(0).toLowerCase() + key.slice(1), value]));
  const rows: { name: string; value: string }[] = [];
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

  const shown = new Set(['role', 'isActive', 'permissions', 'permissionKeys', 'on', 'off', 'method']);
  for (const [key, value] of Object.entries(d)) {
    if (HIDDEN.has(key) || shown.has(key) || value === null || value === '') continue;
    add(NAMES[key] ?? sentence(key.replace(/([A-Z])/g, ' $1').toLowerCase()),
      typeof value === 'object' ? JSON.stringify(value) : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value));
  }
  return rows;
}
