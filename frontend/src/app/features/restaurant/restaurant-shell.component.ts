import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { PlatformSidebarMode, platformSidebarMode } from '../super-admin/platform-sidebar-mode';

const SIDEBAR_CHOICE_KEY = 'hospitality_os_sidebar_mode';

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
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <div
      class="platform-shell"
      [class.is-rail]="mode() === 'rail'"
      [class.is-drawer]="mode() === 'drawer'"
      [class.is-nav-open]="navOpen()"
    >
      @if (mode() === 'drawer' && navOpen()) {
        <button type="button" class="platform-backdrop" aria-label="Close navigation" (click)="closeNav()"></button>
      }

      <aside
        id="desk-sidebar"
        class="platform-sidebar"
        [attr.inert]="mode() === 'drawer' && !navOpen() ? '' : null"
      >
        <div class="platform-brand">
          <span class="desk-monogram" aria-hidden="true">H</span>
          <div class="platform-brand-copy">
            <strong>HospitalityOS</strong>
            <span>{{ tenantService.activeTenant()?.name || 'Restaurant desk' }}</span>
          </div>
          @if (mode() === 'drawer') {
            <button type="button" class="platform-icon-btn" aria-label="Close navigation" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          }
        </div>

        <nav class="platform-nav" aria-label="Restaurant">
          <a class="platform-link" routerLink="/" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: true }" aria-label="Dashboard" data-tooltip="Dashboard" (click)="closeNav()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /></svg>
            <span class="platform-link-label">Dashboard</span>
          </a>
          @if (permissionService.hasPermission('menu:read')) {
            <a class="platform-link" routerLink="/menu" routerLinkActive="is-active" aria-label="Menu" data-tooltip="Menu" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h7v14H4zM13 5h7v14h-7z" /><path d="M7 9h2M16 9h2M16 13h2" /></svg>
              <span class="platform-link-label">Menu</span>
            </a>
          }
          @if (permissionService.hasPermission('tenant:manage')) {
            @if (mode() === 'rail') {
              <button type="button" class="platform-link" aria-label="Setup" aria-haspopup="menu" [attr.aria-expanded]="railMenuOpen()" aria-controls="setup-flyout" (click)="toggleRailMenu($event)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16" /><circle cx="9" cy="8" r="2" /><circle cx="15" cy="16" r="2" /></svg>
                <span class="platform-link-label">Setup</span>
              </button>
            } @else {
              <button type="button" class="platform-link" aria-label="Setup" [attr.aria-expanded]="setupOpen()" aria-controls="setup-subnav" (click)="toggleSetup($event)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16" /><circle cx="9" cy="8" r="2" /><circle cx="15" cy="16" r="2" /></svg>
                <span class="platform-link-label">Setup</span>
                <svg class="platform-chevron" [class.is-open]="setupOpen()" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </button>
              @if (setupOpen()) {
                <div class="platform-subnav" id="setup-subnav">
                  <a class="platform-link" routerLink="/setup/general" routerLinkActive="is-active" (click)="closeNav()">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V7l8-3 8 3v13" /><path d="M9 20v-6h6v6" /></svg>
                    <span class="platform-link-label">General Setup</span>
                  </a>
                  <a class="platform-link" routerLink="/setup/tables" routerLinkActive="is-active" (click)="closeNav()">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="8" rx="1" /><path d="M7 8V5M17 8V5M7 16v3M17 16v3" /></svg>
                    <span class="platform-link-label">Table Setup</span>
                  </a>
                  <a class="platform-link" routerLink="/setup/menu" routerLinkActive="is-active" (click)="closeNav()">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16H6z" /><path d="M9 8h6M9 12h6M9 16h4" /></svg>
                    <span class="platform-link-label">Menu Setup</span>
                  </a>
                </div>
              }
            }
          }
          @if (permissionService.hasPermission('members:read')) {
            <a class="platform-link" routerLink="/members" routerLinkActive="is-active" aria-label="Team" data-tooltip="Team" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="17" cy="9" r="2" /><path d="M16 14.5a4 4 0 0 1 4.5 3.5" /></svg>
              <span class="platform-link-label">Team</span>
            </a>
          }
        </nav>

        @if (tip(); as hint) {
          <div class="platform-tip" [style.top.px]="hint.top" role="tooltip">{{ hint.text }}</div>
        }
        @if (mode() === 'rail' && railMenuOpen()) {
          <div class="platform-flyout" id="setup-flyout" role="menu" aria-label="Setup" [style.top.px]="railMenuTop()">
            <a class="platform-link" role="menuitem" routerLink="/setup/general" routerLinkActive="is-active" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V7l8-3 8 3v13" /><path d="M9 20v-6h6v6" /></svg>
              <span class="platform-link-label">General Setup</span>
            </a>
            <a class="platform-link" role="menuitem" routerLink="/setup/tables" routerLinkActive="is-active" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="8" rx="1" /><path d="M7 8V5M17 8V5M7 16v3M17 16v3" /></svg>
              <span class="platform-link-label">Table Setup</span>
            </a>
            <a class="platform-link" role="menuitem" routerLink="/setup/menu" routerLinkActive="is-active" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16H6z" /><path d="M9 8h6M9 12h6M9 16h4" /></svg>
              <span class="platform-link-label">Menu Setup</span>
            </a>
          </div>
        }

        @if (mode() !== 'drawer') {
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

      <div class="restaurant-column">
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
          <div class="desk-account">
            <button
              type="button"
              class="desk-control"
              aria-label="Signed-in level"
              aria-haspopup="menu"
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
              <div class="desk-popover" role="menu">
                <button type="button" class="desk-menu-row" role="menuitem" (click)="logout()">Sign out</button>
              </div>
            }
          </div>
        </header>
        <main class="restaurant-viewport">
          <router-outlet />
        </main>
      </div>
    </div>
  `,
  host: {
    '(mouseover)': 'showTip($event)',
    '(mouseout)': 'hideTip($event)',
    '(focusin)': 'showTip($event)',
    '(focusout)': 'hideTip($event)'
  }
})
export class RestaurantShellComponent implements OnInit {
  private readonly authService = inject(AuthService);
  readonly tenantService = inject(TenantService);
  readonly permissionService = inject(PermissionService);

  private readonly viewport = signal<PlatformSidebarMode>(
    platformSidebarMode(typeof window === 'undefined' ? 1440 : window.innerWidth)
  );
  /** A saved desktop choice. A phone width ignores it and stays a drawer. */
  private readonly pinned = signal<'full' | 'rail' | null>(readSidebarChoice());
  readonly mode = computed<PlatformSidebarMode>(() => {
    const viewport = this.viewport();
    if (viewport === 'drawer') {
      return 'drawer';
    }
    return this.pinned() ?? viewport;
  });
  readonly navOpen = signal(false);
  readonly setupOpen = signal(true);
  readonly railMenuOpen = signal(false);
  readonly railMenuTop = signal(0);
  readonly accountOpen = signal(false);
  readonly tip = signal<{ text: string; top: number } | null>(null);

  ngOnInit(): void {
    this.syncMode();
  }

  @HostListener('window:resize')
  syncMode(): void {
    const next = platformSidebarMode(window.innerWidth);
    this.viewport.set(next);
    if (next === 'drawer') {
      this.navOpen.set(false);
    }
    if (this.mode() !== 'rail') {
      this.tip.set(null);
      this.railMenuOpen.set(false);
    }
  }

  sidebarToggleLabel(): string {
    return this.mode() === 'full' ? 'Collapse navigation' : 'Expand navigation';
  }

  toggleSidebar(): void {
    if (this.viewport() === 'drawer') {
      this.navOpen.update((open) => !open);
      return;
    }

    const next = this.mode() === 'full' ? 'rail' : 'full';
    this.pinned.set(next);
    try {
      sessionStorage.setItem(SIDEBAR_CHOICE_KEY, next);
    } catch {
      // The sidebar still toggles when storage is blocked.
    }
    this.tip.set(null);
    this.railMenuOpen.set(false);
  }

  toggleSetup(event: Event): void {
    event.stopPropagation();
    this.setupOpen.update((open) => !open);
  }

  toggleRailMenu(event: Event): void {
    event.stopPropagation();
    const button = event.currentTarget as HTMLElement;
    const rect = button.getBoundingClientRect();
    this.railMenuTop.set(rect.top + rect.height / 2);
    this.railMenuOpen.update((open) => !open);
    this.tip.set(null);
  }

  toggleAccount(event: Event): void {
    event.stopPropagation();
    this.accountOpen.update((open) => !open);
  }

  @HostListener('document:click')
  closeAccount(): void {
    this.accountOpen.set(false);
    this.railMenuOpen.set(false);
  }

  @HostListener('document:keydown.escape')
  closeNav(): void {
    this.navOpen.set(false);
    this.accountOpen.set(false);
    this.railMenuOpen.set(false);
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
    return role ? role.charAt(0).toUpperCase() + role.slice(1) : 'Signed in';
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

  logout(): void {
    void this.authService.logout();
  }
}
