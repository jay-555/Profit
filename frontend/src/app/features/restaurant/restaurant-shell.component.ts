import { PasskeyService } from '../../core/auth/passkey.service';
import { PasskeysComponent } from '../auth/passkeys.component';
import { SecondStepComponent } from '../auth/second-step.component';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { ToastService } from '../../shared/ui/toast.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { RealtimeAccess } from '../../core/tenant/live-tables-realtime.service';
import { ReadyAlertsService } from '../../core/tenant/ready-alerts.service';
import { GuestOrdersService } from '../../core/tenant/guest-orders.service';
import { NotificationCenterComponent } from '../../shared/ui/notification-center.component';
import { HeaderSlotDirective } from '../../shared/ui/header-slot';
import { effect, untracked, ChangeDetectionStrategy } from '@angular/core';
import { AppRole, ROLE_LABELS } from '../../core/models/rbac.models';
import { DESK_ACCESS, POS_ACCESS } from '../../core/auth/desk-access';
import { Component, ElementRef, HostListener, OnInit, OnDestroy, computed, inject, signal } from '@angular/core';
import { OutletContextSelectorComponent } from '../setup/outlet-context-selector.component';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Subscription, filter, map } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { ChangePinComponent } from '../auth/change-pin.component';
import { TillLockService } from '../../core/auth/till-lock.service';
import { TillService } from '../../core/auth/till.service';
import { InstallService } from '../../core/pwa/install.service';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { PlatformSidebarMode, platformSidebarMode } from '../super-admin/platform-sidebar-mode';

const SIDEBAR_CHOICE_KEY = 'hospitality_os_sidebar_mode';
/** Pages that live under the Admin group: Team, Roles and permissions, Activity log, and Setup. */
const ADMIN_ROUTE = /^\/(members|settings\/roles|activity-log|setup)(\/|$)/;

function isAdminUrl(url: string): boolean {
  return ADMIN_ROUTE.test(url.split(/[?#]/)[0]);
}

/** Screens where orders are taken. The sidebar stays an icon rail there, so dishes and the ticket get the room. */
const POS_PAGE = /^\/(pos|ticket|orders\/session|waiter\/session)(\/|$)/;

function readSidebarChoice(): 'full' | 'rail' | null {
  try {
    const value = sessionStorage.getItem(SIDEBAR_CHOICE_KEY);
    return value === 'full' || value === 'rail' ? value : null;
  } catch {
    return null;
  }
}

@Component({
  selector: 'app-restaurant-shell',
  standalone: true,
  styles: [`.outlet-prompt{max-width:38rem;margin:clamp(1rem,8vh,6rem) auto;padding:clamp(1rem,4vw,2rem);display:grid;gap:1rem}
    .outlet-prompt h1,.outlet-prompt p{margin:0}.outlet-prompt .book-actions{display:flex;flex-wrap:wrap;gap:.75rem}
    .guest-order-alert{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 12px;margin:0;padding:4px 20px;background:var(--status-warning-bg);border-bottom:1px solid var(--status-warning-border);color:var(--status-warning-ink);font-weight:600}
    .guest-order-alert span{min-width:0;overflow-wrap:anywhere}.guest-order-alert a{display:inline-flex;align-items:center;min-height:40px;color:inherit;text-decoration:underline}
    .outlet-prompt button{min-height:48px;flex:1 1 12rem;overflow-wrap:anywhere}`],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NotificationCenterComponent, HeaderSlotDirective, RouterOutlet, RouterLink, RouterLinkActive, OutletContextSelectorComponent, ChangePinComponent, SecondStepComponent, PasskeysComponent],
  template: `
    <div
      class="platform-shell restaurant-shell"
      [class.is-rail]="mode() === 'rail'"
      [class.is-drawer]="mode() === 'drawer'"
      [class.is-nav-open]="navOpen()"
    >
      @if (mode() === 'drawer' && navOpen()) {
        <button type="button" class="platform-backdrop" tabindex="-1" aria-label="Close navigation" (click)="closeNav()"></button>
      }

      <aside
        id="desk-sidebar"
        [attr.role]="mode() === 'drawer' ? 'dialog' : null"
        [attr.aria-modal]="mode() === 'drawer' && navOpen() ? 'true' : null"
        aria-label="Restaurant navigation"
        class="platform-sidebar"
        [attr.inert]="mode() === 'drawer' && !navOpen() ? '' : null"
      >
        <div class="platform-brand">
          <span class="desk-monogram" aria-hidden="true">B</span>
          <div class="platform-brand-copy">
            <strong>BhookDesk</strong>
            <span>{{ tenantService.activeTenant()?.name || 'Restaurant desk' }}</span>
          </div>
          @if (mode() === 'drawer') {
            <button type="button" class="platform-icon-btn" aria-label="Close navigation" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          }
        </div>

        <nav
          class="platform-nav"
          aria-label="Restaurant"
          [class.has-more-above]="navEdges().above"
          [class.has-more-below]="navEdges().below"
          (scroll)="onNavScroll()"
        >
          <span class="platform-nav-section" aria-hidden="true">Service</span>
          @if (!waiterNavigation() && permissionService.hasPermission(access.dashboard)) {
          <a class="platform-link" routerLink="/" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: true }" ariaCurrentWhenActive="page" aria-label="Today" data-tooltip="Today" (click)="closeNav()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /></svg>
            <span class="platform-link-label">Today</span>
          </a>
          }
          @if (permissionService.hasPermission(access.liveTables)) {
            <a class="platform-link" routerLink="/live-tables" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Floor and tables" data-tooltip="Floor and tables" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M19 9h3M2 15h3M19 15h3"/></svg><span class="platform-link-label">Floor and tables</span>
            </a>
          }
          @if (!waiterNavigation() && permissionService.hasAllPermissions(posAccess)) {
            <a class="platform-link" routerLink="/pos" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Take order" data-tooltip="Take order" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="13" rx="2"/><path d="M8 21h8M12 16v5M7 7h10M7 11h4"/></svg><span class="platform-link-label">Take order</span>
            </a>
          }
          @if (guestOrders.enabled() && guestOrders.canDecide()) {
            <a class="platform-link" routerLink="/guest-orders" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Guest orders" data-tooltip="Guest orders" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2"/></svg><span class="platform-link-label">Guest orders</span>@if (guestOrders.orders().length; as waiting) {<span class="nav-pill" [attr.title]="waiting + ' waiting for staff'">{{ waiting }} new</span>}
            </a>
          }
          @if (!waiterNavigation() && permissionService.hasPermission(access.kitchen)) {
            <a class="platform-link" routerLink="/kitchen" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Kitchen" data-tooltip="Kitchen" (click)="closeNav()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18M18 3v18M18 3c-4 3-4 8 0 9"/></svg><span class="platform-link-label">Kitchen</span>@if (readyAlerts.readyCount(); as ready) {<span class="nav-pill" [attr.title]="ready + ' ready to serve'">{{ ready }}{{ readyAlerts.readyMore() ? '+' : '' }} ready</span>}</a>
            <a class="platform-link" routerLink="/print-station" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Print station" data-tooltip="Print station" (click)="closeNav()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v7H7z"/></svg><span class="platform-link-label">Print station</span></a>
          }
          @if (!waiterNavigation() && permissionService.hasPermission(access.billingHistory)) {
            <a class="platform-link" routerLink="/billing/history" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Bills" data-tooltip="Bills" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14v18l-3-2-4 2-4-2-3 2zM8 8h8M8 12h8M8 16h4"/></svg>            <span class="platform-link-label">Bills</span>
            </a>
            <a class="platform-link" routerLink="/billing/dues" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Due Amount" data-tooltip="Due Amount" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><span class="platform-link-label">Due Amount</span>
            </a>
            <a class="platform-link" routerLink="/reports/shift-close" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Shift close" data-tooltip="Shift close" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h7"/></svg><span class="platform-link-label">Shift close</span>
            </a>
          }
          @if (!waiterNavigation() && permissionService.hasAllPermissions(['tenant:read', 'reports:read', 'billing:read'])) {
            <a class="platform-link" routerLink="/reports" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: true }" ariaCurrentWhenActive="page" aria-label="Reports" data-tooltip="Reports" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19V5M4 19h16M8 15v-4M12 15V8M16 15v-7"/></svg><span class="platform-link-label">Reports</span>
            </a>
          }
          @if (permissionService.hasPermission(access.menu) || (!waiterNavigation() && (permissionService.hasPermission(access.inventory) || permissionService.hasPermission(access.customers)))) { <span class="platform-nav-section" aria-hidden="true">Business</span> }
          @if (permissionService.hasPermission(access.menu)) {
            <a class="platform-link" routerLink="/menu" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Menu" data-tooltip="Menu" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h7v14H4zM13 5h7v14h-7z" /><path d="M7 9h2M16 9h2M16 13h2" /></svg>
              <span class="platform-link-label">Menu</span>
            </a>
          }
          @if (!waiterNavigation() && permissionService.hasPermission(access.customers)) {
            <a class="platform-link" routerLink="/customers" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Customers" data-tooltip="Customers" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" /></svg>
              <span class="platform-link-label">Customers</span>
            </a>
          }
          @if (!waiterNavigation() && permissionService.hasPermission(access.inventory)) {
            <a class="platform-link" routerLink="/inventory" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Inventory" data-tooltip="Inventory" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16v12H4z" /><path d="M9 7V5a3 3 0 0 1 6 0v2M8 12h8M8 15h5" /></svg>
              <span class="platform-link-label">Inventory</span>
            </a>
          }
          @if (permissionService.hasTenantPermission(access.team) || permissionService.hasTenantPermission('roles:read') || permissionService.hasPermission(access.activityLog) || (!waiterNavigation() && permissionService.hasPermission(access.setup))) {
            @if (mode() === 'rail') {
              <span class="platform-nav-section" aria-hidden="true">Admin</span>
            } @else {
              <button
                type="button"
                class="platform-link platform-group-toggle"
                [class.is-within]="adminRoute() && !adminOpen()"
                aria-controls="desk-admin-links"
                [attr.aria-expanded]="adminOpen()"
                (click)="toggleAdmin()"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.9 4.9 7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1" /></svg>
                <span class="platform-group-label">Admin</span>
                <svg class="platform-chevron" [class.is-open]="adminOpen()" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </button>
            }
            <div id="desk-admin-links" class="platform-subnav platform-admin" [hidden]="mode() !== 'rail' && !adminOpen()">
            @if (permissionService.hasTenantPermission(access.team)) {
              <a class="platform-link" routerLink="/members" routerLinkActive="is-active" aria-label="Team" data-tooltip="Team" (click)="closeNav()">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="17" cy="9" r="2" /><path d="M16 14.5a4 4 0 0 1 4.5 3.5" /></svg>
                <span class="platform-link-label">Team</span>
              </a>
            }
            @if (permissionService.hasTenantPermission('roles:read')) {
              <a class="platform-link" routerLink="/settings/roles" routerLinkActive="is-active"
                ariaCurrentWhenActive="page" data-tooltip="Roles and permissions" (click)="closeNav()">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10Z"/><path d="m9 12 2 2 4-4"/></svg>
                <span class="platform-link-label">Roles and permissions</span>
              </a>
            }
            @if (permissionService.hasPermission(access.activityLog)) {
              <a class="platform-link" routerLink="/activity-log" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Activity log" data-tooltip="Activity log" (click)="closeNav()">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18H6zM9 8h6M9 12h6M9 16h3" /></svg>
                <span class="platform-link-label">Activity log</span>
              </a>
            }
            @if (!waiterNavigation() && permissionService.hasPermission(access.setup)) {
              <a class="platform-link" routerLink="/setup" routerLinkActive="is-active" ariaCurrentWhenActive="page" aria-label="Setup" data-tooltip="Setup" (click)="closeNav()">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16" /><circle cx="9" cy="8" r="2" /><circle cx="15" cy="16" r="2" /></svg>
                <span class="platform-link-label">Setup</span>
              </a>
            }
            </div>
          }
        </nav>

        @if (mode() === 'rail' && tip(); as hint) {
          <div class="platform-tip" [style.top.px]="hint.top" role="tooltip">{{ hint.text }}</div>
        }
        @if (mode() !== 'drawer' && !onPos()) {
          <button
            type="button"
            class="sidebar-edge"
            [attr.aria-label]="sidebarToggleLabel()"
            aria-controls="desk-sidebar"
            [attr.aria-expanded]="mode() === 'full'"
            (click)="toggleSidebar()"
          >
            @if (mode() === 'full') {
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 6l-6 6 6 6" /></svg>
            } @else {
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6l6 6-6 6" /></svg>
            }
          </button>
        }
      </aside>

      <div class="restaurant-column" [attr.inert]="mode() === 'drawer' && navOpen() ? '' : null">
        <header class="desk-header">
          <div class="desk-header-side">
            @if (mode() === 'drawer') {
              <button
                type="button"
                class="platform-icon-btn"
                aria-label="Open navigation"
                aria-controls="desk-sidebar"
                [attr.aria-expanded]="navOpen()"
                (click)="toggleSidebar()"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
              </button>
            }
            <strong>{{ tenantService.activeTenant()?.name || 'Restaurant desk' }}</strong>
          </div>
          <div class="desk-page-slot" appHeaderSlot></div>
          @if (permissionService.hasPermission('tenant:read') && tenantService.activeTenant()) { <app-outlet-context-selector /> }
          <div class="desk-account">
            <app-notification-center />
            <button
              type="button"
              class="desk-control"
              aria-label="Signed-in level"
              aria-controls="desk-account-actions"
              [attr.aria-expanded]="accountOpen()"
              (click)="toggleAccount($event)"
            >
              <span class="desk-monogram" aria-hidden="true">{{ initial() }}</span>
              <span class="desk-role-copy">
                <span class="desk-role-name">{{ displayName() }}</span>
                <span class="desk-role-mode">{{ roleLabel() }}</span>
              </span>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
            </button>
            @if (accountOpen()) {
              <div class="desk-popover" id="desk-account-actions">
                @if (tenantService.tenants().length > 1) {
                  <a class="desk-menu-row" routerLink="/select-tenant">Switch restaurant</a>
                }
                @if (authService.isStaffSession()) {
                  <button type="button" class="desk-menu-row" (click)="changingPin.set(true)">Change my PIN</button>
                }
                @if (tills.till()) {
                  <button type="button" class="desk-menu-row" (click)="tillLock.lock()">Switch user</button>
                }
                @if (installer.available()) {
                  <button type="button" class="desk-menu-row" (click)="installApp()">Install app</button>
                }
                <button type="button" class="desk-menu-row" (click)="logout()">Sign out</button>
                <button type="button" class="desk-menu-row" (click)="signOutEverywhere()">Sign out everywhere</button>
                @if (!authService.isStaffSession() && passkeyAvailable()) {
                  <button type="button" class="desk-menu-row" (click)="managingPasskeys.set(true)">Passkeys</button>
                }
                @if (!authService.isStaffSession() && permissionService.hasTenantPermission('members:manage')) {
                  <button type="button" class="desk-menu-row" (click)="managingSecondStep.set(true)">Second sign-in step</button>
                }
              </div>
            }
          </div>
        </header>
        <div role="status">
          @if (guestOrderAlert(); as alert) {
            <p class="guest-order-alert"><span>{{ alert }}</span> <a routerLink="/guest-orders">Review</a></p>
          }
        </div>
        <main class="restaurant-viewport" tabindex="-1">
          @if (accessReady() && needsOutlet && !outlets.selected()) {
            <section class="book-card outlet-prompt" aria-labelledby="choose-outlet">
              @if (outlets.error()) {
                <h1 id="choose-outlet">Couldn’t open your outlet</h1>
                <p role="alert">{{outlets.error()}}</p>
                <button class="book-primary" (click)="outlets.reload()">Try again</button>
              } @else if (outlets.loading() || !outlets.loaded()) {
                <h1 id="choose-outlet" role="status">{{ outlets.opening() ? 'Opening ' + outlets.opening() + '…' : 'Opening your workspace…' }}</h1>
              } @else if (outlets.choices().length) {
                <h1 id="choose-outlet">Where are you working?</h1>
                <p class="book-note">We’ll remember this on this browser. You can switch outlets at the top of the page.</p>
                <div class="book-actions">
                  @for (outlet of outlets.choices(); track outlet.id) {
                    <button type="button" class="book-primary" [disabled]="outlets.blocked()" (click)="outlets.choose(outlet.id)">{{outlet.name}}</button>
                  }
                </div>
              } @else {
                <h1 id="choose-outlet">No outlet available</h1>
                @if (permissionService.isTenantOwner() && permissionService.hasTenantPermission('tenant:manage')) {
                  <a routerLink="/setup/outlets">Set up an active outlet</a>
                } @else if (permissionService.isTenantOwner()) { <p>Setup is off for your account. Ask your platform administrator to turn it on.</p> }
                @else { <p>Ask your owner to assign you an active outlet.</p> }
                <button (click)="outlets.reload()">Refresh access</button>
              }
            </section>
          } @else if (accessReady()) {
            <router-outlet />
          } @else {
            <p class="book-note" role="status">Checking restaurant access…</p>
          }
        </main>
      </div>
    </div>
    @if (managingPasskeys()) { <app-passkeys (closed)="managingPasskeys.set(false)" /> }
    @if (changingPin()) { <app-change-pin (closed)="changingPin.set(false)" /> }
    @if (managingSecondStep()) { <app-second-step [manage]="true" (closed)="managingSecondStep.set(false)" /> }
  `,
  host: {
    '(mouseover)': 'showTip($event)',
    '(mouseout)': 'hideTip($event)',
    '(focusin)': 'showTip($event)',
    '(focusout)': 'hideTip($event)'
  }
})
export class RestaurantShellComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private focusFrame?: number;
  private focusAfterRender(selector: string): void {
    if (this.focusFrame !== undefined) cancelAnimationFrame(this.focusFrame);
    this.focusFrame = requestAnimationFrame(() => { if (!this.destroyed) this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(); });
  }
  readonly accessReady = signal(true);
  private checking = false;
  private accessCheckPending = false;
  private destroyed = false;
  private liveWasOnline = false;
  private readonly liveAccess=inject(RealtimeAccess);
  readonly authService = inject(AuthService);
  readonly tenantService = inject(TenantService);
  readonly permissionService = inject(PermissionService);
  readonly readyAlerts = inject(ReadyAlertsService);
  readonly guestOrders = inject(GuestOrdersService);
  readonly access = DESK_ACCESS;
  readonly posAccess = POS_ACCESS;
  // Role selects presentation only; each visible link still requires effective grants.
  readonly waiterNavigation = computed(() => this.tenantService.activeTenant()?.role === 'waiter');
  readonly outlets = inject(OutletSelectionService);
  get needsOutlet(): boolean {
    // Keep restaurant setup and staff administration reachable before the first outlet exists.
    return !/^\/(setup(?:\/outlets|\/general|\/onboarding)?|members(?:\/.*)?|settings\/roles|activity-log)\/?$/.test(this.router.url.split(/[?#]/)[0]);
  }

  constructor() {
    effect(cleanup=>{
      if(this.liveAccess.online()){this.liveWasOnline=true;return;}
      if(!this.liveWasOnline)return;
      const refreshVisible = () => { if (!document.hidden) void this.refreshAccess(); };
      const timer = setInterval(refreshVisible, 60_000);
      document.addEventListener('visibilitychange', refreshVisible);
      cleanup(() => {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', refreshVisible);
      });
    });
    effect(()=>{
      if (this.liveAccess.revision()) untracked(() => {
        // A role change may arrive after an in-flight request took its snapshot.
        if (this.checking) this.accessCheckPending = true;
        else void this.refreshAccess();
      });
    });
    effect(() => {
      const outlet=this.outlets.selected();
      if (!outlet) return;
      const url=this.router.parseUrl(this.router.url);
      const path=this.router.url.split('?')[0];
      if (/^\/(pos|orders|waiter)\/session\//.test(path) && url.queryParams['outlet']!==outlet.id) {
        void this.router.navigateByUrl(path.startsWith('/pos/')?'/pos':'/live-tables',{replaceUrl:true});
      }
    });
    effect(() => {
      if (!this.authService.isAuthenticated()) {
        this.accessReady.set(false);
        void this.router.navigateByUrl('/login', {replaceUrl:true});
      }
    });
  }

  private readonly viewport = signal<PlatformSidebarMode>(
    platformSidebarMode(typeof window === 'undefined' ? 1440 : window.innerWidth)
  );
  /** A saved desktop choice. A phone width ignores it and stays a drawer. */
  private readonly pinned = signal<'full' | 'rail' | null>(readSidebarChoice());
  private readonly url = toSignal(
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(e => e.urlAfterRedirects)),
    { initialValue: this.router.url }
  );
  /** Guests are waiting at their table, so this stays on every page until staff accept or decline. */
  readonly guestOrderAlert = computed(() => {
    const orders = this.guestOrders.orders();
    if (!orders.length || !this.guestOrders.canDecide() || this.url().startsWith('/guest-orders')) return '';
    const tables = [...new Set(orders.map(order => order.tableLabel))].join(', ');
    return `${orders.length === 1 ? '1 guest order is' : orders.length + ' guest orders are'} waiting · Table ${tables}`;
  });
  readonly onPos = computed(() => POS_PAGE.test(this.url().split(/[?#]/)[0]));
  readonly mode = computed<PlatformSidebarMode>(() => {
    const viewport = this.viewport();
    if (viewport === 'drawer') {
      return 'drawer';
    }
    // The saved choice is kept, so other pages open the way staff left them.
    return this.onPos() ? 'rail' : this.pinned() ?? viewport;
  });
  readonly navOpen = signal(false);
  readonly accountOpen = signal(false);
  readonly changingPin = signal(false);
  readonly managingSecondStep = signal(false);
  readonly managingPasskeys = signal(false);
  readonly passkeyAvailable = signal(false);
  private readonly passkeyCheck = inject(PasskeyService).available().then(available => this.passkeyAvailable.set(available));
  readonly tills = inject(TillService);
  readonly tillLock = inject(TillLockService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  readonly installer = inject(InstallService);
  readonly tip = signal<{ text: string; top: number } | null>(null);
  /** True while the page shown is Team, Roles and permissions, Activity log, or Setup. */
  readonly adminRoute = signal(isAdminUrl(this.router.url));
  /** The Admin group starts open on its own pages and closed everywhere else. */
  readonly adminOpen = signal(this.adminRoute());
  /** Whether links are scrolled out of view above or below, which turns on the edge fades. */
  readonly navEdges = signal({ above: false, below: false });
  private navFrame?: number;
  private navObserver?: ResizeObserver;
  private routeEvents?: Subscription;

  ngOnInit(): void {
    this.syncMode();
    this.routeEvents = this.router.events.subscribe(event => {
      if (!(event instanceof NavigationEnd)) return;
      const within = isAdminUrl(event.urlAfterRedirects);
      this.adminRoute.set(within);
      if (within) this.adminOpen.set(true);
      this.refreshNav(true);
    });
    if (typeof ResizeObserver !== 'undefined') {
      this.navObserver = new ResizeObserver(() => this.updateNavEdges());
      const nav = this.navElement();
      if (nav) this.navObserver.observe(nav);
    }
    this.refreshNav(true);
  }

  ngOnDestroy(): void {
    this.destroyed = true;

    if (this.focusFrame !== undefined) cancelAnimationFrame(this.focusFrame);
    if (this.navFrame !== undefined) cancelAnimationFrame(this.navFrame);
    this.navObserver?.disconnect();
    this.routeEvents?.unsubscribe();
  }

  toggleAdmin(): void {
    this.adminOpen.update(open => !open);
    this.refreshNav(false);
  }

  onNavScroll(): void {
    // A rail tooltip is placed against the link; once the list moves it would point at the wrong one.
    this.tip.set(null);
    this.updateNavEdges();
  }

  private navElement(): HTMLElement | null {
    return this.host.nativeElement.querySelector<HTMLElement>('#desk-sidebar .platform-nav');
  }

  /** After the list changes, re-check the fades and, when asked, bring the current page's link into view. */
  private refreshNav(revealActive: boolean): void {
    if (typeof requestAnimationFrame === 'undefined') return;
    if (this.navFrame !== undefined) cancelAnimationFrame(this.navFrame);
    this.navFrame = requestAnimationFrame(() => {
      this.navFrame = undefined;
      if (this.destroyed) return;
      if (revealActive) {
        this.navElement()?.querySelector<HTMLElement>('.platform-link.is-active')?.scrollIntoView?.({ block: 'nearest' });
      }
      this.updateNavEdges();
    });
  }

  private updateNavEdges(): void {
    const nav = this.navElement();
    if (!nav) return;
    const above = nav.scrollTop > 1;
    const below = nav.scrollTop + nav.clientHeight < nav.scrollHeight - 1;
    const current = this.navEdges();
    if (current.above !== above || current.below !== below) this.navEdges.set({ above, below });
  }

  @HostListener('window:focus')
  async refreshAccess(): Promise<void> {
    if (this.checking || this.destroyed) return;
    const before = this.tenantService.activeTenant();
    const user = this.authService.user()?.id;
    if (!before || !user) return;
    this.checking = true;
    try {
      await this.tenantService.loadUserTenants(true);
      if (this.destroyed || this.authService.user()?.id !== user) return;
      const after = this.tenantService.activeTenant();
      if (!after || after.tenantId !== before.tenantId || after.role !== before.role) {
        this.accessReady.set(false);
        await this.router.navigateByUrl(after ? '/unauthorized' : '/select-tenant', {replaceUrl:true});
        return;
      }
      if ((before.permissions ?? []).some(permission => !(after.permissions ?? []).includes(permission))) {
        this.accessReady.set(false);
        await this.router.navigateByUrl('/unauthorized', {replaceUrl:true});
        return;
      }
      const revoked = await this.outlets.revalidate();
      if (revoked && !this.destroyed && this.authService.user()?.id === user && this.tenantService.activeTenantId() === before.tenantId) {
        this.accessReady.set(false);
        await this.router.navigateByUrl('/unauthorized', {replaceUrl:true});
      }
    } catch {
      // A transient network failure is not proof of revocation. API remains authoritative.
    } finally {
      this.checking = false;
      if (this.accessCheckPending) {
        this.accessCheckPending = false;
        if (!this.destroyed && this.authService.user()?.id === user &&
            this.tenantService.activeTenant()?.tenantId === before.tenantId) void this.refreshAccess();
      }
    }
  }

  @HostListener('window:resize')
  syncMode(): void {
    const next = platformSidebarMode(window.innerWidth);
    const previous = this.viewport();
    this.viewport.set(next);
    if (next !== previous) {
      const wasOpen = this.navOpen();
      this.navOpen.set(false);
      this.accountOpen.set(false);
      if (wasOpen) this.focusAfterRender(next === 'drawer' ? '[aria-label="Open navigation"]' : '.restaurant-viewport');
    }
    if (this.mode() !== 'rail') {
      this.tip.set(null);
    }
    this.refreshNav(false);
  }

  sidebarToggleLabel(): string {
    return this.mode() === 'full' ? 'Collapse navigation' : 'Expand navigation';
  }

  toggleSidebar(): void {
    if (this.viewport() === 'drawer') {
      if (this.navOpen()) this.closeNav();
      else { this.accountOpen.set(false); this.navOpen.set(true); this.focusAfterRender('#desk-sidebar button[aria-label="Close navigation"]'); this.refreshNav(true); }
      return;
    }

    if (this.onPos()) return;
    const next = this.mode() === 'full' ? 'rail' : 'full';
    this.pinned.set(next);
    try {
      sessionStorage.setItem(SIDEBAR_CHOICE_KEY, next);
    } catch {
      // The sidebar still toggles when storage is blocked.
    }
    this.tip.set(null);
    this.refreshNav(false);
  }

  toggleAccount(event: Event): void {
    event.stopPropagation();
    this.accountOpen.update((open) => !open);
  }

  @HostListener('document:click')
  closeAccount(): void {
    this.accountOpen.set(false);
  }

  @HostListener('document:keydown.escape')
  closeNav(): void {
    const wasOpen = this.navOpen();
    const accountWasOpen = this.accountOpen();
    this.navOpen.set(false);
    this.accountOpen.set(false);
    if (wasOpen && this.mode() === 'drawer') this.focusAfterRender('[aria-label="Open navigation"]');
    else if (accountWasOpen) this.focusAfterRender('.desk-account > button');
  }

  @HostListener('document:keydown.tab', ['$event'])
  trapDrawerFocus(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Tab') return;
    if (this.mode() !== 'drawer' || !this.navOpen()) return;
    const items = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('#desk-sidebar button:not([disabled]), #desk-sidebar a[href]')).filter(item => !item.closest('[hidden]'));
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    const active = this.host.nativeElement.ownerDocument.activeElement;
    if (!items.includes(active as HTMLElement) || (event.shiftKey ? active === first : active === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  displayName(): string {
    const user = this.authService.user();
    const fullName = user?.user_metadata?.['full_name'];
    if (typeof fullName === 'string' && fullName.trim()) {
      return fullName.trim();
    }
    return user?.email || 'Signed in';
  }

  initial(): string {
    return this.displayName().charAt(0).toUpperCase() || 'H';
  }

  roleLabel(): string {
    const role = this.tenantService.activeTenant()?.role ?? '';
    return role ? (Object.prototype.hasOwnProperty.call(ROLE_LABELS, role) ? ROLE_LABELS[role as AppRole] : role.replaceAll('_', ' ')) : 'Signed in';
  }

  showTip(event: Event): void {
    if (this.mode() !== 'rail') {
      this.tip.set(null);
      return;
    }

    const el = (event.target as HTMLElement | null)?.closest('[data-tooltip]') as HTMLElement | null;
    if (!el) {
      return;
    }

    const rect = el.getBoundingClientRect();
    this.tip.set({ text: el.dataset['tooltip'] || '', top: rect.top + rect.height / 2 });
  }

  hideTip(event: Event): void {
    const next = (event as MouseEvent).relatedTarget as Node | null;
    const current = (event.target as HTMLElement | null)?.closest('[data-tooltip]');
    if (current && next && current.contains(next)) {
      return;
    }
    this.tip.set(null);
  }

  async signOutEverywhere(): Promise<void> {
    if (!await this.confirm.ask({
      title: 'Sign out everywhere?',
      message: 'You are signed out on every device and till, including this one.',
      confirmLabel: 'Sign out everywhere'
    })) return;
    const result = await this.authService.signOutEverywhere();
    if (!result.success) this.toast.error(result.error ?? 'Could not sign out everywhere.');
  }

  installApp(): void {
    if (this.installer.canPrompt()) void this.installer.install();
    else this.toast.info('Tap Share, then Add to Home Screen. Sign in again from the new icon.', 10000);
  }

  logout(): void {
    void this.authService.logout();
  }
}
