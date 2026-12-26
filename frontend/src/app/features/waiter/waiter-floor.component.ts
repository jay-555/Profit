import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { DiningCustomerComponent } from '../live-tables/dining-customer.component';
import { SCOPED_OPEN_READY } from './waiter-session-opening';
import { DiningCustomer, DiningCustomerScope, LiveTable, LiveTableStatus } from '../../core/tenant/live-tables.service';
import { validSessionSummary } from '../live-tables/session-summary';
import { SessionOrderSummary } from '../../core/models/order.models';

@Component({
  selector: 'app-waiter-floor',
  standalone: true,
  imports: [CurrencyPipe,DiningCustomerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './waiter-floor.component.html',
  styleUrl: './waiter-floor.component.css'
})
export class WaiterFloorComponent {
  readonly tables = input.required<readonly LiveTable[]>();
  readonly summaries = input<readonly SessionOrderSummary[]>([]);
  readonly loading = input(false);
  readonly opening = input(false);
  readonly retrieving = input(false);
  readonly canReadSession = input(false);
  readonly sessionRequested = output<{scopeKey:string;tableId:string;sessionId:string;version:number}>();
  canSelectOccupied(table:LiveTable):boolean {
    return this.canReadSession() && !!this.scopeKey() && !this.loading() && !this.opening() && !this.retrieving() &&
      table.status==='occupied' && !!table.tableId && !!table.sessionId && Number.isSafeInteger(table.version) && table.version>=0;
  }
  selectOccupied(id:string):void {
    const table=this.tables().find(t=>t.tableId===id);
    if(!table || !this.canSelectOccupied(table) || !table.sessionId)return;
    this.clearSelection();
    this.sessionRequested.emit({scopeKey:this.scopeKey(),tableId:table.tableId,sessionId:table.sessionId,version:table.version});
  }
  readonly openRequested = output<{scopeKey:string;tableId:string;version:number;guests:number;customer:DiningCustomer}>();
  readonly customerScope=input<DiningCustomerScope|null>(null);
  readonly lookupAllowed=input(false);
  readonly customerContext=computed(()=>{
    const table=this.selected(),scope=this.customerScope();
    return table&&scope&&this.onboarding()?JSON.stringify([this.scopeKey(),scope.tenantId,scope.outletId,table.tableId,table.version]):'';
  });
  private readonly resolvedCustomer=signal<{key:string;customer:DiningCustomer}|null>(null);
  readonly normalizedCustomer=computed(()=>{
    const r=this.resolvedCustomer(),key=this.customerContext();
    return key&&r?.key===key&&this.lookupAllowed()?r.customer:null;
  });
  acceptCustomer(customer:DiningCustomer|null,key:string):void {
    if(!key||key!==this.customerContext()||!this.lookupAllowed()||this.opening()){this.clearCustomer();return;}
    const normalized=customer?normalizeDiningCustomer(customer.phone,customer.name??''):null;
    this.resolvedCustomer.set(normalized?{key,customer:normalized}:null);
  }
  readonly openingReady = SCOPED_OPEN_READY;
  readonly canSubmit = computed(() => this.openingReady && this.lookupAllowed() && !this.opening() && !this.retrieving() && this.onboarding() && this.canContinue() && !!this.normalizedCustomer());
  submitCustomer(): void {
    const table=this.selected(),customer=this.normalizedCustomer();
    if (!this.canSubmit() || !table || !customer) return;
    this.openRequested.emit({scopeKey:this.scopeKey(),tableId:table.tableId,version:table.version,guests:this.guests(),customer});
  }
  clearCustomer(): void { this.resolvedCustomer.set(null); }
  backToGuests(): void { if (!this.opening()) { this.clearCustomer(); this.onboarding.set(false); } }
  // Parent supplies the verified tenant/outlet/access revision identity.
  readonly scopeKey = input.required<string>();
  private readonly selection = signal<{scope:string;id:string;version:number;seats:number}|null>(null);
  readonly selected = computed(() => {
    const choice = this.selection();
    if (!choice || choice.scope !== this.scopeKey() || this.loading()) return null;
    const table = this.tables().find(t => t.tableId === choice.id);
    return table && this.isSelectable(table) && table.version === choice.version && table.seats === choice.seats ? table : null;
  });
  readonly guests = signal(1);
  readonly canContinue = computed(() => {
    const table = this.selected(), count = this.guests();
    return !!table && Number.isSafeInteger(count) && count >= 1 && count <= Math.min(99,table.seats);
  });
  readonly onboarding = signal(false);
  constructor() {
    effect(() => {
      if (!this.selected()) this.clearSelection();
      else if(!this.lookupAllowed())this.clearCustomer();
    });
  }
  isSelectable(table: LiveTable): boolean {
    return !!this.scopeKey() && !this.loading() && !!table.tableId && table.status === 'available' &&
      table.sessionId === null && Number.isSafeInteger(table.version) && table.version >= 0 &&
      Number.isSafeInteger(table.seats) && table.seats > 0;
  }
  selectTable(id: string): void {
    if (this.opening() || this.retrieving()) return;
    const table = this.tables().find(t => t.tableId === id);
    if (!table || !this.isSelectable(table)) { this.clearSelection(); return; }
    this.clearCustomer(); this.guests.set(1); this.onboarding.set(false);
    this.selection.set({scope:this.scopeKey(),id:table.tableId,version:table.version,seats:table.seats});
  }
  continueToCustomer(): void { if (this.canContinue()) this.onboarding.set(true); }
  clearSelection(): void { this.clearCustomer(); this.selection.set(null); this.guests.set(1); this.onboarding.set(false); }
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
  readonly summaryMap = computed(() => new Map(this.summaries().filter(validSessionSummary).filter(s=>this.summaries().filter(other=>other?.sessionId===s.sessionId).length===1).map(s => [s.sessionId,s])));
  readonly statuses = ['all','available','occupied','cleaning'] as const;
  clearFilters() { this.area.set(''); this.status.set('all'); }
}
