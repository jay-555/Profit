import { OutletTaxPolicyService } from './outlet-tax-policy.service';
import { Injectable, computed, effect, inject, signal, untracked, OnDestroy } from '@angular/core';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { DiningSetupService } from '../../core/tenant/dining-setup.service';
import { PaymentPreferencesService } from '../../core/tenant/payment-preferences.service';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { check, progress, nextStep, readiness, SetupStep } from './onboarding-progress';

const initial: SetupStep[] = [
  {title:'Restaurant details',description:'Save the restaurant profile in General Setup.',route:'/setup/general',status:'unknown'},
  {scope:'Workspace',title:'Outlet selection',description:'Choose an active outlet in the header.',route:'/setup/outlets',status:'unknown'},
  {scope:'Selected outlet',title:'Tables & areas',description:'Create at least one dining table.',route:'/setup/tables',status:'unknown'},
  {scope:'Selected outlet',title:'Menu',description:'Enable at least one available dish in an active category for this outlet.',route:'/menu',status:'unknown'},
  {title:'Payment preferences',description:'Enable at least one payment method.',route:'/setup/billing',status:'unknown'},
  {scope:'Selected outlet',title:'Outlet tax policies',description:'Approve a billing policy for each menu tax category.',route:'/setup/billing',status:'unknown'}
];
@Injectable()
export class SetupReadinessService implements OnDestroy {
  readonly outlet = inject(OutletSelectionService);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly setup = inject(RestaurantSetupService);
  private readonly dining = inject(DiningSetupService);
  private readonly menu = inject(MenuApiService);
  private readonly tax = inject(OutletTaxPolicyService);
  private readonly payments = inject(PaymentPreferencesService);
  readonly steps = signal<SetupStep[]>(initial);
  readonly loading = signal(false);
  readonly percent = computed(() => progress(this.steps()));
  readonly next = computed(() => nextStep(this.steps()));
  readonly readiness = computed(() => readiness(this.steps()));
  readonly completed = computed(() => this.steps().filter(s => s.status === 'complete').length);
  private generation = 0;
  constructor() {
    effect(() => {
      this.tenant.activeTenantId(); this.tenant.activeTenant()?.role; this.auth.user()?.id; this.outlet.selected()?.id; this.outlet.loaded();
      untracked(() => void this.refresh());
    });
  }
  ngOnDestroy(): void { ++this.generation; }
  private canSetUp(): boolean {
    const tenant = this.tenant.activeTenant();
    return tenant?.role === 'owner' && !!tenant.permissions?.includes('tenant:manage');
  }
  async refresh(): Promise<void> {
    const generation = ++this.generation;
    const tenant = this.tenant.activeTenantId(), user = this.auth.user()?.id;
    const id = this.outlet.selected()?.tenantId === tenant ? this.outlet.selected()?.id : undefined;
    this.steps.set(initial); this.loading.set(false);
    if (!tenant || !user || !this.canSetUp()) return;
    this.loading.set(true);
    const statuses = await Promise.all([
      check(async () => (await this.setup.get()).isComplete),
      Promise.resolve(id ? 'complete' as const : this.outlet.loaded() ? 'incomplete' as const : 'unknown' as const),
      id ? check(async () => (await this.dining.get(id)).areas.some(a => a.tables.length > 0)) : Promise.resolve('unknown' as const),
      id ? check(async () => {
        const [categories, items] = await Promise.all([
          this.menu.getCategories(), this.menu.getMenuItems({outletId:id})
        ]);
        const active = new Set(categories.filter(c => c.tenantId === tenant && c.isActive && !c.archivedAt).map(c => c.id));
        return items.some(item => {
          if (item.tenantId !== tenant || item.archivedAt || !item.isAvailable || !active.has(item.categoryId)) return false;
          const local = item.outletOverrides?.find(o => o.tenantId === tenant && o.outletId === id && o.menuItemId === item.id);
          return local?.isEnabled !== false && local?.isAvailable !== false;
        });
      }) : Promise.resolve('unknown' as const),
      check(async () => { const p = await this.payments.get(); return p.cash || p.upi || p.debitCard || p.creditCard; }),
      id ? check(async () => {
        const overview = await this.tax.get(id);
        if (overview.outletId !== id) throw new Error('Outlet changed');
        const approved = new Set(overview.policies.filter(p => p.isApproved).map(p => p.taxCategory.trim().toLowerCase()));
        return approved.size > 0 && overview.menuTaxCategories.every(category => approved.has(category.trim().toLowerCase()));
      }) : Promise.resolve('unknown' as const)
    ]);
    if (generation !== this.generation || tenant !== this.tenant.activeTenantId() || user !== this.auth.user()?.id || !this.canSetUp() || id !== (this.outlet.selected()?.tenantId === tenant ? this.outlet.selected()?.id : undefined)) return;
    this.steps.set(initial.map((s,i) => ({...s,status:statuses[i]}))); this.loading.set(false);
  }
}
