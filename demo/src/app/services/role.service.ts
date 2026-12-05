import { Injectable, signal, computed } from '@angular/core';
import { Router } from '@angular/router';
import { StaffUser, UserRole, StaffPermissions } from '../models/hospitality.model';
import { ToastService } from './toast.service';

export const PLATFORM_SUPER_ADMIN: StaffUser = {
  id: 'platform-superadmin',
  name: 'Siddharth Verma',
  role: 'superadmin',
  title: 'Platform Super Admin',
  pin: '0000',
  active: true,
  pinChangeRequired: false,
  isPlatformAdmin: true,
  avatarText: 'SV',
  outletId: 'platform',
  outletName: 'HospitalityOS Control Plane',
  description: 'Dedicated platform SaaS operator for restaurant provisioning, KYC, plans, billing, and global entitlements. Not a restaurant operator.',
  allowedRoutes: [
    '/super-admin',
    '/super-admin/tenants',
    '/super-admin/admins',
    '/super-admin/entitlements',
    '/super-admin/plans',
    '/super-admin/analytics',
  ],
  permissions: {
    canTakeOrders: false,
    canSettleBills: false,
    canApplyDiscounts: false,
    canCancelOrders: false,
    canViewKitchen: false,
    canToggle86Menu: false,
    canEditMenuPrices: false,
    canAdjustInventory: false,
    canViewReports: false,
    canManageSettings: false,
    canAccessHotelPms: false,
  },
};

export const STAFF_USERS: StaffUser[] = [
  {
    id: 'staff-mgr',
    name: 'Lucky Jain',
    role: 'manager',
    title: 'General Manager & Franchise Partner',
    pin: '1234',
    active: true,
    pinChangeRequired: false,
    isPlatformAdmin: false,
    avatarText: 'LJ',
    outletId: 'jaipur-central',
    outletName: 'Jaipur Central - MI Road',
    description: 'Master access to dining, hotel, inventory, billing, and outlet configuration for this restaurant.',
    allowedRoutes: [
      '/dashboard',
      '/orders',
      '/pos',
      '/kds',
      '/tables',
      '/menu',
      '/inventory',
      '/customers',
      '/loyalty',
      '/hotel',
      '/reports',
      '/billing',
      '/setup',
      '/settings',
    ],
    permissions: {
      canTakeOrders: true,
      canSettleBills: true,
      canApplyDiscounts: true,
      canCancelOrders: true,
      canViewKitchen: true,
      canToggle86Menu: true,
      canEditMenuPrices: true,
      canAdjustInventory: true,
      canViewReports: true,
      canManageSettings: true,
      canAccessHotelPms: true,
    },
  },
  {
    id: 'staff-waiter',
    name: 'Mukesh Singh',
    role: 'waiter',
    title: 'Floor Captain & Waitstaff Lead',
    pin: '1111',
    active: true,
    pinChangeRequired: false,
    avatarText: 'MS',
    outletId: 'jaipur-central',
    outletName: 'Jaipur Central - MI Road',
    description: 'Dedicated to floor table turnover, guest seating, quick KOT order punching, and table transfers.',
    allowedRoutes: ['/tables', '/pos', '/orders', '/menu'],
    permissions: {
      canTakeOrders: true,
      canSettleBills: false,
      canApplyDiscounts: false,
      canCancelOrders: false,
      canViewKitchen: false,
      canToggle86Menu: false,
      canEditMenuPrices: false,
      canAdjustInventory: false,
      canViewReports: false,
      canManageSettings: false,
      canAccessHotelPms: false,
    },
  },
  {
    id: 'staff-chef',
    name: 'Chef Sanjeev Rawat',
    role: 'chef',
    title: 'Executive Head Chef (KDS Line)',
    pin: '2222',
    active: true,
    pinChangeRequired: false,
    avatarText: 'SR',
    outletId: 'jaipur-central',
    outletName: 'Jaipur Central - MI Road',
    description: 'Hot kitchen prep station line, digital ticket bumping, prep timer alerts, and menu item 86/sold-out toggles.',
    allowedRoutes: ['/kds', '/orders', '/menu', '/inventory'],
    permissions: {
      canTakeOrders: false,
      canSettleBills: false,
      canApplyDiscounts: false,
      canCancelOrders: false,
      canViewKitchen: true,
      canToggle86Menu: true,
      canEditMenuPrices: false,
      canAdjustInventory: true,
      canViewReports: false,
      canManageSettings: false,
      canAccessHotelPms: false,
    },
  },
  {
    id: 'staff-cashier',
    name: 'Ramesh Kumawat',
    role: 'cashier',
    title: 'Counter Billing & Cashier Lead',
    pin: '3333',
    active: true,
    pinChangeRequired: false,
    avatarText: 'RK',
    outletId: 'jaipur-central',
    outletName: 'Jaipur Central - MI Road',
    description: 'Billing desk, payment settlements (UPI, Card, Cash), discount coupons, thermal receipt printing, and day-end shift register.',
    allowedRoutes: ['/pos', '/orders', '/tables', '/reports'],
    permissions: {
      canTakeOrders: true,
      canSettleBills: true,
      canApplyDiscounts: true,
      canCancelOrders: false,
      canViewKitchen: false,
      canToggle86Menu: false,
      canEditMenuPrices: false,
      canAdjustInventory: false,
      canViewReports: true,
      canManageSettings: false,
      canAccessHotelPms: false,
    },
  },
];

@Injectable({
  providedIn: 'root',
})
export class RoleService {
  private readonly STORAGE_KEY = 'hospitalityos_active_user_v1';
  private readonly STAFF_KEY = 'hospitalityos_staff_v1';
  private readonly PLATFORM_USER_KEY = 'hospitalityos_platform_profile_v1';
  private seatCap: () => number | null = () => 20;
  private wizardCompleted: () => boolean = () => false;
  private platformModeHooks: Array<(active: boolean) => void> = [];

  readonly allStaff = signal<StaffUser[]>(this.loadStaff());
  readonly currentUser = signal<StaffUser>(this.loadInitialUser());

  readonly currentRole = computed(() => this.currentUser().role);
  readonly isManager = computed(() => this.currentUser().role === 'manager');
  readonly isPlatformAdmin = computed(
    () => this.currentUser().role === 'superadmin' && this.currentUser().isPlatformAdmin === true
  );
  readonly isCashier = computed(() => this.currentUser().role === 'cashier');
  readonly isChef = computed(() => this.currentUser().role === 'chef');
  readonly isWaiter = computed(() => this.currentUser().role === 'waiter');

  // Manager PIN modal state
  readonly showPinModal = signal(false);
  readonly pendingActionName = signal<string>('');
  private onPinSuccessCallback?: () => void;

  constructor(
    private toast: ToastService,
    private router: Router
  ) {}

  registerPlatformModeHook(hook: (active: boolean) => void) {
    this.platformModeHooks.push(hook);
  }

  private notifyPlatformMode(active: boolean) {
    this.platformModeHooks.forEach((hook) => hook(active));
  }

  registerSeatCap(reader: () => number | null) {
    this.seatCap = reader;
  }

  registerWizardFlag(reader: () => boolean) {
    this.wizardCompleted = reader;
  }

  private loadStaff(): StaffUser[] {
    try {
      const raw = localStorage.getItem(this.STAFF_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StaffUser[];
        if (Array.isArray(parsed) && parsed.length) {
          return parsed
            .filter((user) => user.role !== 'superadmin')
            .map((user) => this.copyUser(user));
        }
      }
    } catch (e) {}
    return STAFF_USERS.map((user) => this.copyUser(user));
  }

  private copyUser(user: StaffUser): StaffUser {
    const isSuper = user.role === 'superadmin';
    return {
      ...user,
      pin: user.pin,
      allowedRoutes: (user.allowedRoutes || []).filter((r) => isSuper || !r.startsWith('/super-admin')),
      permissions: { ...user.permissions },
      active: user.active !== false,
      pinChangeRequired: user.pinChangeRequired === true,
      isPlatformAdmin: isSuper,
    };
  }

  private persistStaff() {
    try {
      localStorage.setItem(this.STAFF_KEY, JSON.stringify(this.allStaff().map((user) => this.copyUser(user))));
    } catch (e) {}
  }

  private initials(name: string): string {
    const parts = name.trim().split(/\s+/).slice(0, 2);
    return parts.map((part) => part[0] || '').join('').toUpperCase() || 'ST';
  }

  /** Rejects a new PIN. An unchanged existing PIN, including the demo manager, is kept. */
  private pinProblem(pin: string, existing?: StaffUser): string | null {
    if (existing && existing.pin === pin) return null;
    if (!/^\d{4}$/.test(pin)) return 'Use a 4 digit PIN.';
    if (pin === '0000' || pin === '1234') return 'Choose a PIN other than 0000 or 1234.';
    if (this.allStaff().some((user) => user.id !== existing?.id && user.pin === pin)) return 'That PIN is already used.';
    return null;
  }

  private deactivateBlock(user: StaffUser): string | null {
    if (user.id === this.currentUser().id) return 'Sign in as someone else before deactivating this profile.';
    if (user.role === 'manager' && user.active !== false) {
      const others = this.allStaff().filter((row) => row.id !== user.id && row.role === 'manager' && row.active !== false);
      if (others.length === 0) return 'The house needs one active manager.';
    }
    return null;
  }

  private loadInitialUser(): StaffUser {
    const staff = this.allStaff();
    try {
      const savedId = localStorage.getItem(this.STORAGE_KEY);
      if (savedId === PLATFORM_SUPER_ADMIN.id || savedId === 'superadmin') {
        const rawPlatform = localStorage.getItem(this.PLATFORM_USER_KEY);
        if (rawPlatform) {
          const parsed = JSON.parse(rawPlatform) as Partial<StaffUser>;
          return {
            ...PLATFORM_SUPER_ADMIN,
            name: parsed.name || PLATFORM_SUPER_ADMIN.name,
            title: parsed.title || PLATFORM_SUPER_ADMIN.title,
            avatarText: parsed.avatarText || PLATFORM_SUPER_ADMIN.avatarText,
          };
        }
        return { ...PLATFORM_SUPER_ADMIN };
      }
      if (savedId) {
        const found = staff.find((user) => (user.id === savedId || user.role === savedId) && user.active !== false);
        if (found) return found;
      }
    } catch (e) {}
    return staff.find((user) => user.role === 'manager' && user.active !== false) || staff[0];
  }

  restoreDemoStaff() {
    try {
      localStorage.removeItem(this.STAFF_KEY);
      localStorage.removeItem(this.PLATFORM_USER_KEY);
    } catch (e) {}
    const fresh = STAFF_USERS.map((user) => this.copyUser(user));
    this.allStaff.set(fresh);
    this.currentUser.set(fresh[0]);
    this.notifyPlatformMode(false);
    try {
      localStorage.setItem(this.STORAGE_KEY, fresh[0].id);
    } catch (e) {}
  }

  /** Set only after the wizard is completed. The demo tenant never calls this. */
  requirePinChange(): boolean {
    if (!this.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can finish setup.');
      return false;
    }
    if (!this.wizardCompleted()) {
      this.toast.error('Not permitted', 'The launch PIN change waits until setup is finished.');
      return false;
    }
    const id = this.currentUser().id;
    this.allStaff.update((list) => list.map((user) => (user.id === id ? { ...user, pinChangeRequired: true } : user)));
    this.currentUser.update((user) => ({ ...user, pinChangeRequired: true }));
    this.persistStaff();
    return true;
  }

  addStaff(draft: { name: string; role: UserRole; pin: string; title?: string; selfSignup?: boolean }): boolean {
    if (!draft.selfSignup && !this.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can add staff.');
      return false;
    }
    if (draft.role === 'superadmin') {
      this.toast.error('Not permitted', 'Platform Super Admin cannot be added to a restaurant staff roster.');
      return false;
    }
    const name = draft.name.trim();
    if (!name) {
      this.toast.error('Name required', 'Add the staff name.');
      return false;
    }
    const problem = this.pinProblem(draft.pin);
    if (problem) {
      this.toast.error('PIN rejected', problem);
      return false;
    }
    const cap = this.seatCap();
    const activeCount = this.allStaff().filter((user) => user.active !== false).length;
    if (cap !== null && activeCount >= cap) {
      this.toast.error('Seat limit reached', `This plan allows ${cap} active staff. Nobody was removed.`);
      return false;
    }
    const template = STAFF_USERS.find((user) => user.role === draft.role) || STAFF_USERS[1];
    const created = this.copyUser({
      ...template,
      id: 'staff-' + Date.now(),
      name,
      role: draft.role,
      title: draft.title?.trim() || template.title,
      pin: draft.pin,
      avatarText: this.initials(name),
      description: template.description,
      active: true,
      pinChangeRequired: false,
    });
    this.allStaff.update((list) => [...list, created]);
    this.persistStaff();
    this.toast.success('Staff added', `${name} can sign in.`);
    return true;
  }

  updateStaff(id: string, patch: { name?: string; role?: UserRole; pin?: string; title?: string; active?: boolean }): boolean {
    if (!this.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can edit staff.');
      return false;
    }
    const current = this.allStaff().find((user) => user.id === id);
    if (!current) {
      this.toast.error('Not found', 'That person is not on the book.');
      return false;
    }
    const nextRole = patch.role || current.role;
    const nextPin = patch.pin ?? current.pin;
    const problem = this.pinProblem(nextPin, current);
    if (problem) {
      this.toast.error('PIN rejected', problem);
      return false;
    }
    const nextActive = patch.active === undefined ? current.active !== false : patch.active;
    if (!nextActive && current.active !== false) {
      const block = this.deactivateBlock(current);
      if (block) {
        this.toast.error('Not deactivated', block);
        return false;
      }
    }
    if (nextActive && current.active === false) {
      const cap = this.seatCap();
      const activeCount = this.allStaff().filter((user) => user.active !== false).length;
      if (cap !== null && activeCount >= cap) {
        this.toast.error('Seat limit reached', `This plan allows ${cap} active staff.`);
        return false;
      }
    }
    if (current.role === 'manager' && nextRole !== 'manager' && current.active !== false) {
      const others = this.allStaff().filter((user) => user.id !== current.id && user.role === 'manager' && user.active !== false);
      if (others.length === 0) {
        this.toast.error('Not changed', 'The house needs one active manager.');
        return false;
      }
    }
    const template = STAFF_USERS.find((user) => user.role === nextRole);
    const updated = this.copyUser({
      ...current,
      name: patch.name?.trim() || current.name,
      role: nextRole,
      title: patch.title?.trim() || current.title,
      pin: nextPin,
      permissions: nextRole === current.role ? current.permissions : template?.permissions || current.permissions,
      allowedRoutes: nextRole === current.role ? current.allowedRoutes : [...(template?.allowedRoutes || current.allowedRoutes)],
      active: nextActive,
      pinChangeRequired: nextPin === current.pin ? current.pinChangeRequired === true : false,
    });
    this.allStaff.update((list) => list.map((user) => (user.id === id ? updated : user)));
    if (this.currentUser().id === id) this.currentUser.set(updated);
    this.persistStaff();
    this.toast.success('Staff saved', `${updated.name} is updated.`);
    return true;
  }

  deactivateStaff(id: string): boolean {
    return this.updateStaff(id, { active: false });
  }

  toggleRolePermission(role: UserRole, key: keyof StaffPermissions): boolean {
    if (!this.isManager()) {
      this.toast.error('Not permitted', 'Only a manager can modify role permissions.');
      return false;
    }
    if (role === 'manager' && key === 'canManageSettings') {
      this.toast.warning('Protected Permission', 'General Manager always retains settings access.');
      return false;
    }
    this.allStaff.update((list) =>
      list.map((user) => {
        if (user.role !== role) return user;
        const nextVal = !user.permissions[key];
        return this.copyUser({
          ...user,
          permissions: { ...user.permissions, [key]: nextVal },
        });
      })
    );
    const updatedActive = this.allStaff().find((u) => u.id === this.currentUser().id);
    if (updatedActive) this.currentUser.set(updatedActive);
    this.persistStaff();
    this.toast.success('Permission Updated', `${role.toUpperCase()} permission matrix updated.`);
    return true;
  }

  switchToPlatformAdmin(profile?: { name?: string; title?: string }) {
    const cleanName = profile?.name?.trim() || PLATFORM_SUPER_ADMIN.name;
    const platformUser: StaffUser = {
      ...PLATFORM_SUPER_ADMIN,
      name: cleanName,
      title: profile?.title?.trim() || PLATFORM_SUPER_ADMIN.title,
      avatarText: this.initials(cleanName),
      allowedRoutes: [...PLATFORM_SUPER_ADMIN.allowedRoutes],
      permissions: { ...PLATFORM_SUPER_ADMIN.permissions },
    };
    this.currentUser.set(platformUser);
    this.notifyPlatformMode(true);
    try {
      localStorage.setItem(this.STORAGE_KEY, PLATFORM_SUPER_ADMIN.id);
      localStorage.setItem(this.PLATFORM_USER_KEY, JSON.stringify({ name: platformUser.name, title: platformUser.title, avatarText: platformUser.avatarText }));
    } catch (e) {}

    this.toast.success('Platform Super Admin', `Signed in as ${platformUser.name} (${platformUser.title})`);

    try {
      const currentUrl = this.router.url.split('?')[0].split('#')[0];
      if (currentUrl && !currentUrl.startsWith('/super-admin') && !['/login', '/register', '/forgot-password'].includes(currentUrl)) {
        this.router.navigate(['/super-admin/tenants']);
      }
    } catch (e) {}
  }

  switchUser(user: StaffUser) {
    if (user.role === 'superadmin') {
      this.switchToPlatformAdmin({ name: user.name, title: user.title });
      return;
    }
    if (user.active === false) {
      this.toast.error('Not permitted', 'That profile is deactivated.');
      return;
    }
    this.currentUser.set(user);
    this.notifyPlatformMode(false);
    try {
      localStorage.setItem(this.STORAGE_KEY, user.id);
    } catch (e) {}

    this.toast.success(
      'Role Switched: ' + user.title,
      `Active view: ${user.name} (${user.role.toUpperCase()} MODE)`
    );

    // Auto-navigate to allowed initial view if current page is restricted
    try {
      const currentUrl = this.router.url.split('?')[0].split('#')[0];
      if (currentUrl && !this.canAccessRoute(currentUrl)) {
        const target = user.allowedRoutes[0] || '/pos';
        this.router.navigate([target]);
      }
    } catch (e) {}
  }

  switchRole(role: UserRole) {
    if (role === 'superadmin') {
      this.switchToPlatformAdmin();
      return;
    }
    const user = this.allStaff().find((u) => u.role === role) || this.allStaff()[0];
    this.switchUser(user);
  }

  canAccessRoute(route: string): boolean {
    const clean = route.split('?')[0].split('#')[0];
    if (clean.startsWith('/super-admin')) return this.isPlatformAdmin();
    if (this.isPlatformAdmin()) return false;
    if (this.isManager()) return true;

    return this.currentUser().allowedRoutes.some((r) => clean.startsWith(r));
  }

  hasPermission(key: keyof StaffPermissions): boolean {
    if (this.isManager()) return true;
    return !!this.currentUser().permissions[key];
  }

  // PetPooja-style Manager PIN verification
  requestManagerPin(actionName: string, onSuccess: () => void) {
    if (this.isManager()) {
      // General manager already has full override
      onSuccess();
      return;
    }

    this.pendingActionName.set(actionName);
    this.onPinSuccessCallback = onSuccess;
    this.showPinModal.set(true);
  }

  submitManagerPin(pin: string): boolean {
    const match = this.allStaff().find((user) => user.role === 'manager' && user.active !== false && user.pin === pin);
    if (!match) {
      this.toast.error('Invalid PIN', 'Manager authorization PIN failed.');
      return false;
    }
    if (match.pinChangeRequired) {
      this.toast.error('PIN change required', 'Set a new manager PIN before this override will work.');
      return false;
    }
    this.toast.success('Manager Override Approved', `Action "${this.pendingActionName()}" authorized.`);
    this.showPinModal.set(false);
    if (this.onPinSuccessCallback) {
      this.onPinSuccessCallback();
      this.onPinSuccessCallback = undefined;
    }
    return true;
  }

  closePinModal() {
    this.showPinModal.set(false);
    this.onPinSuccessCallback = undefined;
  }
}
