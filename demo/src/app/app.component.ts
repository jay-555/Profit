import { Component, HostListener, OnInit, ViewChild, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs/operators';
import { SidebarComponent } from './components/shared/sidebar.component';
import { HeaderComponent } from './components/shared/header.component';
import { ToastComponent } from './components/shared/toast.component';
import { ManagerPinModalComponent } from './components/shared/manager-pin-modal.component';
import { HospitalityService } from './services/hospitality.service';
import { PlatformAdminService } from './services/platform-admin.service';
import { RoleService } from './services/role.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterOutlet, SidebarComponent, HeaderComponent, ToastComponent, ManagerPinModalComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit {
  title = 'HospitalityOS';
  navOpen = signal(false);
  onLogin = signal(false);

  @ViewChild(HeaderComponent) header?: HeaderComponent;

  constructor(
    private router: Router,
    public hospitality: HospitalityService,
    public platform: PlatformAdminService,
    public roleService: RoleService
  ) {
    this.onLogin.set(this.isAuthRoute(this.router.url));
    this.router.events.pipe(filter((event) => event instanceof NavigationEnd)).subscribe((event) => {
      const url = (event as NavigationEnd).urlAfterRedirects;
      this.onLogin.set(this.isAuthRoute(url));
      if (this.navOpen()) this.closeNav(false);
    });
  }

  private isAuthRoute(url: string): boolean {
    const clean = url.split('?')[0];
    return clean === '/login' || clean === '/register' || clean === '/forgot-password';
  }

  exitPreview() {
    this.platform.exitTenantPreview();
    this.router.navigateByUrl('/super-admin/tenants');
  }

  ngOnInit() {
    const drawer = window.matchMedia('(max-width: 768px)');
    drawer.addEventListener('change', () => {
      if (!drawer.matches && this.navOpen()) this.navOpen.set(false);
    });
  }

  @HostListener('window:resize')
  onResize() {
    if (!this.isDrawer() && this.navOpen()) this.navOpen.set(false);
  }

  @HostListener('document:keydown', ['$event'])
  onShellKey(event: KeyboardEvent) {
    if (!this.isDrawer() || !this.navOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeNav(true);
      return;
    }
    if (event.key === 'Tab') this.trapTab(event);
  }

  isDrawer() {
    return typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches;
  }

  openNav() {
    if (!this.isDrawer()) return;
    this.navOpen.set(true);
    setTimeout(() => document.querySelector<HTMLButtonElement>('#desk-sidebar .desk-close')?.focus(), 50);
  }

  closeNav(restoreFocus: boolean) {
    if (!this.navOpen()) return;
    this.navOpen.set(false);
    if (restoreFocus) setTimeout(() => this.header?.focusMenu(), 0);
  }

  private trapTab(event: KeyboardEvent) {
    const root = document.getElementById('desk-sidebar');
    if (!root) return;
    const nodes = Array.from(
      root.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select, textarea')
    ).filter((node) => !node.hasAttribute('disabled') && node.tabIndex !== -1 && node.getClientRects().length > 0);
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
