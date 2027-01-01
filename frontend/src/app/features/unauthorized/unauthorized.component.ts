import { ChangeDetectionStrategy, Component, OnInit, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RefusedAccessService } from '../../core/auth/refused-access.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { FEATURES } from '../super-admin/admin-features';

@Component({
  selector: 'app-unauthorized',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main style="max-width: 480px; margin: 4rem auto; padding: 0 1rem;">
      <div class="card">
        @if (feature) {
          <h1 style="margin-top: 0; font-size: 1.5rem;">{{ feature }} is off for your account</h1>
          <p>
            @if (owner()) {
              Your platform administrator has turned this feature off. Ask them if you need it.
            } @else {
              Ask the person who manages staff access at your restaurant if you need it.
            }
            Nothing has been deleted.
          </p>
        } @else {
          <h1 style="margin-top: 0; font-size: 1.5rem;">You can’t open this</h1>
          <p>It isn’t part of your access, or your access has just changed.</p>
        }
        <a class="btn btn-primary" routerLink="/">Go to Today</a>
      </div>
    </main>
  `
})
export class UnauthorizedComponent implements OnInit {
  private readonly tenants = inject(TenantService);
  private readonly refused = inject(RefusedAccessService).take();

  /** Named only when the whole feature is off, not when one action in it is missing. */
  readonly feature = FEATURES.find(item => item.actions[0].key === this.refused)?.name;
  readonly owner = computed(() => this.tenants.activeTenant()?.role === 'owner');

  async ngOnInit(): Promise<void> {
    // The menu may still list what was just switched off.
    try { await this.tenants.loadUserTenants(true); } catch { /* The server still decides. */ }
  }
}
