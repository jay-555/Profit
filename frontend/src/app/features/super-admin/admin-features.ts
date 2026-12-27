/** What the Super Admin can switch for one restaurant admin, in the words the screens use. */
export interface AdminAction { key: string; label: string }

/** The first action opens the feature; the others need it. */
export interface AdminFeature { name: string; about: string; actions: AdminAction[] }

function feature(name: string, about: string, ...actions: [string, string][]): AdminFeature {
  return { name, about, actions: actions.map(([key, label]) => ({ key, label })) };
}

export const FEATURE_GROUPS: { name: string; features: AdminFeature[] }[] = [
  { name: 'Daily service', features: [
    feature('Floor and tables', 'Live tables and seating',
      ['tables:read', 'See the floor and table status'], ['tables:manage', 'Open, move, merge and free tables']),
    feature('Orders', 'Taking and changing orders',
      ['orders:read', 'See orders'], ['orders:create', 'Take new orders'], ['orders:update', 'Change orders'],
      ['orders:cancel', 'Cancel items and orders'], ['orders:open_item', 'Add off-menu items at a custom price'],
      ['guests:read', 'Look up guests at a table'], ['guests:manage', 'Add guests to a table']),
    feature('Kitchen', 'Kitchen screen and print station',
      ['kot:read', 'See kitchen tickets'], ['kot:create', 'Send orders to the kitchen'],
      ['kot:update_status', 'Mark dishes as preparing or ready']),
    feature('Bills and payments', 'Bills, dues and shift close',
      ['billing:read', 'See bills, dues and shift close'], ['billing:checkout', 'Prepare and print bills'],
      ['payments:collect', 'Collect payments'], ['billing:settle', 'Settle bills'])
  ] },
  { name: 'Business', features: [
    feature('Reports', 'Sales reports', ['reports:read', 'See sales reports']),
    feature('Menu', 'Dishes, categories and prices',
      ['menu:read', 'See the menu'], ['menu:manage', 'Add and edit dishes and prices'],
      ['menu:toggle_availability', 'Mark dishes sold out']),
    feature('Customers', 'Customer list and profiles',
      ['customers:read', 'See customers'], ['customers:manage', 'Edit customers'],
      ['customers:export', 'Download the customer list'], ['customers:erase', 'Erase customer data']),
    feature('Inventory', 'Stock and suppliers',
      ['inventory:read', 'See stock'], ['inventory:manage', 'Change stock and suppliers'])
  ] },
  { name: 'Administration', features: [
    feature('Team', 'Staff accounts and PINs',
      ['members:read', 'See the team'], ['members:manage', 'Add staff and change their access'],
      ['staff:register', 'Register waiters, cashiers and kitchen staff']),
    feature('Roles and permissions', 'What each staff role can do',
      ['roles:read', 'See roles'], ['roles:manage', 'Change roles']),
    feature('Activity log', 'Who did what, and when', ['audit:read', 'See the activity log'], ['audit:export', 'Download it']),
    feature('Setup', 'Outlets, tables, taxes and payments', ['tenant:manage', 'Change restaurant setup'])
  ] }
];

export const FEATURES = FEATURE_GROUPS.flatMap(group => group.features);
export const ACTION_KEYS = FEATURES.flatMap(item => item.actions.map(action => action.key));

/** The restaurant menu, page by page, with everything each page needs to open. */
export const MENU_PREVIEW: { name: string; pages: { name: string; needs: string[] }[] }[] = [
  { name: 'Service', pages: [
    { name: 'Today', needs: [] },
    { name: 'Floor and tables', needs: ['tables:read'] },
    { name: 'Take order', needs: ['orders:read', 'menu:read', 'tables:read'] },
    { name: 'Guest orders', needs: ['orders:read', 'orders:create', 'kot:create'] },
    { name: 'Kitchen', needs: ['kot:read'] },
    { name: 'Print station', needs: ['kot:read'] },
    { name: 'Bills', needs: ['billing:read'] },
    { name: 'Due Amount', needs: ['billing:read'] },
    { name: 'Shift close', needs: ['billing:read'] },
    { name: 'Reports', needs: ['reports:read', 'billing:read'] }
  ] },
  { name: 'Business', pages: [
    { name: 'Menu', needs: ['menu:read'] },
    { name: 'Customers', needs: ['customers:read'] },
    { name: 'Inventory', needs: ['inventory:read'] }
  ] },
  { name: 'Admin', pages: [
    { name: 'Team', needs: ['members:read'] },
    { name: 'Roles and permissions', needs: ['roles:read'] },
    { name: 'Activity log', needs: ['audit:read'] },
    { name: 'Setup', needs: ['tenant:manage'] }
  ] }
];

const keysOf = (...names: string[]) =>
  FEATURES.filter(item => names.includes(item.name)).flatMap(item => item.actions.map(action => action.key));

export const PRESETS: { name: string; keys: ReadonlySet<string> }[] = [
  { name: 'Full access', keys: new Set(ACTION_KEYS) },
  { name: 'Daily service only', keys: new Set([
    ...keysOf('Floor and tables', 'Orders', 'Kitchen', 'Bills and payments'),
    'menu:read', 'menu:toggle_availability', 'customers:read', 'customers:manage'
  ]) },
  { name: 'View only', keys: new Set(FEATURES.filter(item => item.name !== 'Setup').map(item => item.actions[0].key)) }
];

/** How many of a feature's actions are on. */
export function countOn(item: AdminFeature, on: ReadonlySet<string>): number {
  return item.actions.filter(action => on.has(action.key)).length;
}

/** Switches a whole feature: off if any of it is on, otherwise fully on. */
export function toggleFeature(item: AdminFeature, on: ReadonlySet<string>): Set<string> {
  const next = new Set(on);
  const turnOn = countOn(item, on) === 0;
  for (const { key } of item.actions) turnOn ? next.add(key) : next.delete(key);
  return next;
}

/** Switches one action. Losing the first one closes the feature; gaining another one opens it. */
export function toggleAction(item: AdminFeature, key: string, on: ReadonlySet<string>): Set<string> {
  const next = new Set(on);
  const base = item.actions[0].key;
  if (!next.delete(key)) {
    next.add(base).add(key);
  } else if (key === base) {
    for (const action of item.actions) next.delete(action.key);
  }
  return next;
}

/** The given actions as "Feature" when that is all of it, else "Feature: action, action". */
export function describeActions(keys: ReadonlySet<string>, whole: (item: AdminFeature) => boolean): string[] {
  return FEATURES.flatMap(item => {
    const hit = item.actions.filter(action => keys.has(action.key));
    if (!hit.length) return [];
    return [hit.length === item.actions.length || whole(item) ? item.name : `${item.name}: ${hit.map(action => action.label).join(', ')}`];
  });
}

/** One admin's access in a line or two, for the list. */
export function accessSummary(permissions: readonly string[]): { full: boolean; label: string; off: string; limited: string } {
  const on = new Set(permissions);
  const names = (keep: (count: number, total: number) => boolean) => FEATURES
    .filter(item => keep(countOn(item, on), item.actions.length)).map(item => item.name);
  const off = names(count => count === 0);
  const limited = names((count, total) => count > 0 && count < total);
  const full = !off.length && !limited.length;
  return {
    full,
    label: full ? 'Full access' : `${FEATURES.length - off.length} of ${FEATURES.length} features`,
    off: off.join(', '),
    limited: limited.join(', ')
  };
}
