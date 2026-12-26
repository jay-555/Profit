import { Injectable, computed, inject, signal } from '@angular/core';
import {
  PlatformAnnouncement,
  PlatformAuditEntry,
  PlatformOperator,
  PlatformOpsRole,
  PlatformPlanConfig,
  PlatformTicket,
  Tenant,
  TenantAdmin,
  TenantIntegration,
  TenantInvoice,
  TenantOutlet,
} from '../models/hospitality.model';
import { EntitlementsService, PlanName } from './entitlements.service';
import { DemoAuthService } from './demo-auth.service';
import { HospitalityService } from './hospitality.service';
import { RoleService } from './role.service';
import { ToastService } from './toast.service';

export const PLAN_MRR: Record<PlanName, number> = {
  Starter: 2499,
  Growth: 6999,
  Enterprise: 18999,
};

const DEFAULT_PLANS: PlatformPlanConfig[] = [
  { id: 'Starter', monthlyPrice: 2499, outletsCap: 1, staffSeatsCap: 5, monthlyOrdersCap: 1000, tagline: 'Single-outlet cafés, QSR counters, and cloud kitchens.' },
  { id: 'Growth', monthlyPrice: 6999, outletsCap: 5, staffSeatsCap: 20, monthlyOrdersCap: 5000, tagline: 'Growing multi-outlet restaurants with KDS, inventory, and CRM.' },
  { id: 'Enterprise', monthlyPrice: 18999, outletsCap: null, staffSeatsCap: null, monthlyOrdersCap: null, tagline: 'Hospitality chains & hotels with unlimited seats, PMS folios, and SSO.' },
];

const DEFAULT_ANNOUNCEMENT: PlatformAnnouncement = {
  enabled: false,
  title: 'GST E-Invoicing Gateway Maintenance',
  message: 'Scheduled GST portal sync maintenance on Sunday 02:00–02:30 IST. Offline POS billing remains uninterrupted.',
  severity: 'info',
};

const INITIAL_INVOICES: TenantInvoice[] = [
  { id: 'inv-101', tenantId: 'ten-1', invoiceNumber: 'SAAS-2026-1101', plan: 'Growth', amount: 6999, status: 'Paid', issuedDate: '2026-12-01' },
  { id: 'inv-102', tenantId: 'ten-2', invoiceNumber: 'SAAS-2026-1102', plan: 'Enterprise', amount: 18999, status: 'Paid', issuedDate: '2026-12-01' },
  { id: 'inv-103', tenantId: 'ten-3', invoiceNumber: 'SAAS-2026-1103', plan: 'Growth', amount: 6999, status: 'Pending', issuedDate: '2026-12-04' },
  { id: 'inv-104', tenantId: 'ten-4', invoiceNumber: 'SAAS-2026-1104', plan: 'Starter', amount: 2499, status: 'Paid', issuedDate: '2026-12-01' },
];

const INITIAL_PLATFORM_TEAM: PlatformOperator[] = [
  { id: 'plat-1', name: 'Siddharth Verma', email: 'superadmin@hospitalityos.in', role: 'Super Admin', title: 'Head of Platform Control', active: true, createdAt: '2025-01-10' },
  { id: 'plat-2', name: 'Neha Kulkarni', email: 'neha.ops@hospitalityos.in', role: 'Onboarding Ops', title: 'KYC & Provisioning Lead', active: true, createdAt: '2025-04-12' },
  { id: 'plat-3', name: 'Raghavendra Nair', email: 'billing@hospitalityos.in', role: 'Billing Ops', title: 'SaaS Revenue & Collections', active: true, createdAt: '2025-06-18' },
  { id: 'plat-4', name: 'Tanvi Deshmukh', email: 'support@hospitalityos.in', role: 'Support Ops', title: 'POS & Hardware Escalations', active: true, createdAt: '2025-09-01' },
];

const INITIAL_TICKETS: PlatformTicket[] = [
  { id: 'tkt-201', tenantId: 'ten-5', subject: 'Verify GSTIN & FSSAI documents to convert Enterprise trial', category: 'KYC & Setup', priority: 'High', status: 'Open', createdAt: '2026-12-04 16:20', assignee: 'Neha Kulkarni' },
  { id: 'tkt-202', tenantId: 'ten-3', subject: 'Razorpay mandate retry for December Growth renewal (₹6,999)', category: 'Billing', priority: 'High', status: 'Open', createdAt: '2026-12-04 11:05', assignee: 'Raghavendra Nair' },
  { id: 'tkt-203', tenantId: 'ten-1', subject: 'Kitchen ESC/POS LAN printer firmware sync at Tonk Road outlet', category: 'Hardware', priority: 'Normal', status: 'In Progress', createdAt: '2026-12-03 19:40', assignee: 'Tanvi Deshmukh' },
  { id: 'tkt-204', tenantId: 'ten-4', subject: 'Evaluating Growth plan upgrade for second Jaipur café outlet', category: 'Upgrade', priority: 'Normal', status: 'Open', createdAt: '2026-12-02 14:15', assignee: 'Siddharth Verma' },
];

const INITIAL_TENANT_OUTLETS: TenantOutlet[] = [
  { id: 'to-1', tenantId: 'ten-1', name: 'Jaipur Central - MI Road', city: 'Jaipur', code: 'JPR-MI-01', status: 'Online', posTerminals: 4, swiggyZomatoSync: true, lastHeartbeat: '1m ago' },
  { id: 'to-2', tenantId: 'ten-1', name: 'Tonk Road Bistro & Cloud', city: 'Jaipur', code: 'JPR-TR-02', status: 'Online', posTerminals: 2, swiggyZomatoSync: true, lastHeartbeat: '2m ago' },
  { id: 'to-3', tenantId: 'ten-1', name: 'Bani Park Rooftop Lounge', city: 'Jaipur', code: 'JPR-BP-03', status: 'Online', posTerminals: 3, swiggyZomatoSync: false, lastHeartbeat: '3m ago' },
  { id: 'to-4', tenantId: 'ten-2', name: 'Udaivilas Lakefront Dining', city: 'Udaipur', code: 'UDR-LV-01', status: 'Online', posTerminals: 6, swiggyZomatoSync: false, lastHeartbeat: 'Just now' },
  { id: 'to-5', tenantId: 'ten-2', name: 'Vanyavilas Conservatory', city: 'Sawai Madhopur', code: 'SWM-VV-02', status: 'Online', posTerminals: 4, swiggyZomatoSync: false, lastHeartbeat: '4m ago' },
  { id: 'to-6', tenantId: 'ten-3', name: 'Connaught Place Flagship', city: 'Delhi NCR', code: 'DEL-CP-01', status: 'Online', posTerminals: 4, swiggyZomatoSync: true, lastHeartbeat: '1m ago' },
  { id: 'to-7', tenantId: 'ten-3', name: 'CyberHub Kitchen', city: 'Gurugram', code: 'GGN-CH-02', status: 'Maintenance', posTerminals: 3, swiggyZomatoSync: true, lastHeartbeat: '18m ago' },
  { id: 'to-8', tenantId: 'ten-4', name: 'C-Scheme Roastery & Café', city: 'Jaipur', code: 'JPR-CS-01', status: 'Online', posTerminals: 2, swiggyZomatoSync: true, lastHeartbeat: '2m ago' },
  { id: 'to-9', tenantId: 'ten-5', name: 'Ranthambore Courtyard', city: 'Ranthambore', code: 'RTH-CT-01', status: 'Online', posTerminals: 2, swiggyZomatoSync: false, lastHeartbeat: '6m ago' },
];

const INITIAL_INTEGRATIONS: TenantIntegration[] = [
  { tenantId: 'ten-1', publicKey: 'hos_live_amber_9f4a21c8', webhookUrl: 'https://hooks.amberhospitality.in/pos-events', webhookEnabled: true, aggregatorStatus: 'Synced', lastPosPing: '45s ago' },
  { tenantId: 'ten-2', publicKey: 'hos_live_oberoi_7c31b8e2', webhookUrl: 'https://erp.oberoileisure.com/webhooks/pms', webhookEnabled: true, aggregatorStatus: 'Synced', lastPosPing: '12s ago' },
  { tenantId: 'ten-3', publicKey: 'hos_live_spice_4d89a1f0', webhookUrl: 'https://api.spiceroute.in/v1/hos-sync', webhookEnabled: true, aggregatorStatus: 'Degraded', lastPosPing: '5m ago' },
  { tenantId: 'ten-4', publicKey: 'hos_live_brew_2b19e7c4', webhookUrl: '', webhookEnabled: false, aggregatorStatus: 'Synced', lastPosPing: '2m ago' },
  { tenantId: 'ten-5', publicKey: 'hos_test_taj_8a02d5e1', webhookUrl: '', webhookEnabled: false, aggregatorStatus: 'Paused', lastPosPing: '9m ago' },
];

const INITIAL_TENANT_META: Record<string, Partial<Tenant>> = {
  'ten-1': { slug: 'royal-amber', city: 'Jaipur', format: 'Hotel + Multi-Outlet Chain', primaryAdminName: 'Lucky Jain', primaryAdminPhone: '+91 98290 11223', kycStatus: 'Verified' },
  'ten-2': { slug: 'oberoi-leisure', city: 'Udaipur', format: 'Luxury Resort Chain', primaryAdminName: 'Vikram Oberoi', primaryAdminPhone: '+91 98280 44110', kycStatus: 'Verified' },
  'ten-3': { slug: 'spice-route', city: 'Delhi NCR', format: 'Multi-Outlet Casual Dine', primaryAdminName: 'Meera Kapoor', primaryAdminPhone: '+91 98110 77882', kycStatus: 'Verified' },
  'ten-4': { slug: 'jaipur-brew', city: 'Jaipur', format: 'Café & Roastery', primaryAdminName: 'Rohan Malhotra', primaryAdminPhone: '+91 94140 55120', kycStatus: 'Verified' },
  'ten-5': { slug: 'taj-greens', city: 'Ranthambore', format: 'Boutique Stay + Dining', trialEndsAt: '2026-12-18', primaryAdminName: 'Ananya Rathore', primaryAdminPhone: '+91 97840 33109', kycStatus: 'Pending' },
};

const INITIAL_ADMINS: TenantAdmin[] = [
  { id: 'adm-1', tenantId: 'ten-1', name: 'Lucky Jain', email: 'lucky.jain@amberhospitality.in', phone: '+91 98290 11223', title: 'General Manager & Franchise Partner', pin: '1234', active: true, isPrimary: true, createdAt: '2025-08-14' },
  { id: 'adm-2', tenantId: 'ten-2', name: 'Vikram Oberoi', email: 'operations@oberoileisure.com', phone: '+91 98280 44110', title: 'VP Hospitality Systems', pin: '5512', active: true, isPrimary: true, createdAt: '2025-03-10' },
  { id: 'adm-3', tenantId: 'ten-3', name: 'Meera Kapoor', email: 'admin@spiceroute.in', phone: '+91 98110 77882', title: 'Franchise Operations Admin', pin: '6621', active: true, isPrimary: true, createdAt: '2025-11-02' },
  { id: 'adm-4', tenantId: 'ten-4', name: 'Rohan Malhotra', email: 'jaipur.brew@bluetokai.co', phone: '+91 94140 55120', title: 'Store Owner', pin: '7740', active: true, isPrimary: true, createdAt: '2026-02-18' },
  { id: 'adm-5', tenantId: 'ten-5', name: 'Ananya Rathore', email: 'contact@tajgreens.in', phone: '+91 97840 33109', title: 'Property Manager', pin: '8834', active: true, isPrimary: true, createdAt: '2026-11-10' },
];

const INITIAL_AUDIT: PlatformAuditEntry[] = [
  { id: 'aud-1', timestamp: '2026-12-04 09:42', actor: 'Siddharth Verma', action: 'Enabled feat-kds for Growth tier', target: 'Platform Entitlements', source: 'SuperAdmin Console', category: 'Platform' },
  { id: 'aud-2', timestamp: '2026-12-03 18:15', actor: 'Neha Kulkarni', action: 'Provisioned 14-day Enterprise trial', target: 'Taj Greens Eco Boutique Stay', source: 'Onboarding Desk', category: 'Provisioning' },
  { id: 'aud-3', timestamp: '2026-12-01 11:30', actor: 'System Billing', action: 'Renewed Growth subscription (₹6,999)', target: 'Spice Route Kitchens Franchise', source: 'Razorpay Autopay', category: 'Billing & Plans' },
];

@Injectable({
  providedIn: 'root',
})
export class PlatformAdminService {
  private readonly ADMINS_KEY = 'hospitalityos_v1_tenant_admins';
  private readonly AUDIT_KEY = 'hospitalityos_v1_platform_audit';
  private readonly PLANS_KEY = 'hospitalityos_v1_platform_plans';
  private readonly ANNOUNCE_KEY = 'hospitalityos_v1_platform_notice';
  private readonly INVOICES_KEY = 'hospitalityos_v1_platform_invoices';
  private readonly TEAM_KEY = 'hospitalityos_v1_platform_team';
  private readonly TICKETS_KEY = 'hospitalityos_v1_platform_tickets';
  private readonly OUTLETS_KEY = 'hospitalityos_v1_platform_outlets';
  private readonly INTEGRATIONS_KEY = 'hospitalityos_v1_platform_integrations';

  private readonly hospitality = inject(HospitalityService);
  private readonly entitlements = inject(EntitlementsService);
  private readonly demoAuth = inject(DemoAuthService);
  private readonly roleService = inject(RoleService);
  private readonly toast = inject(ToastService);

  readonly admins = signal<TenantAdmin[]>(this.loadAdmins());
  readonly auditLog = signal<PlatformAuditEntry[]>(this.loadAudit());
  readonly planConfigs = signal<PlatformPlanConfig[]>(this.loadPlans());
  readonly announcement = signal<PlatformAnnouncement>(this.loadAnnouncement());
  readonly invoices = signal<TenantInvoice[]>(this.loadInvoices());
  readonly platformTeam = signal<PlatformOperator[]>(this.loadPlatformTeam());
  readonly tickets = signal<PlatformTicket[]>(this.loadTickets());
  readonly tenantOutlets = signal<TenantOutlet[]>(this.loadTenantOutlets());
  readonly tenantIntegrations = signal<TenantIntegration[]>(this.loadTenantIntegrations());
  readonly previewTenantId = signal<string | null>(null);

  readonly tenants = computed(() =>
    this.hospitality.tenants().map((t) => {
      const meta = INITIAL_TENANT_META[t.id];
      return {
        ...meta,
        ...t,
        slug: t.slug || meta?.slug || this.slugify(t.name),
        city: t.city || meta?.city || 'Jaipur',
        format: t.format || meta?.format || 'Full-Service Dine-In',
        kycStatus: t.kycStatus || meta?.kycStatus || 'Verified',
      };
    })
  );

  readonly pendingOnboarding = computed(() =>
    this.tenants().filter((t) => t.kycStatus !== 'Verified' || t.status === 'Trial')
  );

  readonly openTicketsCount = computed(() =>
    this.tickets().filter((t) => t.status !== 'Resolved').length
  );

  readonly pendingInvoicesCount = computed(() =>
    this.invoices().filter((i) => i.status === 'Pending').length
  );

  readonly platformAlertsCount = computed(
    () => this.pendingOnboarding().length + this.openTicketsCount() + this.pendingInvoicesCount()
  );

  readonly billingMetrics = computed(() => {
    const allInv = this.invoices();
    const collectedRevenue = allInv
      .filter((i) => i.status === 'Paid')
      .reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
    const outstandingRevenue = allInv
      .filter((i) => i.status === 'Pending')
      .reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
    const total = this.tenants().length;
    const active = this.tenants().filter((t) => t.status === 'Active').length;
    const paidRatio = total ? Math.round((active / total) * 100) : 0;
    return { collectedRevenue, outstandingRevenue, paidRatio };
  });

  readonly gatewayHealth = computed(() => {
    const outlets = this.tenantOutlets();
    const onlineOutlets = outlets.filter((o) => o.status === 'Online').length;
    const totalTerminals = outlets.reduce((s, o) => s + (o.posTerminals || 0), 0);
    const syncedOutlets = outlets.filter((o) => o.swiggyZomatoSync).length;
    const degradedWebhooks = this.tenantIntegrations().filter((i) => i.aggregatorStatus === 'Degraded').length;
    return {
      onlineOutlets,
      totalOutletsCount: outlets.length,
      totalTerminals,
      syncedOutlets,
      degradedWebhooks,
    };
  });

  readonly fleetStats = computed(() => {
    const list = this.tenants();
    const active = list.filter((t) => t.status === 'Active');
    const trial = list.filter((t) => t.status === 'Trial');
    const suspended = list.filter((t) => t.status === 'Suspended');
    return {
      totalTenants: list.length,
      activeCount: active.length,
      trialCount: trial.length,
      suspendedCount: suspended.length,
      totalOutlets: list.reduce((sum, t) => sum + (Number(t.outletsCount) || 0), 0),
      totalUsers: list.reduce((sum, t) => sum + (Number(t.activeUsers) || 0), 0),
      mrr: active.reduce((sum, t) => sum + (Number(t.mrr) || 0), 0),
      trialPipelineMrr: trial.reduce((sum, t) => sum + this.planPrice(t.plan), 0),
    };
  });

  readonly planBreakdown = computed(() => {
    const list = this.tenants();
    const total = Math.max(1, list.length);
    return (['Starter', 'Growth', 'Enterprise'] as PlanName[]).map((plan) => {
      const matching = list.filter((t) => t.plan === plan);
      const activeMrr = matching.filter((t) => t.status === 'Active').reduce((s, t) => s + (Number(t.mrr) || 0), 0);
      return {
        plan,
        count: matching.length,
        percent: Math.round((matching.length / total) * 100),
        activeMrr,
      };
    });
  });

  readonly formatBreakdown = computed(() => {
    const counts = new Map<string, number>();
    for (const t of this.tenants()) {
      const key = t.format || 'Full-Service Dine-In';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([format, count]) => ({ format, count }))
      .sort((a, b) => b.count - a.count);
  });

  constructor() {
    this.demoAuth.registerAdminDisabledCheck((email) => {
      const match = this.admins().find((a) => a.email.toLowerCase() === email.toLowerCase());
      return !!match && !match.active;
    });
    this.demoAuth.registerPlatformDisabledCheck((email) => {
      const match = this.platformTeam().find((m) => m.email.toLowerCase() === email.toLowerCase());
      return !!match && !match.active;
    });
    this.roleService.registerPlatformModeHook((active) => {
      if (!active) this.previewTenantId.set(null);
    });
    this.demoAuth.registerSelfSignupHook((data) => this.recordSelfServiceSignup(data));
    this.hospitality.registerDemoReset(() => {
      try {
        localStorage.removeItem(this.ADMINS_KEY);
        localStorage.removeItem(this.AUDIT_KEY);
        localStorage.removeItem(this.PLANS_KEY);
        localStorage.removeItem(this.ANNOUNCE_KEY);
        localStorage.removeItem(this.INVOICES_KEY);
        localStorage.removeItem(this.TEAM_KEY);
        localStorage.removeItem(this.TICKETS_KEY);
        localStorage.removeItem(this.OUTLETS_KEY);
        localStorage.removeItem(this.INTEGRATIONS_KEY);
      } catch {}
      this.admins.set(INITIAL_ADMINS.map((a) => ({ ...a })));
      this.auditLog.set(INITIAL_AUDIT.map((e) => ({ ...e })));
      this.planConfigs.set(DEFAULT_PLANS.map((p) => ({ ...p })));
      this.announcement.set({ ...DEFAULT_ANNOUNCEMENT });
      this.invoices.set(INITIAL_INVOICES.map((i) => ({ ...i })));
      this.platformTeam.set(INITIAL_PLATFORM_TEAM.map((m) => ({ ...m })));
      this.tickets.set(INITIAL_TICKETS.map((t) => ({ ...t })));
      this.tenantOutlets.set(INITIAL_TENANT_OUTLETS.map((o) => ({ ...o })));
      this.tenantIntegrations.set(INITIAL_INTEGRATIONS.map((i) => ({ ...i })));
      this.previewTenantId.set(null);
    });
  }

  private loadTenantOutlets(): TenantOutlet[] {
    try {
      const raw = localStorage.getItem(this.OUTLETS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TenantOutlet[];
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch {}
    return INITIAL_TENANT_OUTLETS.map((o) => ({ ...o }));
  }

  private loadTenantIntegrations(): TenantIntegration[] {
    try {
      const raw = localStorage.getItem(this.INTEGRATIONS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TenantIntegration[];
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch {}
    return INITIAL_INTEGRATIONS.map((i) => ({ ...i }));
  }

  private saveTenantOutlets(next: TenantOutlet[]) {
    this.tenantOutlets.set(next);
    try {
      localStorage.setItem(this.OUTLETS_KEY, JSON.stringify(next));
    } catch {}
  }

  private saveTenantIntegrations(next: TenantIntegration[]) {
    this.tenantIntegrations.set(next);
    try {
      localStorage.setItem(this.INTEGRATIONS_KEY, JSON.stringify(next));
    } catch {}
  }

  private loadPlatformTeam(): PlatformOperator[] {
    try {
      const raw = localStorage.getItem(this.TEAM_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PlatformOperator[];
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch {}
    return INITIAL_PLATFORM_TEAM.map((m) => ({ ...m }));
  }

  private loadTickets(): PlatformTicket[] {
    try {
      const raw = localStorage.getItem(this.TICKETS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PlatformTicket[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return INITIAL_TICKETS.map((t) => ({ ...t }));
  }

  private savePlatformTeam(next: PlatformOperator[]) {
    this.platformTeam.set(next);
    try {
      localStorage.setItem(this.TEAM_KEY, JSON.stringify(next));
    } catch {}
  }

  private saveTickets(next: PlatformTicket[]) {
    this.tickets.set(next);
    try {
      localStorage.setItem(this.TICKETS_KEY, JSON.stringify(next));
    } catch {}
  }

  private loadPlans(): PlatformPlanConfig[] {
    try {
      const raw = localStorage.getItem(this.PLANS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PlatformPlanConfig[];
        if (Array.isArray(parsed) && parsed.length === 3) return parsed;
      }
    } catch {}
    return DEFAULT_PLANS.map((p) => ({ ...p }));
  }

  private loadAnnouncement(): PlatformAnnouncement {
    try {
      const raw = localStorage.getItem(this.ANNOUNCE_KEY);
      if (raw) return { ...DEFAULT_ANNOUNCEMENT, ...(JSON.parse(raw) as PlatformAnnouncement) };
    } catch {}
    return { ...DEFAULT_ANNOUNCEMENT };
  }

  private loadInvoices(): TenantInvoice[] {
    try {
      const raw = localStorage.getItem(this.INVOICES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TenantInvoice[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return INITIAL_INVOICES.map((i) => ({ ...i }));
  }

  planPrice(plan: PlanName): number {
    return this.planConfigs().find((p) => p.id === plan)?.monthlyPrice ?? PLAN_MRR[plan];
  }

  validatePlanConfigs(configs: PlatformPlanConfig[]): {
    valid: boolean;
    fieldErrors: Record<string, string>;
    summary: string[];
  } {
    const fieldErrors: Record<string, string> = {};
    const summary: string[] = [];

    const addErr = (key: string, msg: string) => {
      if (!fieldErrors[key]) fieldErrors[key] = msg;
      if (!summary.includes(msg)) summary.push(msg);
    };

    const parseCap = (raw: unknown, key: string, label: string, max: number): number | null => {
      if (raw === null || raw === undefined || raw === '' || Number(raw) === 0) {
        if (typeof raw === 'string' && raw.trim() !== '' && Number.isNaN(Number(raw))) {
          addErr(key, `${label}: Enter a whole number or 0 for Unlimited.`);
          return null;
        }
        return null;
      }
      const num = Number(raw);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
        addErr(key, `${label}: Use a positive whole number (or 0 for Unlimited).`);
        return null;
      }
      if (num > max) {
        addErr(key, `${label}: Maximum allowed is ${max.toLocaleString('en-IN')}.`);
        return null;
      }
      return num;
    };

    for (const tier of configs) {
      const pRaw: unknown = tier.monthlyPrice;
      const priceKey = `${tier.id}.monthlyPrice`;
      if (pRaw === null || pRaw === undefined || pRaw === '') {
        addErr(priceKey, `${tier.id} Monthly ₹ is required (enter 0 or above).`);
      } else {
        const p = Number(pRaw);
        if (!Number.isFinite(p) || !Number.isInteger(p) || p < 0) {
          addErr(priceKey, `${tier.id} Monthly ₹ must be a non-negative whole rupee amount.`);
        } else if (p > 500000) {
          addErr(priceKey, `${tier.id} Monthly ₹ cannot exceed ₹5,00,000.`);
        }
      }
      parseCap(tier.outletsCap, `${tier.id}.outletsCap`, `${tier.id} Outlets Cap`, 10000);
      parseCap(tier.staffSeatsCap, `${tier.id}.staffSeatsCap`, `${tier.id} Staff Seats`, 50000);
      parseCap(tier.monthlyOrdersCap, `${tier.id}.monthlyOrdersCap`, `${tier.id} Orders / Mo`, 10000000);
    }

    const byId = new Map(configs.map((c) => [c.id, c]));
    const starter = byId.get('Starter');
    const growth = byId.get('Growth');
    const enterprise = byId.get('Enterprise');

    const capWeight = (v: unknown) => (v === null || v === undefined || v === '' || Number(v) === 0 ? Infinity : Number(v));

    if (starter && growth) {
      if (Number.isFinite(Number(starter.monthlyPrice)) && Number.isFinite(Number(growth.monthlyPrice)) && Number(starter.monthlyPrice) > Number(growth.monthlyPrice)) {
        const msg = 'Starter Monthly ₹ cannot exceed Growth Monthly ₹.';
        addErr('Starter.monthlyPrice', msg);
        addErr('Growth.monthlyPrice', msg);
      }
      for (const [field, label] of [
        ['outletsCap', 'Outlets Cap'],
        ['staffSeatsCap', 'Staff Seats'],
        ['monthlyOrdersCap', 'Orders / Mo'],
      ] as const) {
        if (capWeight(starter[field]) > capWeight(growth[field])) {
          const msg = `Starter ${label} cannot exceed Growth ${label}.`;
          addErr(`Starter.${field}`, msg);
          addErr(`Growth.${field}`, msg);
        }
      }
    }

    if (growth && enterprise) {
      if (Number.isFinite(Number(growth.monthlyPrice)) && Number.isFinite(Number(enterprise.monthlyPrice)) && Number(growth.monthlyPrice) > Number(enterprise.monthlyPrice)) {
        const msg = 'Growth Monthly ₹ cannot exceed Enterprise Monthly ₹.';
        addErr('Growth.monthlyPrice', msg);
        addErr('Enterprise.monthlyPrice', msg);
      }
      for (const [field, label] of [
        ['outletsCap', 'Outlets Cap'],
        ['staffSeatsCap', 'Staff Seats'],
        ['monthlyOrdersCap', 'Orders / Mo'],
      ] as const) {
        if (capWeight(growth[field]) > capWeight(enterprise[field])) {
          const msg = `Growth ${label} cannot exceed Enterprise ${label}.`;
          addErr(`Growth.${field}`, msg);
          addErr(`Enterprise.${field}`, msg);
        }
      }
    }

    return { valid: summary.length === 0, fieldErrors, summary };
  }

  savePlanConfigs(configs: PlatformPlanConfig[]): { success: boolean; error?: string } {
    const check = this.validatePlanConfigs(configs);
    if (!check.valid) {
      this.toast.error('Invalid Plan Configuration', check.summary[0]);
      return { success: false, error: check.summary[0] };
    }
    const clean = configs.map((c) => ({
      ...c,
      monthlyPrice: Math.round(Number(c.monthlyPrice)),
      outletsCap: c.outletsCap === null || c.outletsCap === undefined || Number(c.outletsCap) <= 0 ? null : Math.round(Number(c.outletsCap)),
      staffSeatsCap: c.staffSeatsCap === null || c.staffSeatsCap === undefined || Number(c.staffSeatsCap) <= 0 ? null : Math.round(Number(c.staffSeatsCap)),
      monthlyOrdersCap: c.monthlyOrdersCap === null || c.monthlyOrdersCap === undefined || Number(c.monthlyOrdersCap) <= 0 ? null : Math.round(Number(c.monthlyOrdersCap)),
    }));
    this.planConfigs.set(clean);
    try {
      localStorage.setItem(this.PLANS_KEY, JSON.stringify(clean));
    } catch {}
    const updatedTenants = this.hospitality.tenants().map((t) => ({
      ...t,
      mrr: t.status === 'Active' ? (clean.find((p) => p.id === t.plan)?.monthlyPrice ?? t.mrr) : 0,
    }));
    this.saveTenants(updatedTenants);
    this.recordAudit('Updated SaaS plan pricing & quotas', 'All Plan Tiers', 'Plans Manager', 'Billing & Plans');
    this.toast.success('Plans Saved', 'Plan pricing and quotas updated across active subscribers.');
    return { success: true };
  }

  resetPlanConfigs(): { success: boolean; error?: string } {
    return this.savePlanConfigs(DEFAULT_PLANS.map((p) => ({ ...p })));
  }

  saveAnnouncement(next: PlatformAnnouncement) {
    const clean: PlatformAnnouncement = {
      enabled: next.enabled,
      title: next.title.trim() || DEFAULT_ANNOUNCEMENT.title,
      message: next.message.trim() || DEFAULT_ANNOUNCEMENT.message,
      severity: next.severity === 'warning' ? 'warning' : 'info',
    };
    this.announcement.set(clean);
    try {
      localStorage.setItem(this.ANNOUNCE_KEY, JSON.stringify(clean));
    } catch {}
    this.recordAudit(clean.enabled ? `Published broadcast: ${clean.title}` : 'Cleared platform broadcast banner', 'All Restaurants', 'Broadcast Desk', 'Platform');
    this.toast.info(clean.enabled ? 'Broadcast Live' : 'Broadcast Paused', clean.enabled ? 'Banner is visible across tenant desks.' : 'Platform notice hidden.');
  }

  invoicesForTenant(tenantId: string): TenantInvoice[] {
    return this.invoices().filter((i) => i.tenantId === tenantId);
  }

  recordInvoice(tenantId: string, status: 'Paid' | 'Pending' = 'Paid') {
    const t = this.tenants().find((item) => item.id === tenantId);
    if (!t) return;
    const amount = this.planPrice(t.plan);
    const inv: TenantInvoice = {
      id: 'inv-' + Date.now() + '-' + Math.floor(Math.random() * 999),
      tenantId,
      invoiceNumber: `SAAS-${new Date().getFullYear()}-${Math.floor(1200 + Math.random() * 8000)}`,
      plan: t.plan,
      amount,
      status,
      issuedDate: new Date().toISOString().slice(0, 10),
    };
    const next = [inv, ...this.invoices()];
    this.invoices.set(next);
    try {
      localStorage.setItem(this.INVOICES_KEY, JSON.stringify(next));
    } catch {}
    if (status === 'Paid' && t.status !== 'Active') {
      this.updateTenant(tenantId, { status: 'Active', kycStatus: 'Verified' });
    }
    this.recordAudit(
      `Issued ${status.toLowerCase()} invoice ${inv.invoiceNumber} (₹${amount})`,
      t.name,
      'Billing Ledger',
      'Billing & Plans'
    );
    this.toast.success(status === 'Paid' ? 'Invoice Recorded' : 'Invoice Issued', `${inv.invoiceNumber} (${status}) for ₹${amount}.`);
  }

  generateMonthlyRenewalBatch(): number {
    const pendingByTenant = new Set(this.invoices().filter((i) => i.status === 'Pending').map((i) => i.tenantId));
    const targets = this.tenants().filter((t) => t.status === 'Active' && !pendingByTenant.has(t.id));
    if (!targets.length) {
      this.toast.info('Renewal Batch Up To Date', 'All active restaurants already have a current cycle invoice queued.');
      return 0;
    }
    const today = new Date().toISOString().slice(0, 10);
    const created: TenantInvoice[] = targets.map((t, idx) => ({
      id: `inv-${Date.now()}-${idx}`,
      tenantId: t.id,
      invoiceNumber: `SAAS-${new Date().getFullYear()}-${Math.floor(1200 + Math.random() * 8000)}`,
      plan: t.plan,
      amount: this.planPrice(t.plan),
      status: 'Pending',
      issuedDate: today,
    }));
    const next = [...created, ...this.invoices()];
    this.invoices.set(next);
    try {
      localStorage.setItem(this.INVOICES_KEY, JSON.stringify(next));
    } catch {}
    this.recordAudit(`Generated ${created.length} pending monthly SaaS renewal invoices`, 'Active Subscribers', 'Billing Batch', 'Billing & Plans');
    this.toast.success('Renewal Batch Created', `Queued ${created.length} pending SaaS invoices.`);
    return created.length;
  }

  markInvoicePaid(invoiceId: string) {
    let targetInv: TenantInvoice | undefined;
    const next = this.invoices().map((inv) => {
      if (inv.id !== invoiceId || inv.status === 'Paid') return inv;
      targetInv = { ...inv, status: 'Paid' };
      return targetInv;
    });
    if (!targetInv) return;
    this.invoices.set(next);
    try {
      localStorage.setItem(this.INVOICES_KEY, JSON.stringify(next));
    } catch {}
    const tenantName = this.tenants().find((t) => t.id === targetInv!.tenantId)?.name || targetInv.tenantId;
    this.recordAudit(`Settled invoice ${targetInv.invoiceNumber} (₹${targetInv.amount})`, tenantName, 'Billing Ledger', 'Billing & Plans');
    this.toast.success('Invoice Paid', `${targetInv.invoiceNumber} marked as Paid.`);
  }

  quotaSummaryFor(tenant: Tenant): {
    outletsUsed: number;
    outletsCap: number | null;
    seatsUsed: number;
    seatsCap: number | null;
  } {
    const plan = this.planConfigs().find((p) => p.id === tenant.plan);
    return {
      outletsUsed: Number(tenant.outletsCount) || 1,
      outletsCap: tenant.outletQuotaOverride ?? plan?.outletsCap ?? null,
      seatsUsed: Number(tenant.activeUsers) || 1,
      seatsCap: tenant.seatQuotaOverride ?? plan?.staffSeatsCap ?? null,
    };
  }

  addPlatformOperator(input: { name: string; email: string; role: PlatformOpsRole; title: string }): { success: boolean; error?: string } {
    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    if (!name || !email) {
      return { success: false, error: 'Name and work email are required.' };
    }
    if (this.platformTeam().some((m) => m.email.toLowerCase() === email)) {
      return { success: false, error: 'A platform operator with this email already exists.' };
    }
    const authRes = this.demoAuth.provisionPlatformOperatorAccount({ name, email });
    if (!authRes.success) return authRes;

    const created: PlatformOperator = {
      id: 'plat-' + Date.now(),
      name,
      email,
      role: input.role || 'Support Ops',
      title: input.title.trim() || input.role || 'Platform Specialist',
      active: true,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    this.savePlatformTeam([created, ...this.platformTeam()]);
    this.recordAudit(`Added platform operator ${created.name} (${created.role})`, created.email, 'Platform Team', 'Admin Security');
    this.toast.success('Platform Operator Added', `${created.name} added to Platform Team (non-operator).`);
    return { success: true };
  }

  togglePlatformOperatorActive(id: string) {
    const target = this.platformTeam().find((m) => m.id === id);
    if (!target) return;
    if (target.id === 'plat-1' && target.active) {
      this.toast.error('Protected Account', 'Primary Super Admin cannot be deactivated.');
      return;
    }
    const next = this.platformTeam().map((m) => (m.id === id ? { ...m, active: !m.active } : m));
    this.savePlatformTeam(next);
    this.recordAudit(`${target.active ? 'Disabled' : 'Enabled'} platform operator ${target.name}`, target.email, 'Platform Team', 'Admin Security');
    this.toast.info('Platform Operator Updated', `${target.name} is now ${target.active ? 'Inactive' : 'Active'}.`);
  }

  switchActivePlatformOperator(member: PlatformOperator) {
    if (!member.active) {
      this.toast.error('Disabled Account', 'Enable this platform team account before switching.');
      return;
    }
    this.roleService.switchToPlatformAdmin({
      name: member.name,
      title: `${member.role} · ${member.title}`,
    });
  }

  updateTicketStatus(ticketId: string, status: PlatformTicket['status']) {
    let updatedTicket: PlatformTicket | undefined;
    const next = this.tickets().map((t) => {
      if (t.id !== ticketId) return t;
      updatedTicket = { ...t, status };
      return updatedTicket;
    });
    if (!updatedTicket) return;
    this.saveTickets(next);
    const tenantName = this.tenants().find((t) => t.id === updatedTicket!.tenantId)?.name || updatedTicket.tenantId;
    this.recordAudit(`Marked ticket "${updatedTicket.subject}" as ${status}`, tenantName, 'Support Desk', 'Support');
    this.toast.info('Ticket Updated', `Escalation status changed to ${status}.`);
  }

  createTicket(input: {
    tenantId: string;
    subject: string;
    category: PlatformTicket['category'];
    priority: PlatformTicket['priority'];
    assignee: string;
  }): { success: boolean; error?: string } {
    const subject = input.subject.trim();
    if (!input.tenantId || !subject) {
      return { success: false, error: 'Restaurant and escalation subject are required.' };
    }
    const created: PlatformTicket = {
      id: 'tkt-' + Date.now(),
      tenantId: input.tenantId,
      subject,
      category: input.category || 'Hardware',
      priority: input.priority || 'Normal',
      status: 'Open',
      createdAt: `${new Date().toISOString().slice(0, 10)} ${new Date().toTimeString().slice(0, 5)}`,
      assignee: input.assignee || 'Siddharth Verma',
    };
    this.saveTickets([created, ...this.tickets()]);
    const tenantName = this.tenants().find((t) => t.id === input.tenantId)?.name || input.tenantId;
    this.recordAudit(`Logged escalation: ${created.subject}`, tenantName, 'Support Desk', 'Support');
    this.toast.success('Escalation Logged', `Ticket created for ${tenantName}.`);
    return { success: true };
  }

  outletsForTenant(tenantId: string): TenantOutlet[] {
    return this.tenantOutlets().filter((o) => o.tenantId === tenantId);
  }

  provisionTenantOutlet(
    tenantId: string,
    input: { name: string; city: string; code: string; posTerminals: number }
  ): { success: boolean; error?: string } {
    const tenant = this.tenants().find((t) => t.id === tenantId);
    if (!tenant) return { success: false, error: 'Restaurant not found.' };
    const name = input.name.trim();
    if (!name) return { success: false, error: 'Outlet name is required.' };
    const quota = this.quotaSummaryFor(tenant);
    const currentOutlets = Math.max(quota.outletsUsed, this.outletsForTenant(tenantId).length);
    if (quota.outletsCap !== null && currentOutlets >= quota.outletsCap) {
      return {
        success: false,
        error: `Outlet quota reached (${currentOutlets}/${quota.outletsCap} on ${tenant.plan}). Increase Outlet Cap Override first.`,
      };
    }
    const created: TenantOutlet = {
      id: 'to-' + Date.now(),
      tenantId,
      name,
      city: input.city.trim() || tenant.city || 'Jaipur',
      code: (input.code.trim() || `OUT-${Math.floor(10 + Math.random() * 89)}`).toUpperCase(),
      status: 'Online',
      posTerminals: Math.max(1, Number(input.posTerminals) || 2),
      swiggyZomatoSync: true,
      lastHeartbeat: 'Just now',
    };
    this.saveTenantOutlets([created, ...this.tenantOutlets()]);
    this.updateTenant(tenantId, { outletsCount: Math.max(tenant.outletsCount + 1, this.outletsForTenant(tenantId).length) });
    this.recordAudit(`Provisioned outlet ${created.name} (${created.code})`, tenant.name, 'Outlet Provisioning', 'Provisioning');
    this.toast.success('Outlet Provisioned', `${created.name} added under ${tenant.name}.`);
    return { success: true };
  }

  toggleTenantOutletStatus(outletId: string, nextStatus: TenantOutlet['status']) {
    let target: TenantOutlet | undefined;
    const next = this.tenantOutlets().map((o) => {
      if (o.id !== outletId) return o;
      target = { ...o, status: nextStatus, lastHeartbeat: nextStatus === 'Online' ? 'Just now' : o.lastHeartbeat };
      return target;
    });
    if (!target) return;
    this.saveTenantOutlets(next);
    const tenantName = this.tenants().find((t) => t.id === target!.tenantId)?.name || target.tenantId;
    this.recordAudit(`Set outlet ${target.name} to ${nextStatus}`, tenantName, 'Platform Health', 'Platform');
    this.toast.info('Outlet Status Updated', `${target.name} is now ${nextStatus}.`);
  }

  toggleOutletAggregatorSync(outletId: string) {
    let target: TenantOutlet | undefined;
    const next = this.tenantOutlets().map((o) => {
      if (o.id !== outletId) return o;
      target = { ...o, swiggyZomatoSync: !o.swiggyZomatoSync };
      return target;
    });
    if (!target) return;
    this.saveTenantOutlets(next);
    const tenantName = this.tenants().find((t) => t.id === target!.tenantId)?.name || target.tenantId;
    this.recordAudit(`${target.swiggyZomatoSync ? 'Enabled' : 'Paused'} aggregator sync on ${target.name}`, tenantName, 'Integrations', 'Platform');
    this.toast.info('Aggregator Sync Updated', `${target.name}: Swiggy/Zomato sync ${target.swiggyZomatoSync ? 'ON' : 'OFF'}.`);
  }

  integrationForTenant(tenantId: string): TenantIntegration {
    return (
      this.tenantIntegrations().find((i) => i.tenantId === tenantId) || {
        tenantId,
        publicKey: `hos_live_${tenantId.replace(/[^a-z0-9]/gi, '')}_demo`,
        webhookUrl: '',
        webhookEnabled: false,
        aggregatorStatus: 'Synced',
        lastPosPing: '2m ago',
      }
    );
  }

  regenerateTenantApiKey(tenantId: string) {
    const newKey = `hos_live_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString().slice(-4)}`;
    const exists = this.tenantIntegrations().some((i) => i.tenantId === tenantId);
    const next = exists
      ? this.tenantIntegrations().map((i) => (i.tenantId === tenantId ? { ...i, publicKey: newKey } : i))
      : [...this.tenantIntegrations(), { ...this.integrationForTenant(tenantId), publicKey: newKey }];
    this.saveTenantIntegrations(next);
    const tenantName = this.tenants().find((t) => t.id === tenantId)?.name || tenantId;
    this.recordAudit(`Rotated API public key for ${tenantName}`, tenantName, 'API & Webhooks', 'Admin Security');
    this.toast.success('API Key Rotated', `New key issued for ${tenantName}.`);
  }

  saveTenantWebhook(tenantId: string, webhookUrl: string, webhookEnabled: boolean) {
    const cleanUrl = webhookUrl.trim();
    const exists = this.tenantIntegrations().some((i) => i.tenantId === tenantId);
    const next = exists
      ? this.tenantIntegrations().map((i) =>
          i.tenantId === tenantId
            ? { ...i, webhookUrl: cleanUrl, webhookEnabled, aggregatorStatus: (webhookEnabled ? 'Synced' : 'Paused') as TenantIntegration['aggregatorStatus'] }
            : i
        )
      : [
          ...this.tenantIntegrations(),
          { ...this.integrationForTenant(tenantId), webhookUrl: cleanUrl, webhookEnabled },
        ];
    this.saveTenantIntegrations(next);
    const tenantName = this.tenants().find((t) => t.id === tenantId)?.name || tenantId;
    this.recordAudit(`Updated webhook settings (${webhookEnabled ? 'Enabled' : 'Disabled'})`, tenantName, 'API & Webhooks', 'Platform');
    this.toast.success('Webhook Saved', `Webhook settings saved for ${tenantName}.`);
  }

  bulkUpdateStatus(tenantIds: string[], nextStatus: Tenant['status']) {
    if (!tenantIds.length) return;
    const set = new Set(tenantIds);
    const next = this.hospitality.tenants().map((t) => {
      if (!set.has(t.id)) return t;
      return {
        ...t,
        status: nextStatus,
        mrr: nextStatus === 'Active' ? this.planPrice(t.plan) : 0,
      };
    });
    this.saveTenants(next);
    this.recordAudit(`Bulk set ${tenantIds.length} restaurants to ${nextStatus}`, `${tenantIds.length} Restaurants`, 'Bulk Fleet Actions', 'Billing & Plans');
    this.toast.success('Bulk Update Complete', `${tenantIds.length} restaurants updated to ${nextStatus}.`);
  }

  bulkExtendTrial(tenantIds: string[], days = 14) {
    if (!tenantIds.length) return;
    const set = new Set(tenantIds);
    const next = this.hospitality.tenants().map((t) => {
      if (!set.has(t.id)) return t;
      const base = t.trialEndsAt ? new Date(t.trialEndsAt) : new Date();
      base.setDate(base.getDate() + days);
      return {
        ...t,
        status: 'Trial' as const,
        mrr: 0,
        trialEndsAt: base.toISOString().slice(0, 10),
      };
    });
    this.saveTenants(next);
    this.recordAudit(`Extended trials +${days}d for ${tenantIds.length} restaurants`, `${tenantIds.length} Restaurants`, 'Bulk Fleet Actions', 'Provisioning');
    this.toast.success('Trials Extended', `Added +${days} days for ${tenantIds.length} selected restaurants.`);
  }

  trialDaysRemaining(trialEndsAt?: string): number | null {
    if (!trialEndsAt) return null;
    const end = new Date(trialEndsAt + 'T23:59:59').getTime();
    if (Number.isNaN(end)) return null;
    return Math.ceil((end - Date.now()) / (1000 * 60 * 60 * 24));
  }

  verifyTenantKyc(tenantId: string, status: 'Verified' | 'Needs Review' = 'Verified') {
    const t = this.tenants().find((item) => item.id === tenantId);
    if (!t) return;
    const next = this.hospitality.tenants().map((row) => (row.id === tenantId ? { ...row, kycStatus: status } : row));
    this.saveTenants(next);
    this.recordAudit(`Set KYC/Onboarding status to ${status}`, t.name, 'Onboarding Review', 'Provisioning');
    this.toast.success('KYC Updated', `${t.name} marked as ${status}.`);
  }

  removeTenant(tenantId: string): boolean {
    if (tenantId === 'ten-1') {
      this.toast.error('Protected Tenant', 'Primary demo restaurant cannot be deleted.');
      return false;
    }
    const target = this.tenants().find((t) => t.id === tenantId);
    if (!target) return false;
    this.saveTenants(this.hospitality.tenants().filter((t) => t.id !== tenantId));
    this.saveAdmins(this.admins().filter((a) => a.tenantId !== tenantId));
    this.recordAudit(`Archived & removed restaurant (${target.slug})`, target.name, 'SuperAdmin Console', 'Provisioning');
    this.toast.warning('Restaurant Removed', `${target.name} removed from directory.`);
    return true;
  }

  private recordSelfServiceSignup(data: { name: string; restaurantName: string; email: string; pin: string }): string {
    const tenantId = 'ten-' + Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const trialDate = new Date();
    trialDate.setDate(trialDate.getDate() + 14);
    const newTenant: Tenant = {
      id: tenantId,
      name: data.restaurantName,
      slug: this.slugify(data.restaurantName),
      legalEntity: `${data.restaurantName} Hospitality`,
      city: 'Jaipur',
      format: 'Full-Service Dine-In',
      plan: 'Growth',
      status: 'Trial',
      outletsCount: 1,
      activeUsers: 1,
      mrr: 0,
      joinedDate: today,
      trialEndsAt: trialDate.toISOString().slice(0, 10),
      contactEmail: data.email,
      primaryAdminName: data.name,
      primaryAdminPhone: '+91 98290 00000',
      kycStatus: 'Pending',
    };
    const newAdmin: TenantAdmin = {
      id: 'adm-' + Date.now(),
      tenantId,
      name: data.name,
      email: data.email,
      phone: '+91 98290 00000',
      title: 'Owner (Self-Registered)',
      pin: data.pin,
      active: true,
      isPrimary: true,
      createdAt: today,
    };
    this.saveTenants([newTenant, ...this.hospitality.tenants()]);
    this.saveAdmins([newAdmin, ...this.admins()]);
    this.recordAudit(`Self-service registration (${data.email})`, newTenant.name, 'Public /register');
    return tenantId;
  }

  private loadAdmins(): TenantAdmin[] {
    try {
      const raw = localStorage.getItem(this.ADMINS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TenantAdmin[];
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch {}
    return INITIAL_ADMINS.map((a) => ({ ...a }));
  }

  private loadAudit(): PlatformAuditEntry[] {
    try {
      const raw = localStorage.getItem(this.AUDIT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PlatformAuditEntry[];
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch {}
    return INITIAL_AUDIT.map((e) => ({ ...e }));
  }

  private saveAdmins(next: TenantAdmin[]) {
    this.admins.set(next);
    try {
      localStorage.setItem(this.ADMINS_KEY, JSON.stringify(next));
    } catch {}
  }

  private saveTenants(next: Tenant[]) {
    this.hospitality.tenants.set(next);
    try {
      localStorage.setItem('hospitalityos_v1_tenants', JSON.stringify(next));
    } catch {}
  }

  recordAudit(
    action: string,
    target: string,
    source = 'SuperAdmin Console',
    category: PlatformAuditEntry['category'] = 'Platform'
  ) {
    const now = new Date();
    const stamp = `${now.toISOString().slice(0, 10)} ${now.toTimeString().slice(0, 5)}`;
    const entry: PlatformAuditEntry = {
      id: 'aud-' + Date.now(),
      timestamp: stamp,
      actor: this.roleService.currentUser().name,
      action,
      target,
      source,
      category,
    };
    const next = [entry, ...this.auditLog()].slice(0, 40);
    this.auditLog.set(next);
    try {
      localStorage.setItem(this.AUDIT_KEY, JSON.stringify(next));
    } catch {}
  }

  slugify(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  adminsForTenant(tenantId: string): TenantAdmin[] {
    return this.admins().filter((a) => a.tenantId === tenantId);
  }

  registerTenantAndAdmin(input: {
    name: string;
    slug: string;
    legalEntity: string;
    city: string;
    format: string;
    plan: PlanName;
    startAsTrial: boolean;
    outletsCount: number;
    adminName: string;
    adminEmail: string;
    adminPhone: string;
    adminPassword: string;
    adminPin: string;
  }): { success: boolean; error?: string; tenant?: Tenant } {
    if (!this.roleService.isPlatformAdmin() || !this.hospitality.isSuperAdmin()) {
      return { success: false, error: 'Open Platform Super Admin mode first.' };
    }
    const name = input.name.trim();
    const slug = this.slugify(input.slug || name);
    const adminEmail = input.adminEmail.trim().toLowerCase();
    const adminName = input.adminName.trim();

    if (!name || !slug || !adminName || !adminEmail) {
      return { success: false, error: 'Restaurant name, slug, admin name, and admin email are required.' };
    }
    if (this.tenants().some((t) => t.slug === slug)) {
      return { success: false, error: `Slug "${slug}" is already registered.` };
    }
    if (!/^\d{4}$/.test(input.adminPin) || input.adminPin === '0000' || input.adminPin === '1234') {
      return { success: false, error: 'Admin PIN must be 4 digits (other than 0000 or 1234).' };
    }
    if (this.admins().some((a) => a.pin === input.adminPin)) {
      return { success: false, error: 'That 4-digit PIN is already assigned to another restaurant admin.' };
    }

    const tenantId = 'ten-' + Date.now();
    const authRes = this.demoAuth.provisionTenantAdminAccount({
      name: adminName,
      email: adminEmail,
      password: input.adminPassword,
      restaurantName: name,
      tenantId,
      pin: input.adminPin,
    });
    if (!authRes.success) {
      return { success: false, error: authRes.error };
    }

    const today = new Date().toISOString().slice(0, 10);
    const trialDate = new Date();
    trialDate.setDate(trialDate.getDate() + 14);

    const newTenant: Tenant = {
      id: tenantId,
      name,
      slug,
      legalEntity: input.legalEntity.trim() || `${name} Hospitality Pvt Ltd`,
      city: input.city.trim() || 'Jaipur',
      format: input.format || 'Full-Service Dine-In',
      plan: input.plan,
      status: input.startAsTrial ? 'Trial' : 'Active',
      outletsCount: Math.max(1, Number(input.outletsCount) || 1),
      activeUsers: 1,
      mrr: input.startAsTrial ? 0 : this.planPrice(input.plan),
      joinedDate: today,
      trialEndsAt: input.startAsTrial ? trialDate.toISOString().slice(0, 10) : undefined,
      contactEmail: adminEmail,
      primaryAdminName: adminName,
      primaryAdminPhone: input.adminPhone.trim() || '+91 98290 00000',
      kycStatus: 'Verified',
    };

    const newAdmin: TenantAdmin = {
      id: 'adm-' + Date.now(),
      tenantId,
      name: adminName,
      email: adminEmail,
      phone: newTenant.primaryAdminPhone || '',
      title: 'Owner & Primary Admin',
      pin: input.adminPin,
      active: true,
      isPrimary: true,
      createdAt: today,
    };

    this.saveTenants([newTenant, ...this.hospitality.tenants()]);
    this.saveAdmins([newAdmin, ...this.admins()]);
    this.recordAudit(
      `Registered ${newTenant.plan} ${newTenant.status.toLowerCase()} restaurant + primary admin (${adminEmail})`,
      newTenant.name,
      'SuperAdmin Console',
      'Provisioning'
    );
    this.toast.success('Restaurant Registered', `${newTenant.name} and admin ${adminName} are ready.`);
    return { success: true, tenant: newTenant };
  }

  updateTenant(
    tenantId: string,
    patch: Partial<Pick<Tenant, 'name' | 'legalEntity' | 'city' | 'format' | 'plan' | 'status' | 'trialEndsAt' | 'suspendedReason' | 'outletQuotaOverride' | 'seatQuotaOverride' | 'outletsCount' | 'kycStatus'>>
  ): boolean {
    let targetName = '';
    const next = this.hospitality.tenants().map((t) => {
      if (t.id !== tenantId) return t;
      targetName = patch.name?.trim() || t.name;
      const nextPlan = patch.plan || t.plan;
      const nextStatus = patch.status || t.status;
      const nextMrr = nextStatus === 'Active' ? this.planPrice(nextPlan) : 0;
      return {
        ...t,
        ...patch,
        name: targetName,
        plan: nextPlan,
        status: nextStatus,
        mrr: nextMrr,
      };
    });
    this.saveTenants(next);
    if (targetName) {
      this.recordAudit(`Updated tenant settings (${patch.plan || ''} ${patch.status || ''})`.trim(), targetName, 'SuperAdmin Console', 'Billing & Plans');
      this.toast.success('Restaurant Updated', `${targetName} changes saved.`);
    }
    return true;
  }

  extendTrial(tenantId: string, days = 14) {
    const t = this.tenants().find((item) => item.id === tenantId);
    if (!t) return;
    const base = t.trialEndsAt ? new Date(t.trialEndsAt) : new Date();
    base.setDate(base.getDate() + days);
    this.updateTenant(tenantId, { status: 'Trial', trialEndsAt: base.toISOString().slice(0, 10) });
  }

  addCoAdmin(tenantId: string, draft: { name: string; email: string; phone: string; title: string; pin: string }): { success: boolean; error?: string } {
    const tenant = this.tenants().find((t) => t.id === tenantId);
    if (!tenant) return { success: false, error: 'Restaurant not found.' };
    if (!draft.name.trim() || !draft.email.trim()) return { success: false, error: 'Name and email are required.' };
    if (!/^\d{4}$/.test(draft.pin) || draft.pin === '0000' || draft.pin === '1234') {
      return { success: false, error: 'Use a unique 4-digit PIN (not 0000 or 1234).' };
    }
    if (this.admins().some((a) => a.pin === draft.pin)) {
      return { success: false, error: 'PIN is already in use by another admin.' };
    }
    const authRes = this.demoAuth.provisionTenantAdminAccount({
      name: draft.name,
      email: draft.email,
      password: 'Password@123',
      restaurantName: tenant.name,
      tenantId,
      pin: draft.pin,
    });
    if (!authRes.success) return authRes;

    const created: TenantAdmin = {
      id: 'adm-' + Date.now(),
      tenantId,
      name: draft.name.trim(),
      email: draft.email.trim().toLowerCase(),
      phone: draft.phone.trim() || '+91 98290 00000',
      title: draft.title.trim() || 'Outlet Admin',
      pin: draft.pin,
      active: true,
      isPrimary: false,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    this.saveAdmins([created, ...this.admins()]);
    this.saveTenants(
      this.hospitality.tenants().map((t) => (t.id === tenantId ? { ...t, activeUsers: t.activeUsers + 1 } : t))
    );
    this.recordAudit(`Added co-admin ${created.name} (${created.email})`, tenant.name, 'SuperAdmin Console', 'Admin Security');
    this.toast.success('Admin Added', `${created.name} can now sign in (default pass: Password@123).`);
    return { success: true };
  }

  resetAdminPin(adminId: string, newPin: string): boolean {
    if (!/^\d{4}$/.test(newPin) || newPin === '0000' || newPin === '1234') {
      this.toast.error('Invalid PIN', 'Choose 4 digits other than 0000 or 1234.');
      return false;
    }
    if (this.admins().some((a) => a.id !== adminId && a.pin === newPin)) {
      this.toast.error('Duplicate PIN', 'Another admin already uses that PIN.');
      return false;
    }
    let email = '';
    let adminName = '';
    const next = this.admins().map((a) => {
      if (a.id !== adminId) return a;
      email = a.email;
      adminName = a.name;
      return { ...a, pin: newPin };
    });
    this.saveAdmins(next);
    if (email) this.demoAuth.updateAccountPin(email, newPin);
    this.recordAudit(`Reset terminal PIN for ${adminName}`, email || adminId, 'SuperAdmin Console', 'Admin Security');
    this.toast.success('PIN Reset', `${adminName}'s terminal PIN updated to ${newPin}.`);
    return true;
  }

  resetAdminPassword(adminId: string): boolean {
    const target = this.admins().find((a) => a.id === adminId);
    if (!target) return false;
    this.demoAuth.resetAccountPassword(target.email, 'Welcome@2026');
    this.recordAudit(`Reset portal password for ${target.name} to Welcome@2026`, target.email, 'SuperAdmin Console', 'Admin Security');
    this.toast.success('Password Reset', `${target.name}'s temporary password set to Welcome@2026.`);
    return true;
  }

  toggleAdminActive(adminId: string) {
    const target = this.admins().find((a) => a.id === adminId);
    if (!target) return;
    if (target.isPrimary && target.active) {
      const otherActive = this.admins().some((a) => a.tenantId === target.tenantId && a.id !== target.id && a.active);
      if (!otherActive) {
        this.toast.error('Blocked', 'Every restaurant must retain at least one active admin.');
        return;
      }
    }
    const next = this.admins().map((a) => (a.id === adminId ? { ...a, active: !a.active } : a));
    this.saveAdmins(next);
    this.recordAudit(`${target.active ? 'Deactivated' : 'Reactivated'} admin ${target.name}`, target.email, 'SuperAdmin Console', 'Admin Security');
    this.toast.info('Admin Status Updated', `${target.name} is now ${target.active ? 'Inactive' : 'Active'}.`);
  }

  previewAsTenant(tenant: Tenant) {
    if (!this.roleService.isPlatformAdmin()) {
      this.toast.error('Not permitted', 'Only Platform Super Admin can launch tenant support preview.');
      return;
    }
    this.previewTenantId.set(tenant.id);
    this.hospitality.applyPreviewHouseProfile(tenant.name, tenant.legalEntity);
    this.entitlements.setPlan(tenant.plan);
    this.hospitality.isSuperAdmin.set(false);
    this.recordAudit('Entered tenant support preview mode', tenant.name, 'Support Impersonation', 'Support');
    this.toast.info('Support Preview Active', `Inspecting ${tenant.name} (${tenant.plan}). Exit preview to return to Platform Console.`);
  }

  exitTenantPreview() {
    this.previewTenantId.set(null);
    this.hospitality.isSuperAdmin.set(this.roleService.isPlatformAdmin());
    this.toast.info('Returned to Platform Desk', 'Exited tenant support preview.');
  }
}
