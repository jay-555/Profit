import { Component, ElementRef, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { HospitalityService } from '../../services/hospitality.service';
import { EntitlementsService } from '../../services/entitlements.service';
import { RoleService } from '../../services/role.service';
import { IconComponent } from './icon.component';

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive, IconComponent],
  template: `
    <aside
      id="desk-sidebar"
      class="desk-sidebar"
      [class.is-open]="open"
      [attr.inert]="drawer() && !open ? '' : null"
      [attr.aria-hidden]="drawer() && !open ? 'true' : null"
      (mouseover)="showTip($event)"
      (mouseout)="hideTip($event)"
      (focusin)="showTip($event)"
      (focusout)="hideTip($event)"
    >
      @if (tip(); as hint) {
        <div class="desk-tip" [style.top.px]="hint.top" role="tooltip">{{ hint.text }}</div>
      }
      <div class="desk-brand">
        <div class="desk-brand-mark" data-tooltip="HospitalityOS">
          <div class="desk-monogram" aria-hidden="true">H</div>
          <div class="desk-brand-copy">
            <div class="desk-brand-name">
              HospitalityOS
              <span class="desk-plan">{{ hospitality.isSuperAdmin() ? 'Platform' : entitlements.currentPlan() }}</span>
            </div>
            <span class="desk-brand-sub">{{ hospitality.isSuperAdmin() ? 'Platform Control Plane' : 'Jaipur desk' }}</span>
          </div>
        </div>
        <button #closeBtn type="button" class="desk-close" (click)="dismiss.emit()" aria-label="Close navigation">
          <app-icon name="x" [size]="18"></app-icon>
        </button>
      </div>

      <nav class="desk-nav" aria-label="Primary">
        @if (hospitality.isSuperAdmin()) {
          <div>
            <div class="desk-section-label">Platform</div>
            <div class="desk-link-list">
              <a class="desk-link" routerLink="/super-admin" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: true }" aria-label="Platform Dashboard" data-tooltip="Platform Dashboard">
                <span class="desk-link-main"><app-icon name="dashboard" [size]="18"></app-icon><span class="desk-nav-label">Platform Dashboard</span></span>
              </a>
              <a class="desk-link" routerLink="/super-admin/tenants" routerLinkActive="is-active" aria-label="Tenants and outlets" data-tooltip="Tenants & Outlets">
                <span class="desk-link-main"><app-icon name="store" [size]="18"></app-icon><span class="desk-nav-label">Restaurants</span></span>
              </a>
              <a class="desk-link" routerLink="/super-admin/admins" routerLinkActive="is-active" aria-label="Registered admins" data-tooltip="Registered Admins">
                <span class="desk-link-main"><app-icon name="users" [size]="18"></app-icon><span class="desk-nav-label">Registered Admins</span></span>
              </a>
              <a class="desk-link" routerLink="/super-admin/entitlements" routerLinkActive="is-active" aria-label="Feature entitlements" data-tooltip="Feature Entitlements">
                <span class="desk-link-main"><app-icon name="lock" [size]="18"></app-icon><span class="desk-nav-label">Feature Entitlements</span></span>
              </a>
              <a class="desk-link" routerLink="/super-admin/plans" routerLinkActive="is-active" aria-label="SaaS plans and pricing" data-tooltip="SaaS Plans">
                <span class="desk-link-main"><app-icon name="tag" [size]="18"></app-icon><span class="desk-nav-label">SaaS Plans & Pricing</span></span>
              </a>
              <a class="desk-link" routerLink="/super-admin/analytics" routerLinkActive="is-active" aria-label="Platform MRR and logs" data-tooltip="Platform MRR">
                <span class="desk-link-main"><app-icon name="reports" [size]="18"></app-icon><span class="desk-nav-label">Platform MRR & Logs</span></span>
              </a>
            </div>
          </div>
        } @else if (roleService.isWaiter()) {
          <div>
            <div class="desk-section-label">
              <span class="flex items-center gap-1.5"><app-icon name="utensils" [size]="12"></app-icon> Captain floor</span>
              <span class="desk-badge">Waiter</span>
            </div>
            <div class="desk-link-list">
              @if (entitlements.moduleAccess('tables') === 'enabled' || entitlements.moduleAccess('tables') === 'locked') {
              <a class="desk-link" routerLink="/tables" routerLinkActive="is-active" aria-label="Floor and tables" data-tooltip="Floor & Tables">
                <span class="desk-link-main"><app-icon name="tables" [size]="18"></app-icon><span class="desk-nav-label">Floor & Tables</span></span>
                @if (entitlements.moduleAccess('tables') === 'locked') {
                  <span class="desk-badge">Upgrade</span>
                } @else {
                  <span class="desk-badge">Seat</span>
                }
              </a>
              }
              <a class="desk-link" routerLink="/pos" routerLinkActive="is-active" aria-label="Punch order" data-tooltip="Punch Order">
                <span class="desk-link-main"><app-icon name="pos" [size]="18"></app-icon><span class="desk-nav-label">Punch Order (KOT)</span></span>
                <span class="desk-badge">Fast</span>
              </a>
              <a class="desk-link" routerLink="/orders" routerLinkActive="is-active" [attr.aria-label]="'Active table tickets, ' + hospitality.orders().length" data-tooltip="Active Tickets">
                <span class="desk-link-main"><app-icon name="orders" [size]="18"></app-icon><span class="desk-nav-label">Active Table Tickets</span></span>
                <span class="desk-badge">{{ hospitality.orders().length }}</span>
              </a>
              <a class="desk-link" routerLink="/menu" routerLinkActive="is-active" aria-label="Menu and recipe guide" data-tooltip="Menu Guide">
                <span class="desk-link-main"><app-icon name="menu" [size]="18"></app-icon><span class="desk-nav-label">Menu & Recipe Guide</span></span>
              </a>
            </div>
          </div>
        } @else if (roleService.isChef()) {
          <div>
            <div class="desk-section-label">
              <span class="flex items-center gap-1.5"><app-icon name="chef-hat" [size]="12"></app-icon> Hot kitchen</span>
              <span class="desk-badge">Chef</span>
            </div>
            <div class="desk-link-list">
              <a class="desk-link" routerLink="/kds" routerLinkActive="is-active" aria-label="Kitchen display" data-tooltip="Kitchen Display">
                <span class="desk-link-main"><app-icon name="kds" [size]="18"></app-icon><span class="desk-nav-label">Kitchen Display (KDS)</span></span>
                <span class="desk-live" aria-hidden="true"></span>
              </a>
              <a class="desk-link" routerLink="/orders" routerLinkActive="is-active" aria-label="Kitchen orders queue" data-tooltip="Kitchen Orders">
                <span class="desk-link-main"><app-icon name="orders" [size]="18"></app-icon><span class="desk-nav-label">Kitchen Orders Queue</span></span>
                <span class="desk-badge">Live</span>
              </a>
              <a class="desk-link" routerLink="/menu" routerLinkActive="is-active" aria-label="86 item toggle" data-tooltip="86 List">
                <span class="desk-link-main"><app-icon name="menu" [size]="18"></app-icon><span class="desk-nav-label">86 Item (Sold-Out) Toggle</span></span>
                <span class="desk-badge">86</span>
              </a>
              <a class="desk-link" routerLink="/inventory" routerLinkActive="is-active" aria-label="Pantry stock alerts" data-tooltip="Pantry">
                <span class="desk-link-main"><app-icon name="inventory" [size]="18"></app-icon><span class="desk-nav-label">Pantry Stock Alerts</span></span>
                <span class="desk-badge">Raw</span>
              </a>
            </div>
          </div>
        } @else if (roleService.isCashier()) {
          <div>
            <div class="desk-section-label">
              <span class="flex items-center gap-1.5"><app-icon name="billing" [size]="12"></app-icon> Counter</span>
              <span class="desk-badge">Cashier</span>
            </div>
            <div class="desk-link-list">
              <a class="desk-link" routerLink="/pos" routerLinkActive="is-active" aria-label="Counter POS terminal" data-tooltip="Counter POS">
                <span class="desk-link-main"><app-icon name="pos" [size]="18"></app-icon><span class="desk-nav-label">Counter POS Terminal</span></span>
                <span class="desk-badge">Settle</span>
              </a>
              <a class="desk-link" routerLink="/orders" routerLinkActive="is-active" aria-label="Billing and settlements" data-tooltip="Settlements">
                <span class="desk-link-main"><app-icon name="orders" [size]="18"></app-icon><span class="desk-nav-label">Billing & Settlements</span></span>
                <span class="desk-badge">Print</span>
              </a>
              @if (entitlements.moduleAccess('tables') === 'enabled' || entitlements.moduleAccess('tables') === 'locked') {
              <a class="desk-link" routerLink="/tables" routerLinkActive="is-active" aria-label="Floor billing status" data-tooltip="Floor Billing">
                <span class="desk-link-main"><app-icon name="tables" [size]="18"></app-icon><span class="desk-nav-label">Floor Billing Status</span></span>
                @if (entitlements.moduleAccess('tables') === 'locked') {
                  <span class="desk-badge">Upgrade</span>
                }
              </a>
              }
              <a class="desk-link" routerLink="/reports" routerLinkActive="is-active" aria-label="Shift sales and register" data-tooltip="Shift Sales">
                <span class="desk-link-main"><app-icon name="billing" [size]="18"></app-icon><span class="desk-nav-label">Shift Sales & Register</span></span>
              </a>
            </div>
          </div>
        } @else {
          <div>
            <button type="button" class="desk-section-toggle" (click)="restaurantCollapsed.set(!restaurantCollapsed())" [attr.aria-expanded]="!restaurantCollapsed()">
              <span>Restaurant</span>
              <app-icon [name]="restaurantCollapsed() ? 'chevron-right' : 'chevron-down'" [size]="12"></app-icon>
            </button>
            @if (!restaurantCollapsed() || iconRail()) {
              <div class="desk-link-list">
                <a class="desk-link" routerLink="/dashboard" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: true }" aria-label="Dashboard" data-tooltip="Dashboard">
                  <span class="desk-link-main"><app-icon name="dashboard" [size]="18"></app-icon><span class="desk-nav-label">Dashboard</span></span>
                </a>
                <a class="desk-link" routerLink="/orders" routerLinkActive="is-active" [attr.aria-label]="'Orders, ' + hospitality.orders().length" data-tooltip="Orders">
                  <span class="desk-link-main"><app-icon name="orders" [size]="18"></app-icon><span class="desk-nav-label">Orders</span></span>
                  <span class="desk-badge">{{ hospitality.orders().length }}</span>
                </a>
                <a class="desk-link" routerLink="/pos" routerLinkActive="is-active" aria-label="POS terminal" data-tooltip="POS Terminal">
                  <span class="desk-link-main"><app-icon name="pos" [size]="18"></app-icon><span class="desk-nav-label">POS Terminal</span></span>
                  <span class="desk-badge">Fast</span>
                </a>
                <a class="desk-link" routerLink="/kds" routerLinkActive="is-active" aria-label="Kitchen display" data-tooltip="Kitchen (KDS)">
                  <span class="desk-link-main"><app-icon name="kds" [size]="18"></app-icon><span class="desk-nav-label">Kitchen (KDS)</span></span>
                  <span class="desk-live" aria-hidden="true"></span>
                </a>
                @if (entitlements.moduleAccess('tables') === 'enabled' || entitlements.moduleAccess('tables') === 'locked') {
                <a class="desk-link" routerLink="/tables" routerLinkActive="is-active" aria-label="Floor and tables" data-tooltip="Floor & Tables">
                  <span class="desk-link-main"><app-icon name="tables" [size]="18"></app-icon><span class="desk-nav-label">Floor & Tables</span></span>
                  @if (entitlements.moduleAccess('tables') === 'locked') {
                    <span class="desk-badge">Upgrade</span>
                  }
                </a>
                }
                <a class="desk-link" routerLink="/menu" routerLinkActive="is-active" aria-label="Menu and pricing" data-tooltip="Menu & Pricing">
                  <span class="desk-link-main"><app-icon name="menu" [size]="18"></app-icon><span class="desk-nav-label">Menu & Pricing</span></span>
                </a>
                <a class="desk-link" routerLink="/inventory" routerLinkActive="is-active" aria-label="Inventory and stock" data-tooltip="Inventory">
                  <span class="desk-link-main"><app-icon name="inventory" [size]="18"></app-icon><span class="desk-nav-label">Inventory & Stock</span></span>
                  <span class="desk-badge">Alerts</span>
                </a>
              </div>
            }
          </div>

          @if (entitlements.moduleAccess('rooms') === 'enabled' || entitlements.moduleAccess('rooms') === 'locked') {
          <div>
            <button type="button" class="desk-section-toggle" (click)="hotelCollapsed.set(!hotelCollapsed())" [attr.aria-expanded]="!hotelCollapsed()">
              <span>Hotel</span>
              <app-icon [name]="hotelCollapsed() ? 'chevron-right' : 'chevron-down'" [size]="12"></app-icon>
            </button>
            @if (!hotelCollapsed() || iconRail()) {
              <div class="desk-link-list">
                <a class="desk-link" routerLink="/hotel" routerLinkActive="is-active" aria-label="Rooms and front desk" data-tooltip="Rooms & Front Desk">
                  <span class="desk-link-main"><app-icon name="bed" [size]="18"></app-icon><span class="desk-nav-label">Rooms & Front Desk</span></span>
                  @if (entitlements.moduleAccess('rooms') === 'locked') {
                    <span class="desk-badge">Upgrade</span>
                  }
                </a>
              </div>
            }
          </div>
          }

          <div>
            <button type="button" class="desk-section-toggle" (click)="crmCollapsed.set(!crmCollapsed())" [attr.aria-expanded]="!crmCollapsed()">
              <span>Guests</span>
              <app-icon [name]="crmCollapsed() ? 'chevron-right' : 'chevron-down'" [size]="12"></app-icon>
            </button>
            @if (!crmCollapsed() || iconRail()) {
              <div class="desk-link-list">
                <a class="desk-link" routerLink="/customers" routerLinkActive="is-active" aria-label="Customer CRM" data-tooltip="Customer CRM">
                  <span class="desk-link-main"><app-icon name="customers" [size]="18"></app-icon><span class="desk-nav-label">Customer CRM</span></span>
                </a>
                <a class="desk-link" routerLink="/loyalty" routerLinkActive="is-active" aria-label="Loyalty and coupons" data-tooltip="Loyalty & Coupons">
                  <span class="desk-link-main"><app-icon name="loyalty" [size]="18"></app-icon><span class="desk-nav-label">Loyalty & Coupons</span></span>
                </a>
              </div>
            }
          </div>

          <div>
            <button type="button" class="desk-section-toggle" (click)="adminCollapsed.set(!adminCollapsed())" [attr.aria-expanded]="!adminCollapsed()">
              <span>Admin</span>
              <app-icon [name]="adminCollapsed() ? 'chevron-right' : 'chevron-down'" [size]="12"></app-icon>
            </button>
            @if (!adminCollapsed() || iconRail()) {
              <div class="desk-link-list">
                <a class="desk-link" routerLink="/reports" routerLinkActive="is-active" aria-label="Analytics and reports" data-tooltip="Analytics & Reports">
                  <span class="desk-link-main"><app-icon name="reports" [size]="18"></app-icon><span class="desk-nav-label">Analytics & Reports</span></span>
                </a>
                <a class="desk-link" routerLink="/billing" routerLinkActive="is-active" [attr.aria-label]="'Plans and billing, ' + entitlements.currentPlan()" data-tooltip="Plans & Billing">
                  <span class="desk-link-main"><app-icon name="billing" [size]="18"></app-icon><span class="desk-nav-label">Plans & Billing</span></span>
                  <span class="desk-badge">{{ entitlements.currentPlan() }}</span>
                </a>
                <a class="desk-link" routerLink="/setup" routerLinkActive="is-active" aria-label="Setup and configuration" data-tooltip="Setup & Config">
                  <span class="desk-link-main"><app-icon name="sliders" [size]="18"></app-icon><span class="desk-nav-label">Setup & Config</span></span>
                </a>
                <a class="desk-link" routerLink="/settings" routerLinkActive="is-active" aria-label="Settings and outlets" data-tooltip="Settings & Outlets">
                  <span class="desk-link-main"><app-icon name="settings" [size]="18"></app-icon><span class="desk-nav-label">Settings & Outlets</span></span>
                </a>
              </div>
            }
          </div>
        }
      </nav>

      <div class="desk-footer">
        <div class="desk-staff" [attr.data-tooltip]="roleService.currentUser().name">
          <div class="desk-link-main">
            <div class="desk-avatar" aria-hidden="true">{{ roleService.currentUser().avatarText }}</div>
            <div class="desk-staff-copy">
              <span class="desk-staff-name">{{ roleService.currentUser().name }}</span>
              <span class="desk-staff-role">{{ roleService.isPlatformAdmin() ? 'Platform Super Admin' : roleService.currentRole() }}</span>
            </div>
          </div>
          @if (roleService.isPlatformAdmin()) {
            <a routerLink="/login" class="desk-text-btn" style="text-decoration: none;" aria-label="Switch account">
              Login
            </a>
          } @else if (!roleService.isManager()) {
            <button type="button" class="desk-text-btn" (click)="roleService.switchRole('manager')" aria-label="Switch to manager">
              Manager
            </button>
          }
        </div>
      </div>
    </aside>
  `,
})
export class SidebarComponent implements OnInit, OnDestroy {
  @Input() open = false;
  @Output() dismiss = new EventEmitter<void>();
  @ViewChild('closeBtn') closeBtn?: ElementRef<HTMLButtonElement>;

  restaurantCollapsed = signal(false);
  hotelCollapsed = signal(false);
  crmCollapsed = signal(false);
  adminCollapsed = signal(false);
  iconRail = signal(false);
  drawer = signal(false);
  tip = signal<{ text: string; top: number } | null>(null);

  private railQuery?: MediaQueryList;
  private drawerQuery?: MediaQueryList;
  private readonly onMedia = () => this.syncMedia();

  constructor(
    public hospitality: HospitalityService,
    public entitlements: EntitlementsService,
    public roleService: RoleService
  ) {}

  ngOnInit() {
    this.railQuery = window.matchMedia('(min-width: 769px) and (max-width: 1439px)');
    this.drawerQuery = window.matchMedia('(max-width: 768px)');
    this.railQuery.addEventListener('change', this.onMedia);
    this.drawerQuery.addEventListener('change', this.onMedia);
    window.addEventListener('resize', this.onMedia);
    this.syncMedia();
  }

  ngOnDestroy() {
    this.railQuery?.removeEventListener('change', this.onMedia);
    this.drawerQuery?.removeEventListener('change', this.onMedia);
    window.removeEventListener('resize', this.onMedia);
  }

  focusStart() {
    const button = this.closeBtn?.nativeElement ?? document.querySelector<HTMLButtonElement>('#desk-sidebar .desk-close');
    button?.focus();
  }

  showTip(event: Event) {
    if (!window.matchMedia('(min-width: 769px) and (max-width: 1439px)').matches) {
      this.tip.set(null);
      return;
    }
    const el = (event.target as HTMLElement | null)?.closest('[data-tooltip]') as HTMLElement | null;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    this.tip.set({ text: el.dataset['tooltip'] || '', top: rect.top + rect.height / 2 });
  }

  hideTip(event: Event) {
    const next = (event as MouseEvent).relatedTarget as Node | null;
    const current = (event.target as HTMLElement | null)?.closest('[data-tooltip]');
    if (current && next && current.contains(next)) return;
    this.tip.set(null);
  }

  private syncMedia() {
    this.iconRail.set(!!this.railQuery?.matches);
    this.drawer.set(!!this.drawerQuery?.matches);
    if (!this.iconRail()) this.tip.set(null);
  }
}
