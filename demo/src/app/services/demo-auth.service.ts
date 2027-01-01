import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { UserRole } from '../models/hospitality.model';
import { EntitlementsService } from './entitlements.service';
import { HospitalityService } from './hospitality.service';
import { RoleService } from './role.service';
import { ToastService } from './toast.service';

export interface DemoAccount {
  id: string;
  name: string;
  email: string;
  password: string;
  restaurantName: string;
  tenantId?: string;
  role: UserRole;
  pin: string;
  staffId?: string;
}

const INITIAL_ACCOUNTS: DemoAccount[] = [
  {
    id: 'acc-superadmin',
    name: 'Siddharth Verma',
    email: 'superadmin@hospitalityos.in',
    password: 'Password@123',
    restaurantName: 'HospitalityOS Platform',
    role: 'superadmin',
    pin: '0000',
    staffId: 'platform-superadmin',
  },
  {
    id: 'acc-mgr',
    name: 'Lucky Jain',
    email: 'lucky.jain@amberhospitality.in',
    password: 'Password@123',
    restaurantName: 'The Royal Amber Hospitality',
    tenantId: 'ten-1',
    role: 'manager',
    pin: '1234',
    staffId: 'staff-mgr',
  },
  {
    id: 'acc-adm-2',
    name: 'Vikram Oberoi',
    email: 'operations@oberoileisure.com',
    password: 'Password@123',
    restaurantName: 'Oberoi Leisure Hotels',
    tenantId: 'ten-2',
    role: 'manager',
    pin: '5512',
    staffId: 'staff-mgr',
  },
  {
    id: 'acc-adm-3',
    name: 'Meera Kapoor',
    email: 'admin@spiceroute.in',
    password: 'Password@123',
    restaurantName: 'Spice Route Kitchens Franchise',
    tenantId: 'ten-3',
    role: 'manager',
    pin: '6621',
    staffId: 'staff-mgr',
  },
  {
    id: 'acc-adm-4',
    name: 'Rohan Malhotra',
    email: 'jaipur.brew@bluetokai.co',
    password: 'Password@123',
    restaurantName: 'Jaipur Brew Coffee Roasters',
    tenantId: 'ten-4',
    role: 'manager',
    pin: '7740',
    staffId: 'staff-mgr',
  },
  {
    id: 'acc-adm-5',
    name: 'Ananya Rathore',
    email: 'contact@tajgreens.in',
    password: 'Password@123',
    restaurantName: 'Taj Greens Eco Boutique Stay',
    tenantId: 'ten-5',
    role: 'manager',
    pin: '8834',
    staffId: 'staff-mgr',
  },
  {
    id: 'acc-waiter',
    name: 'Mukesh Singh',
    email: 'mukesh@amberhospitality.in',
    password: 'Password@123',
    restaurantName: 'The Royal Amber Hospitality',
    tenantId: 'ten-1',
    role: 'waiter',
    pin: '1111',
    staffId: 'staff-waiter',
  },
  {
    id: 'acc-chef',
    name: 'Chef Sanjeev Rawat',
    email: 'chef@amberhospitality.in',
    password: 'Password@123',
    restaurantName: 'The Royal Amber Hospitality',
    tenantId: 'ten-1',
    role: 'chef',
    pin: '2222',
    staffId: 'staff-chef',
  },
  {
    id: 'acc-cashier',
    name: 'Ramesh Kumawat',
    email: 'cashier@amberhospitality.in',
    password: 'Password@123',
    restaurantName: 'The Royal Amber Hospitality',
    tenantId: 'ten-1',
    role: 'cashier',
    pin: '3333',
    staffId: 'staff-cashier',
  },
];

@Injectable({
  providedIn: 'root',
})
export class DemoAuthService {
  private readonly STORAGE_KEY = 'hospitalityos_demo_accounts_v1';
  private readonly ACTIVE_EMAIL_KEY = 'hospitalityos_demo_active_email_v1';

  private readonly hospitality = inject(HospitalityService);
  private readonly entitlements = inject(EntitlementsService);
  private readonly roleService = inject(RoleService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  readonly accounts = signal<DemoAccount[]>(this.loadAccounts());
  readonly activeEmail = signal<string>(this.loadActiveEmail());
  readonly pendingResetToken = signal<{ email: string; code: string } | null>(null);

  private adminDisabledCheck: (email: string) => boolean = () => false;
  private platformDisabledCheck: (email: string) => boolean = () => false;
  private selfRegisterHook?: (data: { name: string; restaurantName: string; email: string; pin: string }) => string | undefined;

  registerAdminDisabledCheck(fn: (email: string) => boolean) {
    this.adminDisabledCheck = fn;
  }

  registerPlatformDisabledCheck(fn: (email: string) => boolean) {
    this.platformDisabledCheck = fn;
  }

  registerSelfSignupHook(fn: (data: { name: string; restaurantName: string; email: string; pin: string }) => string | undefined) {
    this.selfRegisterHook = fn;
  }

  constructor() {
    this.hospitality.registerDemoReset(() => {
      try {
        localStorage.removeItem(this.STORAGE_KEY);
        localStorage.removeItem(this.ACTIVE_EMAIL_KEY);
      } catch {}
      this.accounts.set(INITIAL_ACCOUNTS.map((a) => ({ ...a })));
      this.activeEmail.set('lucky.jain@amberhospitality.in');
      this.pendingResetToken.set(null);
    });
  }

  private loadAccounts(): DemoAccount[] {
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DemoAccount[];
        if (Array.isArray(parsed) && parsed.length) {
          const existingEmails = new Set(parsed.map((a) => a.email.toLowerCase()));
          const missingSeeds = INITIAL_ACCOUNTS.filter((seed) => !existingEmails.has(seed.email.toLowerCase()));
          return missingSeeds.length ? [...missingSeeds, ...parsed] : parsed;
        }
      }
    } catch {}
    return INITIAL_ACCOUNTS.map((a) => ({ ...a }));
  }

  private loadActiveEmail(): string {
    try {
      return localStorage.getItem(this.ACTIVE_EMAIL_KEY) || 'lucky.jain@amberhospitality.in';
    } catch {
      return 'lucky.jain@amberhospitality.in';
    }
  }

  private persist(next: DemoAccount[]) {
    this.accounts.set(next);
    try {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }

  loginWithEmail(email: string, password: string): { success: boolean; error?: string; redirectTo?: string } {
    const cleanEmail = email.trim().toLowerCase();
    const found = this.accounts().find((a) => a.email.toLowerCase() === cleanEmail);
    if (!found || found.password !== password) {
      return { success: false, error: 'Invalid email or password. Try the demo credentials below.' };
    }

    if (found.role === 'superadmin') {
      if (this.platformDisabledCheck(cleanEmail)) {
        return { success: false, error: 'This platform team account has been disabled.' };
      }
      this.roleService.switchToPlatformAdmin({
        name: found.name,
        title: 'Platform Super Admin',
      });
      this.activeEmail.set(found.email);
      try {
        localStorage.setItem(this.ACTIVE_EMAIL_KEY, found.email);
      } catch {}
      return { success: true, redirectTo: '/super-admin/tenants' };
    }

    if (this.adminDisabledCheck(cleanEmail)) {
      return { success: false, error: 'This admin profile has been disabled by Platform Super Admin.' };
    }

    const tenant = found.tenantId ? this.hospitality.tenants().find((t) => t.id === found.tenantId) : undefined;
    if (tenant && tenant.status === 'Suspended') {
      const reason = tenant.suspendedReason ? ` (${tenant.suspendedReason})` : '';
      return { success: false, error: `${tenant.name} is currently suspended${reason}. Contact Platform Super Admin.` };
    }

    const staff =
      (found.staffId && this.roleService.allStaff().find((u) => u.id === found.staffId)) ||
      this.roleService.allStaff().find((u) => u.role === found.role) ||
      this.roleService.allStaff()[0];

    if (staff) {
      this.roleService.switchUser(staff);
    }

    if (found.tenantId) {
      if (tenant) {
        this.entitlements.setPlan(tenant.plan);
      }
      this.hospitality.saveBusinessProfile({
        brandName: tenant?.name || found.restaurantName,
        ...(tenant?.legalEntity ? { legalEntity: tenant.legalEntity } : {}),
      });
    }

    this.activeEmail.set(found.email);
    try {
      localStorage.setItem(this.ACTIVE_EMAIL_KEY, found.email);
    } catch {}

    return { success: true, redirectTo: staff?.allowedRoutes[0] || '/dashboard' };
  }

  signInAsPlatformSuperAdminDemo() {
    const acc = this.accounts().find((a) => a.role === 'superadmin') || INITIAL_ACCOUNTS[0];
    const res = this.loginWithEmail(acc.email, acc.password);
    if (res.success) {
      this.router.navigateByUrl(res.redirectTo || '/super-admin/tenants');
    }
  }

  signInAsDemoOperator() {
    const acc = this.accounts().find((a) => a.id === 'acc-mgr') || INITIAL_ACCOUNTS[1];
    const res = this.loginWithEmail(acc.email, acc.password);
    if (res.success) {
      this.router.navigateByUrl(res.redirectTo || '/dashboard');
    }
  }

  provisionPlatformOperatorAccount(input: { name: string; email: string; password?: string }): { success: boolean; error?: string } {
    const cleanEmail = input.email.trim().toLowerCase();
    if (!cleanEmail || !input.name.trim()) {
      return { success: false, error: 'Name and email are required.' };
    }
    if (this.accounts().some((a) => a.email.toLowerCase() === cleanEmail)) {
      return { success: false, error: 'An account with that email already exists.' };
    }
    const created: DemoAccount = {
      id: 'acc-plat-' + Date.now(),
      name: input.name.trim(),
      email: cleanEmail,
      password: input.password || 'Password@123',
      restaurantName: 'HospitalityOS Platform',
      role: 'superadmin',
      pin: '0000',
      staffId: 'platform-superadmin',
    };
    this.persist([created, ...this.accounts()]);
    return { success: true };
  }

  resetAccountPassword(email: string, newPassword = 'Welcome@2026'): boolean {
    const clean = email.trim().toLowerCase();
    let changed = false;
    const updated = this.accounts().map((a) => {
      if (a.email.toLowerCase() !== clean) return a;
      changed = true;
      return { ...a, password: newPassword };
    });
    if (changed) this.persist(updated);
    return changed;
  }

  provisionTenantAdminAccount(input: {
    name: string;
    email: string;
    password: string;
    restaurantName: string;
    tenantId: string;
    pin: string;
  }): { success: boolean; error?: string } {
    const cleanEmail = input.email.trim().toLowerCase();
    if (!cleanEmail || !input.name.trim() || !input.restaurantName.trim()) {
      return { success: false, error: 'Name, email, and restaurant name are required.' };
    }
    if (input.password.length < 6) {
      return { success: false, error: 'Admin password must be at least 6 characters.' };
    }
    if (this.accounts().some((a) => a.email.toLowerCase() === cleanEmail)) {
      return { success: false, error: 'An account with that email already exists.' };
    }
    const created: DemoAccount = {
      id: 'acc-' + Date.now(),
      name: input.name.trim(),
      email: cleanEmail,
      password: input.password,
      restaurantName: input.restaurantName.trim(),
      tenantId: input.tenantId,
      role: 'manager',
      pin: input.pin,
    };
    this.persist([created, ...this.accounts()]);
    return { success: true };
  }

  updateAccountPin(email: string, newPin: string) {
    const clean = email.trim().toLowerCase();
    const updated = this.accounts().map((a) => (a.email.toLowerCase() === clean ? { ...a, pin: newPin } : a));
    this.persist(updated);
  }

  registerAccount(input: {
    name: string;
    restaurantName: string;
    email: string;
    password: string;
    pin: string;
  }): { success: boolean; error?: string } {
    const cleanEmail = input.email.trim().toLowerCase();
    const name = input.name.trim();
    const restaurantName = input.restaurantName.trim();

    if (!name || !restaurantName || !cleanEmail) {
      return { success: false, error: 'Please complete all required registration fields.' };
    }
    if (input.password.length < 6) {
      return { success: false, error: 'Password must be at least 6 characters.' };
    }
    if (!/^\d{4}$/.test(input.pin) || input.pin === '0000' || input.pin === '1234') {
      return { success: false, error: 'Choose a unique 4-digit terminal PIN other than 0000 or 1234.' };
    }
    if (this.accounts().some((a) => a.email.toLowerCase() === cleanEmail)) {
      return { success: false, error: 'An account with this email is already registered.' };
    }
    if (this.roleService.allStaff().some((s) => s.pin === input.pin)) {
      return { success: false, error: 'That 4-digit terminal PIN is already assigned to another staff profile.' };
    }

    const added = this.roleService.addStaff({
      name,
      role: 'manager',
      pin: input.pin,
      title: `Owner · ${restaurantName}`,
      selfSignup: true,
    });
    if (!added) {
      return { success: false, error: 'Could not create owner profile (seat limit or PIN conflict).' };
    }

    const createdStaff = this.roleService.allStaff()[this.roleService.allStaff().length - 1];
    const tenantId = this.selfRegisterHook?.({
      name,
      restaurantName,
      email: cleanEmail,
      pin: input.pin,
    });
    const newAccount: DemoAccount = {
      id: 'acc-' + Date.now(),
      name,
      email: cleanEmail,
      password: input.password,
      restaurantName,
      tenantId,
      role: 'manager',
      pin: input.pin,
      staffId: createdStaff?.id,
    };
    this.persist([newAccount, ...this.accounts()]);

    if (createdStaff) {
      this.roleService.switchUser(createdStaff);
    }
    this.hospitality.saveBusinessProfile({
      brandName: restaurantName,
    });
    this.activeEmail.set(newAccount.email);
    try {
      localStorage.setItem(this.ACTIVE_EMAIL_KEY, newAccount.email);
    } catch {}

    this.toast.success('Account Registered', `Welcome ${name}! ${restaurantName} is ready in demo mode.`);
    return { success: true };
  }

  requestPasswordReset(email: string): { success: boolean; code?: string; error?: string } {
    const cleanEmail = email.trim().toLowerCase();
    const found = this.accounts().find((a) => a.email.toLowerCase() === cleanEmail);
    if (!found) {
      return { success: false, error: 'No demo account matched that email address.' };
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    this.pendingResetToken.set({ email: found.email, code });
    this.toast.info('Reset Code Generated', `Demo verification code: ${code}`);
    return { success: true, code };
  }

  completePasswordReset(email: string, code: string, newPassword: string): { success: boolean; error?: string } {
    const token = this.pendingResetToken();
    const cleanEmail = email.trim().toLowerCase();
    if (!token || token.email.toLowerCase() !== cleanEmail || token.code !== code.trim()) {
      return { success: false, error: 'Invalid or expired reset code.' };
    }
    if (newPassword.length < 6) {
      return { success: false, error: 'New password must be at least 6 characters.' };
    }
    const updated = this.accounts().map((a) =>
      a.email.toLowerCase() === cleanEmail ? { ...a, password: newPassword } : a
    );
    this.persist(updated);
    this.pendingResetToken.set(null);
    this.toast.success('Password Updated', 'You can now sign in with your new password.');
    return { success: true };
  }

  signOutToLogin() {
    this.router.navigateByUrl('/login');
  }
}
