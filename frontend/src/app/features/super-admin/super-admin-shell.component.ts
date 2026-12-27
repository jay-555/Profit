import { Component, HostListener, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { platformSidebarMode } from './platform-sidebar-mode';

@Component({
  selector: 'app-super-admin-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <div
      class="platform-shell admin-console"
      [class.is-rail]="mode() === 'rail'"
      [class.is-drawer]="mode() === 'drawer'"
      [class.is-nav-open]="navOpen()"
    >
      @if (mode() === 'drawer' && navOpen()) {
        <button type="button" class="platform-backdrop" aria-label="Close navigation" (click)="closeNav()"></button>
      }

      <aside
        id="platform-sidebar"
        class="platform-sidebar"
        [attr.inert]="mode() === 'drawer' && !navOpen() ? '' : null"
      >
        <div class="platform-brand">
          <span class="desk-monogram" aria-hidden="true">H</span>
          <div class="platform-brand-copy">
            <strong>HospitalityOS</strong>
            <span>Platform control plane</span>
          </div>
          @if (mode() === 'drawer') {
            <button type="button" class="platform-icon-btn" aria-label="Close navigation" (click)="closeNav()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          }
        </div>

        <nav class="platform-nav" aria-label="Platform">
          <a class="platform-link" routerLink="/super-admin" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: true }" aria-label="Platform overview" data-tooltip="Platform overview" (click)="closeNav()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /></svg>
            <span class="platform-link-label">Platform overview</span>
          </a>
          <a class="platform-link" routerLink="/super-admin/restaurants" routerLinkActive="is-active" aria-label="Restaurants" data-tooltip="Restaurants" (click)="closeNav()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11 12 4l8 7" /><path d="M6 10.5V20h12v-9.5" /></svg>
            <span class="platform-link-label">Restaurants</span>
          </a>
          <a class="platform-link" routerLink="/super-admin/admins" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: true }" aria-label="Registered admins" data-tooltip="Registered Admins" (click)="closeNav()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="17" cy="9" r="2" /><path d="M16 14.5a4 4 0 0 1 4.5 3.5" /></svg>
            <span class="platform-link-label">Registered Admins</span>
          </a>
          <a class="platform-link" routerLink="/super-admin/admins/register" routerLinkActive="is-active" aria-label="Register admin" data-tooltip="Register Admin" (click)="closeNav()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            <span class="platform-link-label">Register Admin</span>
          </a>
          <a class="platform-link" routerLink="/super-admin/audit-logs" routerLinkActive="is-active" aria-label="Audit logs" data-tooltip="Audit logs" (click)="closeNav()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18H6zM9 8h6M9 12h6M9 16h3" /></svg>
            <span class="platform-link-label">Audit logs</span>
          </a>
        </nav>

        <button type="button" class="platform-link platform-signout" aria-label="Sign out" data-tooltip="Sign out" (click)="logout()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 7V5h9v14h-9v-2" /><path d="M4 12h11M12 8l4 4-4 4" /></svg>
          <span class="platform-link-label">Sign out</span>
        </button>

        @if (tip(); as hint) {
          <div class="platform-tip" [style.top.px]="hint.top" role="tooltip">{{ hint.text }}</div>
        }
      </aside>

      <main class="platform-main">
        @if (mode() === 'drawer') {
          <button
            type="button"
            class="platform-icon-btn platform-menu"
            aria-label="Open navigation"
            aria-controls="platform-sidebar"
            [attr.aria-expanded]="navOpen()"
            (click)="openNav()"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          </button>
        }
        <router-outlet />
      </main>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  host: {
    '(mouseover)': 'showTip($event)',
    '(mouseout)': 'hideTip($event)',
    '(focusin)': 'showTip($event)',
    '(focusout)': 'hideTip($event)'
  }
})
export class SuperAdminShellComponent implements OnInit {
  private readonly authService = inject(AuthService);

  readonly mode = signal(platformSidebarMode(typeof window === 'undefined' ? 1440 : window.innerWidth));
  readonly navOpen = signal(false);
  readonly tip = signal<{ text: string; top: number } | null>(null);

  ngOnInit(): void {
    this.syncMode();
  }

  @HostListener('window:resize')
  syncMode(): void {
    const next = platformSidebarMode(window.innerWidth);
    this.mode.set(next);
    if (next !== 'drawer') {
      this.navOpen.set(false);
    }
    if (next !== 'rail') {
      this.tip.set(null);
    }
  }

  @HostListener('document:keydown.escape')
  closeNav(): void {
    this.navOpen.set(false);
  }

  openNav(): void {
    this.navOpen.set(true);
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
