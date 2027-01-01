import { Injectable, inject, signal } from '@angular/core';
import { FeatureEntitlement } from '../models/hospitality.model';
import { INITIAL_ENTITLEMENTS } from './hospitality-data';
import { HospitalityService } from './hospitality.service';
import { RoleService } from './role.service';
import { ToastService } from './toast.service';
export type PlanName = 'Starter' | 'Growth' | 'Enterprise';

/** Caps for a plan. null means the plan does not cap that column. */
export interface PlanLimits {
  outlets: number | null;
  staffSeats: number | null;
  monthlyOrders: number | null;
}

export const PLAN_LIMITS: Record<PlanName, PlanLimits> = {
  Starter: { outlets: 1, staffSeats: 5, monthlyOrders: 1000 },
  Growth: { outlets: 5, staffSeats: 20, monthlyOrders: 5000 },
  Enterprise: { outlets: null, staffSeats: null, monthlyOrders: null },
};

export type ModuleId = 'tables' | 'rooms' | 'takeaway-delivery' | 'counter' | 'bar';
export type ModuleAccess = 'enabled' | 'hidden' | 'locked' | 'role';

@Injectable({
  providedIn: 'root',
})
export class EntitlementsService {
  private readonly STORAGE_KEY = 'hospitalityos_entitlements_v1';
  private readonly PLAN_STORAGE_KEY = 'hospitalityos_current_plan_v1';

  // Current tenant subscription plan
  readonly currentPlan = signal<PlanName>('Growth');

  // List of all platform features with their plan matrix
  readonly entitlements = signal<FeatureEntitlement[]>(this.loadEntitlements());

  private role = inject(RoleService);
  private hospitality = inject(HospitalityService);
  private toast = inject(ToastService);

  constructor() {
    this.loadSavedPlan();
    this.hospitality.registerDemoReset(() => this.currentPlan.set('Growth'));
    this.hospitality.registerOutletCap(() => this.limitsFor().outlets);
    this.hospitality.registerSeatCap(() => this.limitsFor().staffSeats);
    this.hospitality.registerModuleGate((moduleId) => this.moduleAccess(moduleId));
  }

  /**
   * Role first, then the house profile, then the plan.
   * Profile off is hidden. Profile on and plan off is locked. Both on, and the role allows it, is enabled.
   */
  moduleAccess(moduleId: ModuleId): ModuleAccess {
    if (!this.roleAllows(moduleId)) return 'role';
    if (!this.profileHas(moduleId)) return 'hidden';
    if (!this.planHas(moduleId)) return 'locked';
    return 'enabled';
  }

  isModuleEnabled(moduleId: ModuleId): boolean {
    return this.moduleAccess(moduleId) === 'enabled';
  }

  private roleAllows(moduleId: ModuleId): boolean {
    if (this.role.isManager()) return true;
    if (moduleId === 'rooms') return this.role.hasPermission('canAccessHotelPms');
    if (moduleId === 'tables') return this.role.canAccessRoute('/tables');
    return this.role.canAccessRoute('/pos');
  }

  private profileHas(moduleId: ModuleId): boolean {
    const capabilities = this.hospitality.houseProfile().capabilities;
    if (moduleId === 'tables') return capabilities.includes('dine-in');
    if (moduleId === 'rooms') return capabilities.includes('rooms');
    if (moduleId === 'takeaway-delivery') return capabilities.includes('takeaway-delivery');
    if (moduleId === 'counter') return capabilities.includes('counter');
    return capabilities.includes('bar');
  }

  private planHas(moduleId: ModuleId): boolean {
    if (moduleId === 'tables') return this.isFeatureEnabled('feat-tables');
    if (moduleId === 'rooms') return this.isFeatureEnabled('feat-pms-rooms');
    return true;
  }

  limitsFor(plan: PlanName = this.currentPlan()): PlanLimits {
    return PLAN_LIMITS[plan];
  }

  private canManagePlan(): boolean {
    if (this.role.isManager() || this.role.isPlatformAdmin()) return true;
    this.toast.error('Not permitted', 'Only a manager can change the subscription.');
    return false;
  }

  private canEditMatrix(): boolean {
    if (this.role.isPlatformAdmin() && this.hospitality.isSuperAdmin()) return true;
    this.toast.error('Not permitted', 'Sign in as Platform Super Admin before changing platform entitlements.');
    return false;
  }

  private loadEntitlements(): FeatureEntitlement[] {
    try {
      const saved = localStorage.getItem(this.STORAGE_KEY);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch (e) {
      console.error('Error loading entitlements from localStorage', e);
    }
    return INITIAL_ENTITLEMENTS;
  }

  private loadSavedPlan() {
    try {
      const savedPlan = localStorage.getItem(this.PLAN_STORAGE_KEY);
      if (savedPlan && ['Starter', 'Growth', 'Enterprise'].includes(savedPlan)) {
        this.currentPlan.set(savedPlan as any);
      }
    } catch (e) {
      console.error('Error loading plan from localStorage', e);
    }
  }

  /** Changes the plan only. Stored outlets, rooms, tables, and staff stay as they are. */
  setPlan(plan: PlanName) {
    if (!this.canManagePlan()) return;
    this.currentPlan.set(plan);
    try {
      localStorage.setItem(this.PLAN_STORAGE_KEY, plan);
    } catch (e) {}
  }

  toggleFeatureForPlan(featureId: string, plan: 'starter' | 'growth' | 'enterprise') {
    if (!this.canEditMatrix()) return;
    this.entitlements.update((list) => {
      const updated = list.map((item) => {
        if (item.id === featureId) {
          return {
            ...item,
            [plan]: !item[plan],
          };
        }
        return item;
      });
      try {
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
  }

  setTenantFeatureOverride(featureId: string, tenantId: string, enabled: boolean | null) {
    if (!this.canEditMatrix()) return;
    this.entitlements.update((list) => {
      const updated = list.map((item) => {
        if (item.id !== featureId) return item;
        const overrides = { ...(item.tenantOverrides || {}) };
        if (enabled === null) {
          delete overrides[tenantId];
        } else {
          overrides[tenantId] = enabled;
        }
        return { ...item, tenantOverrides: overrides };
      });
      try {
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
    this.toast.info('Tenant Override Updated', 'Feature access override saved for this restaurant.');
  }

  isFeatureEnabledForTenant(featureId: string, tenantId: string, plan: PlanName): boolean {
    const feature = this.entitlements().find((f) => f.id === featureId);
    if (!feature) return true;
    const override = feature.tenantOverrides?.[tenantId];
    if (typeof override === 'boolean') return override;
    const key = plan.toLowerCase() as 'starter' | 'growth' | 'enterprise';
    return !!feature[key];
  }

  isFeatureEnabled(featureId: string): boolean {
    const feature = this.entitlements().find((f) => f.id === featureId);
    if (!feature) return true;

    const plan = this.currentPlan().toLowerCase() as 'starter' | 'growth' | 'enterprise';
    return !!feature[plan];
  }

  getFeature(featureId: string): FeatureEntitlement | undefined {
    return this.entitlements().find((f) => f.id === featureId);
  }

  resetEntitlements() {
    if (!this.canEditMatrix()) return;
    this.entitlements.set(INITIAL_ENTITLEMENTS);
    this.currentPlan.set('Growth');
    try {
      localStorage.removeItem(this.STORAGE_KEY);
      localStorage.removeItem(this.PLAN_STORAGE_KEY);
    } catch (e) {}
    this.toast.success('Entitlements Reset', 'Matrix restored to default.');
  }
}
