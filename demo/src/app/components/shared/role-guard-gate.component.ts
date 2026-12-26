import { Component, Input, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { DemoAuthService } from '../../services/demo-auth.service';
import { RoleService } from '../../services/role.service';
import { IconComponent } from './icon.component';

@Component({
  selector: 'app-role-guard-gate',
  standalone: true,
  imports: [CommonModule, RouterLink, IconComponent],
  template: `
    <div class="desk-gate">
      <div class="desk-avatar mx-auto mb-3" style="width: 44px; height: 44px">
        <app-icon name="lock" [size]="20"></app-icon>
      </div>
      <div class="desk-kicker">Role gate</div>
      <h2>Restricted to {{ requiredRole }}</h2>
      @if (requiredRole === 'Platform Super Admin') {
        <p class="text-sm text-[var(--ink-secondary)] mb-4">
          Signed in as restaurant operator <strong>{{ roleService.currentUser().name }}</strong> ({{ roleService.currentRole() }}). Platform Super Admin is a separate non-operator account (<code>superadmin&#64;hospitalityos.in</code>).
        </p>
      } @else {
        <p class="text-sm text-[var(--ink-secondary)] mb-4">
          Signed in as {{ roleService.currentUser().name }}, {{ roleService.currentRole() }}.
        </p>
      }
      <div class="text-left bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-[10px] p-3 mb-5">
        <div class="text-[11px] font-bold tracking-[0.06em] uppercase text-[var(--ink-muted)] mb-2">Allowed for this role</div>
        <div class="flex flex-wrap gap-1.5">
          @for (rt of roleService.currentUser().allowedRoutes; track rt) {
            <span class="desk-badge">{{ rt }}</span>
          }
        </div>
      </div>
      <div class="flex flex-col sm:flex-row items-center justify-center gap-2 flex-wrap">
        @if (requiredRole === 'Platform Super Admin') {
          <button type="button" class="desk-primary" (click)="demoAuth.signInAsPlatformSuperAdminDemo()">
            <app-icon name="shield" [size]="15"></app-icon>
            Sign in as Platform Super Admin (Demo)
          </button>
          <a routerLink="/login" class="desk-secondary" style="text-decoration: none;">Open Sign In</a>
        } @else {
          <button type="button" class="desk-primary" (click)="roleService.switchRole('manager')">
            <app-icon name="shield" [size]="15"></app-icon>
            Switch to general manager
          </button>
        }
        <button type="button" class="desk-secondary" (click)="goBack()">Return to my floor</button>
      </div>
    </div>
  `,
})
export class RoleGuardGateComponent {
  @Input() requiredRole: string = 'General Manager';

  readonly demoAuth = inject(DemoAuthService);

  constructor(
    public roleService: RoleService,
    private router: Router
  ) {}

  goBack() {
    const allowed = this.roleService.currentUser().allowedRoutes[0] || '/dashboard';
    this.router.navigate([allowed]);
  }
}
