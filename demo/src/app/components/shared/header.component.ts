import { Component, ElementRef, EventEmitter, HostListener, Input, Output, signal, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { HospitalityService } from '../../services/hospitality.service';
import { EntitlementsService } from '../../services/entitlements.service';
import { RoleService } from '../../services/role.service';
import { PlatformAdminService } from '../../services/platform-admin.service';
import { IconComponent } from './icon.component';
import { ToastService } from '../../services/toast.service';
import { RoleSwitcherModalComponent } from './role-switcher-modal.component';

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IconComponent, RoleSwitcherModalComponent],
  template: `
    <header class="desk-header">
      <div class="desk-header-left">
        <button
          #menuButton
          type="button"
          class="desk-menu-btn"
          (click)="menu.emit()"
          aria-label="Open navigation"
          aria-controls="desk-sidebar"
          [attr.aria-expanded]="navOpen"
        >
          <app-icon name="menu-lines" [size]="18"></app-icon>
        </button>

        <div class="desk-search" [class.is-open]="searchOpen()">
          <button
            type="button"
            class="desk-search-toggle desk-icon-btn"
            (click)="openSearch()"
            aria-label="Search"
            aria-controls="global-search"
            [attr.aria-expanded]="searchOpen()"
          >
            <app-icon name="search" [size]="18"></app-icon>
          </button>
          <app-icon name="search" [size]="16"></app-icon>
          <input
            #searchInput
            id="global-search"
            type="text"
            [placeholder]="hospitality.isSuperAdmin() ? 'Search restaurants, admins, tickets, audit' : 'Search orders, dishes, tables, guests'"
            aria-label="Global workspace search"
            [ngModel]="hospitality.searchQuery()"
            (ngModelChange)="hospitality.searchQuery.set($event)"
            class="desk-search-input"
          />
          @if (hospitality.searchQuery()) {
            <button type="button" class="desk-search-clear" (click)="hospitality.searchQuery.set('')" aria-label="Clear search">
              <app-icon name="x" [size]="14"></app-icon>
            </button>
          } @else {
            <span class="desk-kbd">Ctrl K</span>
          }
        </div>
      </div>

      <div class="desk-header-right">
        @if (platform.previewTenantId()) {
          <button type="button" class="desk-control" (click)="exitPreview()" aria-label="Exit tenant preview">
            <app-icon name="shield" [size]="14"></app-icon>
            <span class="desk-role-copy">
              <span class="desk-role-name">Exit Preview</span>
              <span class="desk-role-mode">SuperAdmin</span>
            </span>
          </button>
        }
        @if (!roleService.isPlatformAdmin()) {
          <div class="relative" #roleMenu>
            <button
              type="button"
              class="desk-control"
              (click)="toggleRoleDropdown()"
              aria-haspopup="menu"
              [attr.aria-expanded]="showRoleDropdown()"
              aria-label="Switch staff role"
            >
              <app-icon [name]="roleIcon(roleService.currentRole())" [size]="16"></app-icon>
              <span class="desk-role-copy">
                <span class="desk-role-name">{{ roleService.currentUser().name }}</span>
                <span class="desk-role-mode">{{ roleService.currentRole() }}</span>
              </span>
              <app-icon name="chevron-down" [size]="12"></app-icon>
            </button>

            @if (showRoleDropdown()) {
              <div class="desk-popover desk-popover-role" role="menu">
                <div class="flex items-center justify-between pb-2 mb-2 border-b border-[var(--border-hairline)]">
                  <span class="text-xs font-bold">Staff terminal</span>
                  <span class="font-mono text-[11px] text-[var(--ink-muted)]">Select role</span>
                </div>
                <div class="flex flex-col gap-1">
                  @for (staff of roleService.allStaff(); track staff.id) {
                    <button
                      type="button"
                      class="desk-menu-row"
                      role="menuitem"
                      [class.is-current]="roleService.currentUser().id === staff.id"
                      (click)="selectRole(staff)"
                    >
                      <app-icon [name]="roleIcon(staff.role)" [size]="16"></app-icon>
                      <span class="min-w-0">
                        <span class="block">{{ staff.name }}</span>
                        <span class="block text-[11px] font-medium capitalize text-[var(--ink-muted)]">{{ staff.role }} · PIN {{ staff.pin }}</span>
                      </span>
                    </button>
                  }
                </div>
                <button type="button" class="desk-secondary w-full mt-2" (click)="openFullRoleModal()">
                  Role permissions
                </button>
              </div>
            }
          </div>
        } @else {
          <a routerLink="/super-admin/admins" class="desk-control" style="text-decoration: none;" aria-label="Platform Team Control Plane">
            <app-icon name="shield" [size]="16"></app-icon>
            <span class="desk-role-copy">
              <span class="desk-role-name">Control Plane</span>
              <span class="desk-role-mode">Non-Operator</span>
            </span>
          </a>
        }

        @if (!hospitality.isSuperAdmin() && roleService.isManager()) {
          <label class="desk-outlet">
            <app-icon name="map-pin" [size]="14"></app-icon>
            <span class="sr-only">Outlet</span>
            <select
              aria-label="Outlet"
              [ngModel]="hospitality.selectedOutletId()"
              (ngModelChange)="hospitality.setOutlet($event)"
            >
              <option value="all">All Outlets (Jaipur)</option>
              @for (outlet of hospitality.outlets(); track outlet.id) {
                <option [value]="outlet.id">{{ outlet.name }}</option>
              }
            </select>
          </label>
        }

        <div class="relative" #noticeMenu>
          <button
            type="button"
            class="desk-icon-btn"
            (click)="toggleNotifications()"
            aria-label="Notifications"
            [attr.aria-expanded]="showNotifications()"
          >
            <app-icon name="bell" [size]="18"></app-icon>
            <span class="desk-bell-dot" aria-hidden="true"></span>
          </button>
          @if (showNotifications()) {
            <div class="desk-popover desk-popover-wide">
              @if (roleService.isPlatformAdmin()) {
                <div class="flex items-center justify-between pb-2 mb-2 border-b border-[var(--border-hairline)]">
                  <span class="text-sm font-bold">Platform alerts</span>
                  <span class="text-[11px] font-semibold text-[var(--accent-ink)] tabular">{{ platform.platformAlertsCount() }} open</span>
                </div>
                <div class="flex flex-col gap-2">
                  <a routerLink="/super-admin/analytics" (click)="showNotifications.set(false)" class="desk-alert" style="text-decoration: none; color: inherit;">
                    <span class="desk-dot" style="background: var(--status-warning-dot)"></span>
                    <div>
                      <strong>{{ platform.pendingOnboarding().length }} Onboarding / KYC reviews</strong>
                      <span>Trials or unverified restaurants awaiting activation.</span>
                    </div>
                  </a>
                  <a routerLink="/super-admin/analytics" (click)="showNotifications.set(false)" class="desk-alert" style="text-decoration: none; color: inherit;">
                    <span class="desk-dot" style="background: var(--status-info-dot)"></span>
                    <div>
                      <strong>{{ platform.openTicketsCount() }} Support escalations open</strong>
                      <span>Hardware, billing, and upgrade tickets across fleet.</span>
                    </div>
                  </a>
                  <a routerLink="/super-admin/plans" (click)="showNotifications.set(false)" class="desk-alert" style="text-decoration: none; color: inherit;">
                    <span class="desk-dot" style="background: var(--status-success-dot)"></span>
                    <div>
                      <strong>{{ platform.pendingInvoicesCount() }} Pending SaaS invoices</strong>
                      <span>Review collections ledger under SaaS Plans.</span>
                    </div>
                  </a>
                </div>
              } @else {
                <div class="flex items-center justify-between pb-2 mb-2 border-b border-[var(--border-hairline)]">
                  <span class="text-sm font-bold">Live activity</span>
                  <span class="text-[11px] font-semibold text-[var(--accent-ink)]">3 new</span>
                </div>
                <div class="flex flex-col gap-2">
                  <div class="desk-alert">
                    <span class="desk-dot" style="background: var(--status-warning-dot)"></span>
                    <div>
                      <strong>Low stock: refined maida</strong>
                      <span>5 bags left. Minimum is 30.</span>
                    </div>
                  </div>
                  <div class="desk-alert">
                    <span class="desk-dot" style="background: var(--status-success-dot)"></span>
                    <div>
                      <strong>VIP arrival: Vikramaditya Rathore</strong>
                      <span>Table T-04 at Jaipur Central.</span>
                    </div>
                  </div>
                  <div class="desk-alert">
                    <span class="desk-dot" style="background: var(--status-info-dot)"></span>
                    <div>
                      <strong>Room 101 check-in</strong>
                      <span>Harshwardhan Jain, Deluxe 101.</span>
                    </div>
                  </div>
                </div>
              }
            </div>
          }
        </div>

        <div class="relative" #profileMenu>
          <button
            type="button"
            class="desk-control"
            (click)="toggleUserMenu()"
            [attr.aria-expanded]="showUserMenu()"
          >
            <span class="desk-avatar" aria-hidden="true">{{ roleService.currentUser().avatarText }}</span>
            <span class="sr-only">{{ roleService.currentUser().name }}, {{ roleService.currentRole() }}</span>
            <span class="desk-profile-copy">
              <span class="desk-profile-name">{{ roleService.currentUser().name }}</span>
              <span class="desk-profile-role">{{ roleService.isPlatformAdmin() ? 'Platform Super Admin' : roleService.currentRole() }}</span>
            </span>
            <app-icon name="chevron-down" [size]="14"></app-icon>
          </button>
          @if (showUserMenu()) {
            <div class="desk-popover desk-popover-role">
              <div class="px-2 pb-2 mb-1 border-b border-[var(--border-hairline)]">
                <p class="text-sm font-bold">{{ roleService.currentUser().name }}</p>
                <p class="text-xs text-[var(--ink-muted)]">{{ roleService.currentUser().title }}</p>
                @if (roleService.isPlatformAdmin()) {
                  <p class="mt-2 font-mono text-[11px]">Platform Ops · Non-Operator</p>
                } @else {
                  <p class="mt-2 font-mono text-[11px]">PIN {{ roleService.currentUser().pin }} · {{ entitlements.currentPlan() }}</p>
                }
              </div>
              @if (roleService.isPlatformAdmin()) {
                <a routerLink="/super-admin/admins" class="desk-menu-row" style="text-decoration: none;" (click)="showUserMenu.set(false)">
                  <app-icon name="users" [size]="15"></app-icon>
                  Platform team &amp; RBAC
                </a>
                <a routerLink="/login" class="desk-menu-row" style="text-decoration: none;" (click)="showUserMenu.set(false)">
                  <app-icon name="lock" [size]="15"></app-icon>
                  Switch account / Sign in
                </a>
              } @else {
                <button type="button" class="desk-menu-row" (click)="openFullRoleModal(); showUserMenu.set(false)">
                  <app-icon name="users" [size]="15"></app-icon>
                  Switch staff role
                </button>
                <a routerLink="/login" class="desk-menu-row" style="text-decoration: none;" (click)="showUserMenu.set(false)">
                  <app-icon name="lock" [size]="15"></app-icon>
                  Sign in / Lock screen
                </a>
                <a routerLink="/register" class="desk-menu-row" style="text-decoration: none;" (click)="showUserMenu.set(false)">
                  <app-icon name="plus" [size]="15"></app-icon>
                  Register restaurant
                </a>
                <a routerLink="/forgot-password" class="desk-menu-row" style="text-decoration: none;" (click)="showUserMenu.set(false)">
                  <app-icon name="unlock" [size]="15"></app-icon>
                  Forgot password
                </a>
              }
              <button type="button" class="desk-menu-row" (click)="hospitality.resetAllDemoData(); showUserMenu.set(false)">
                <app-icon name="refresh" [size]="15"></app-icon>
                Reset demo data
              </button>
            </div>
          }
        </div>
      </div>
    </header>

    <app-role-switcher-modal #roleModal></app-role-switcher-modal>
  `,
})
export class HeaderComponent {
  @Input() navOpen = false;
  @Output() menu = new EventEmitter<void>();
  @ViewChild('roleModal') roleModal!: RoleSwitcherModalComponent;
  @ViewChild('searchInput') searchInput?: ElementRef<HTMLInputElement>;
  @ViewChild('menuButton') menuButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('roleMenu') roleMenu?: ElementRef<HTMLElement>;
  @ViewChild('noticeMenu') noticeMenu?: ElementRef<HTMLElement>;
  @ViewChild('profileMenu') profileMenu?: ElementRef<HTMLElement>;

  showNotifications = signal(false);
  showUserMenu = signal(false);
  showRoleDropdown = signal(false);
  searchOpen = signal(false);

  constructor(
    public hospitality: HospitalityService,
    public entitlements: EntitlementsService,
    public roleService: RoleService,
    public platform: PlatformAdminService,
    private router: Router,
    private toast: ToastService
  ) {}

  exitPreview() {
    this.platform.exitTenantPreview();
    this.router.navigateByUrl('/super-admin/tenants');
  }

  toggleSuperAdminMode() {
    this.hospitality.toggleSuperAdmin();
    this.showUserMenu.set(false);
    this.router.navigateByUrl(this.hospitality.isSuperAdmin() ? '/super-admin/tenants' : '/dashboard');
  }

  @HostListener('document:keydown', ['$event'])
  onSearchShortcut(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.searchOpen.set(true);
      setTimeout(() => this.searchInput?.nativeElement.focus(), 0);
      return;
    }
    if (event.key === 'Escape') {
      this.showNotifications.set(false);
      this.showUserMenu.set(false);
      this.showRoleDropdown.set(false);
      if (this.searchOpen() && window.matchMedia('(max-width: 390px)').matches) {
        this.searchOpen.set(false);
      }
    }
  }

  openSearch() {
    this.searchOpen.update((open) => !open);
    if (this.searchOpen()) setTimeout(() => this.searchInput?.nativeElement.focus(), 0);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as Node;
    if (this.roleMenu && !this.roleMenu.nativeElement.contains(target)) this.showRoleDropdown.set(false);
    if (this.noticeMenu && !this.noticeMenu.nativeElement.contains(target)) this.showNotifications.set(false);
    if (this.profileMenu && !this.profileMenu.nativeElement.contains(target)) this.showUserMenu.set(false);
  }

  focusMenu() {
    this.menuButton?.nativeElement.focus();
  }

  toggleNotifications() {
    this.showNotifications.update((v) => !v);
    this.showUserMenu.set(false);
    this.showRoleDropdown.set(false);
  }

  toggleUserMenu() {
    this.showUserMenu.update((v) => !v);
    this.showNotifications.set(false);
    this.showRoleDropdown.set(false);
  }

  toggleRoleDropdown() {
    this.showRoleDropdown.update((v) => !v);
    this.showUserMenu.set(false);
    this.showNotifications.set(false);
  }

  selectRole(staff: any) {
    this.roleService.switchUser(staff);
    this.showRoleDropdown.set(false);
  }

  openFullRoleModal() {
    this.showRoleDropdown.set(false);
    this.showUserMenu.set(false);
    this.roleModal.open();
  }

  roleIcon(role: string) {
    if (role === 'waiter') return 'utensils';
    if (role === 'chef') return 'chef-hat';
    if (role === 'cashier') return 'billing';
    return 'shield';
  }
}
