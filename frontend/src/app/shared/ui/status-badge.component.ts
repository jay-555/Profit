import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export type StatusTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const TONES: Record<string, StatusTone> = {
  available: 'success', active: 'success', paid: 'success', ready: 'success', served: 'success', completed: 'success', confirmed: 'success',
  occupied: 'info', preparing: 'info', open: 'info', draft: 'neutral', queued: 'neutral', issued: 'info',
  partially_paid: 'warning', pending: 'warning', reserved: 'warning', cleaning: 'warning', expiring: 'warning',
  cancelled: 'danger', voided: 'danger', failed: 'danger', inactive: 'danger', suspended: 'danger', expired: 'danger'
};

/** Small coloured label for a status. Pass tone, or let it be derived from the status value. */
@Component({
  selector: 'app-status-badge',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="ui-badge" [class]="'ui-badge is-' + resolvedTone()">{{ text() }}</span>`
})
export class StatusBadgeComponent {
  readonly status = input.required<string>();
  readonly label = input<string>('');
  readonly tone = input<StatusTone | null>(null);
  readonly resolvedTone = computed<StatusTone>(() => this.tone() ?? statusTone(this.status()));
  readonly text = computed(() => this.label() || humanizeStatus(this.status()));
}

export function statusTone(status: string): StatusTone {
  return TONES[status.trim().toLowerCase().replace(/[\s-]+/g, '_')] ?? 'neutral';
}

export function humanizeStatus(status: string): string {
  const words = status.trim().replace(/[_-]+/g, ' ').toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}
