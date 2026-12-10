import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { LiveTable, LiveTableStatus } from '../../core/tenant/live-tables.service';
import { SessionOrderSummary } from '../../core/models/order.models';

@Component({
  selector: 'app-waiter-floor',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './waiter-floor.component.html',
  styleUrl: './waiter-floor.component.css'
})
export class WaiterFloorComponent {
  readonly tables = input.required<readonly LiveTable[]>();
  readonly summaries = input<readonly SessionOrderSummary[]>([]);
  readonly loading = input(false);
  readonly area = signal('');
  readonly status = signal<LiveTableStatus | 'all'>('all');
  readonly areas = computed(() => Array.from(new Map(this.tables().map(t => [t.areaId,t.areaName])).entries()).map(([id,name]) => ({id,name})));
  readonly counts = computed(() => ({
    total: this.tables().length,
    available: this.tables().filter(t => t.status === 'available').length,
    occupied: this.tables().filter(t => t.status === 'occupied').length,
    cleaning: this.tables().filter(t => t.status === 'cleaning').length
  }));
  readonly groups = computed(() => this.areas()
    .filter(a => !this.area() || a.id === this.area())
    .map(a => ({...a,tables:this.tables().filter(t => t.areaId === a.id && (this.status() === 'all' || t.status === this.status()))}))
    .filter(a => a.tables.length > 0));
  readonly summaryMap = computed(() => new Map(this.summaries().filter(s => s.currency === 'INR').map(s => [s.sessionId,s])));
  readonly statuses = ['all','available','occupied','cleaning'] as const;
  clearFilters() { this.area.set(''); this.status.set('all'); }
}
