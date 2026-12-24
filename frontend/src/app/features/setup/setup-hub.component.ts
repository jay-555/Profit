import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { Component, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-setup-hub',
  standalone: true,
  imports: [OperationsHeaderComponent, RouterLink],
  templateUrl: './setup-hub.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './setup-hub.component.css'
})
export class SetupHubComponent {
  readonly sections = [
    { title: 'General Setup', description: 'Restaurant details, outlet information, taxes and opening hours.', route: '/setup/general', icon: 'general' },
    { title: 'Outlets', description: 'Create and edit outlet names and codes.', route: '/setup/outlets', icon: 'outlets' },
    { title: 'Tables & Areas', description: 'Dining areas, table numbers and seating capacity.', route: '/setup/tables', icon: 'tables' },
    { title: 'Billing & Payments', description: 'Review GST, invoice preferences and payment configuration scope.', route: '/setup/billing', icon: 'billing' },
    { title: 'Coupons', description: 'Create, list and disable discount coupons for the selected outlet.', route: '/setup/coupons', icon: 'billing' },
    { title: 'Menu Settings', description: 'Configure categories, outlets and kitchen stations.', route: '/menu/settings', icon: 'menu' }
  ] as const;
}
