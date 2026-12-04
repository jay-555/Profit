import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IconComponent } from './icon.component';
import { EntitlementsService } from '../../services/entitlements.service';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-locked-feature',
  standalone: true,
  imports: [CommonModule, IconComponent],
  template: `
    <div class="desk-gate">
      <div class="desk-avatar mx-auto mb-3" style="width: 44px; height: 44px">
        <app-icon name="lock" [size]="20"></app-icon>
      </div>
      <div class="desk-kicker">{{ planRequirement }} feature</div>
      <h3>{{ featureTitle }}</h3>
      <p class="text-sm text-[var(--ink-secondary)] mb-6 leading-relaxed">
        {{ description || 'This capability is part of the ' + planRequirement + ' tier.' }}
      </p>
      <div class="flex flex-wrap items-center justify-center gap-2">
        <button type="button" class="desk-primary" (click)="upgradePlan()">Upgrade to {{ planRequirement }}</button>
        <button type="button" class="desk-secondary" (click)="contactSupport()">Contact super admin</button>
      </div>
    </div>
  `,
})
export class LockedFeatureComponent {
  @Input() featureTitle: string = 'Enterprise Feature';
  @Input() planRequirement: string = 'Enterprise';
  @Input() description?: string;

  constructor(
    private entitlements: EntitlementsService,
    private toast: ToastService
  ) {}

  upgradePlan() {
    const named = (['Starter', 'Growth', 'Enterprise'] as const).find((plan) => plan === this.planRequirement);
    const plan = named || 'Enterprise';
    this.entitlements.setPlan(plan);
    this.toast.success('Plan upgraded', `The house is now on ${plan}.`);
  }

  contactSupport() {
    this.toast.info('Request Dispatched', 'A feature entitlement request was logged for platform administrators.');
  }
}
