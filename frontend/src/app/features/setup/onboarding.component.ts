import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { DiningSetupService } from '../../core/tenant/dining-setup.service';
import { PaymentPreferencesService } from '../../core/tenant/payment-preferences.service';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { check, progress, SetupStep } from './onboarding-progress';

const initial: SetupStep[] = [
  {title:'Restaurant & outlet details',description:'Save the general configuration for this outlet.',route:'/setup/general',status:'unknown'},
  {title:'Outlet selection',description:'Choose an active outlet in the header.',route:'/setup/outlets',status:'unknown'},
  {title:'Tables & areas',description:'Create at least one dining table.',route:'/setup/tables',status:'unknown'},
  {title:'Menu',description:'Add an active category and an unarchived menu item.',route:'/menu',status:'unknown'},
  {title:'Payment preferences',description:'Enable at least one payment method; review receipt and invoice settings separately.',route:'/setup/billing',status:'unknown'}
];
@Component({
  selector:'app-onboarding', standalone:true, imports:[RouterLink],
  template:`
  <div class="book-page">
    <header><h1 class="book-title">Set up your restaurant</h1><p class="book-note">Follow these steps using your existing configuration pages. Progress is checked from saved data.</p></header>
    <section class="book-card" aria-label="Setup progress">
      <h2>{{ outlet.selected()?.name || 'Select an outlet in the header' }}</h2>
      <p role="status">{{ loading() ? 'Checking configuration…' : completed() + ' of 5 checks complete' }}</p>
      <progress [value]="percent()" max="100" aria-label="Configuration checks completed"></progress>
      <p class="book-note">Configuration checks are not a production readiness or security certification.</p>
      <button type="button" class="book-primary" (click)="refresh()" [disabled]="loading()">Refresh progress</button>
    </section>
    <section class="book-card steps" aria-label="Setup steps">
      @for (step of steps(); track step.route; let i = $index) {
        <article><span class="number">{{ i + 1 }}</span><div><h3>{{ step.title }}</h3><p class="book-note">{{ step.description }}</p><span>{{ step.status === 'complete' ? 'Complete' : step.status === 'incomplete' ? 'Needs setup' : 'Not verified' }}</span></div><a [routerLink]="step.route">Configure</a></article>
      }
    </section>
    <a routerLink="/setup">All setup sections</a>
    <a routerLink="/">Return to dashboard</a>
  </div>`,
  styles:[`progress{width:100%;accent-color:var(--accent-primary)} .steps article{display:grid;grid-template-columns:2rem minmax(0,1fr) auto;gap:1rem;align-items:center;padding:1rem 0;border-bottom:1px solid var(--border-subtle)} .steps h3,.steps p{margin:0 0 .4rem}.number{font-weight:600}.steps a{color:var(--accent-ink);padding:.75rem 0}@media(max-width:520px){.steps article{grid-template-columns:2rem minmax(0,1fr)}.steps a{grid-column:2}}`]
})
export class OnboardingComponent {
  readonly outlet = inject(OutletSelectionService);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly setup = inject(RestaurantSetupService);
  private readonly dining = inject(DiningSetupService);
  private readonly menu = inject(MenuApiService);
  private readonly payments = inject(PaymentPreferencesService);
  readonly steps = signal<SetupStep[]>(initial);
  readonly loading = signal(false);
  readonly percent = computed(() => progress(this.steps()));
  readonly completed = computed(() => this.steps().filter(s => s.status === 'complete').length);
  private generation = 0;
  constructor() {
    effect(() => {
      this.tenant.activeTenantId(); this.tenant.activeTenant()?.role; this.auth.user()?.id; this.outlet.selected()?.id;
      untracked(() => void this.refresh());
    });
  }
  async refresh(): Promise<void> {
    const generation = ++this.generation;
    const tenant = this.tenant.activeTenantId(), user = this.auth.user()?.id;
    const id = this.outlet.selected()?.tenantId === tenant ? this.outlet.selected()?.id : undefined;
    this.steps.set(initial); this.loading.set(false);
    if (!tenant || !user || this.tenant.activeTenant()?.role !== 'owner') return;
    this.loading.set(true);
    const statuses = await Promise.all([
      id ? check(async () => (await this.setup.getOutlet(id)).isComplete) : Promise.resolve('unknown' as const),
      Promise.resolve(id ? 'complete' as const : 'unknown' as const),
      id ? check(async () => (await this.dining.get(id)).areas.some(a => a.tables.length > 0)) : Promise.resolve('unknown' as const),
      check(async () => { const [categories, items] = await Promise.all([this.menu.getCategories(), this.menu.getMenuItems()]); return items.some(i => i.tenantId === tenant && !i.archivedAt && categories.some(c => c.tenantId === tenant && c.id === i.categoryId && c.isActive && !c.archivedAt)); }),
      check(async () => { const p = await this.payments.get(); return p.cash || p.upi || p.debitCard || p.creditCard; })
    ]);
    if (generation !== this.generation || tenant !== this.tenant.activeTenantId() || user !== this.auth.user()?.id || this.tenant.activeTenant()?.role !== 'owner' || id !== this.outlet.selected()?.id) return;
    this.steps.set(initial.map((s,i) => ({...s,status:statuses[i]}))); this.loading.set(false);
  }
}
