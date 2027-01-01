import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';
import { InventoryStore } from './inventory.store';

interface Line { itemId: string; name: string; unit: string; quantity: number; unitCost: number }
interface Order {
  id: string; number: number; supplier: string; status: string; createdAt: string;
  lines: (Line & {received: number})[];
}
type Command =
  | { action: 'order'; supplierId: string; lines: {itemId:string; quantity:number; unitCost:number}[] }
  | { action: 'receive'; orderId: string; itemId: string; quantity: number; reference: string }
  | { action: 'cancel'; orderId: string }
  | { action: 'transfer'; destinationId: string; itemId: string; quantity: number; reference: string };
interface Pending { body: Command & {operationId: string}; label: string }

@Component({
  selector: 'app-supply', standalone: true, imports: [CurrencyPipe, DatePipe, FormsModule],
  templateUrl: './supply.component.html', styleUrl: './supply.component.css'
})
export class SupplyComponent {
  readonly store = inject(InventoryStore);
  readonly outlets = inject(OutletSelectionService);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiBaseUrl + '/tenants/current/inventory/supply';
  readonly scope = computed(() => {
    const outlet = this.outlets.selected(), user = this.auth.user()?.id;
    return user && outlet?.isActive && outlet.tenantId === this.tenant.activeTenantId()
      ? { outlet, key: ['supply',user,outlet.tenantId,outlet.id].join(':'),
          headers: {'X-Tenant-Id':outlet.tenantId,'X-Outlet-Id':outlet.id} } : null;
  });
  readonly destinations = computed(() => this.outlets.choices().filter(o =>
    o.isActive && o.tenantId === this.scope()?.outlet.tenantId && o.id !== this.scope()?.outlet.id));
  readonly items = computed(() => this.store.items().filter(i => i.isActive && i.tenantId === this.scope()?.outlet.tenantId));
  readonly suppliers = computed(() => this.store.suppliers().filter(s => s.isActive && s.tenantId === this.scope()?.outlet.tenantId));
  readonly orders = signal<Order[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly pending = signal<Pending | null>(null);
  readonly recovery = signal(false);
  readonly lines = signal<Line[]>([]);
  readonly total = computed(() => this.lines().reduce((sum,l) => sum + l.quantity * l.unitCost,0));
  mode: 'orders' | 'new' | 'transfer' | 'history' = 'orders';
  offset = 0;
  supplierId = '';
  itemId = '';
  destinationId = '';
  quantity = 1;
  unitCost = 0;
  reference = '';
  private sequence = 0;

  constructor() {
    const release = this.outlets.registerBlocker(() => this.busy() || !!this.pending() || this.lines().length > 0);
    inject(DestroyRef).onDestroy(() => { this.sequence++; release(); });
    effect(() => {
      const scope = this.scope();
      untracked(() => {
        ++this.sequence;
        this.busy.set(false);
        this.orders.set([]);
        this.reset();
        this.message.set('');
        if (!scope) return;
        try {
          const saved = sessionStorage.getItem(scope.key);
          if (saved) {
            this.pending.set(JSON.parse(saved));
            this.recovery.set(true);
          }
        } catch { this.error.set('Cannot read pending operations. Check browser storage.'); return; }
        void this.load();
      });
    });
  }

  reset() {
    this.mode = 'orders';
    this.offset = 0;
    this.lines.set([]);
    this.pending.set(null);
    this.recovery.set(false);
    this.error.set('');
    this.supplierId = this.itemId = this.destinationId = this.reference = '';
    this.quantity = 1;
    this.unitCost = 0;
  }

  async load(offset = 0) {
    const scope = this.scope();
    if (!scope || this.busy()) return;
    const seq = ++this.sequence;
    this.busy.set(true);
    this.error.set('');
    this.offset = offset;
    this.orders.set([]);
    try {
      const rows = await firstValueFrom(this.http.get<Order[]>(this.url, {
        headers:scope.headers, params:{ history:this.mode === 'history', offset }
      }).pipe(timeout(15000)));
      if (this.sequence === seq && this.scope() === scope) this.orders.set(rows);
    } catch (e) {
      if (this.sequence === seq) this.error.set(this.failure(e));
    } finally { if (this.sequence === seq) this.busy.set(false); }
  }

  private failure(error: unknown) {
    return error instanceof HttpErrorResponse && error.error?.detail ||
      'Could not confirm the operation. Refresh the list before continuing.';
  }

  addLine() {
    const item = this.items().find(i => i.id === this.itemId);
    if (!item || !this.quantity || this.quantity <= 0 || this.unitCost == null || this.unitCost < 0 ||
        this.lines().some(l => l.itemId === this.itemId)) {
      this.error.set('Choose a new ingredient, positive quantity and valid cost.');
      return;
    }
    this.lines.update(lines => [...lines,{itemId:item.id,name:item.name,unit:item.baseUnit,
      quantity:this.quantity,unitCost:this.unitCost}]);
    this.error.set('');
    this.itemId = '';
    this.quantity = 1;
    this.unitCost = 0;
  }

  remove(id: string) { this.lines.update(lines => lines.filter(l => l.itemId !== id)); }

  reviewOrder() {
    const supplier = this.suppliers().find(s => s.id === this.supplierId);
    if (!supplier || !this.lines().length) return;
    this.review({action:'order',supplierId:supplier.id,lines:this.lines().map(({itemId,quantity,unitCost}) =>
      ({itemId,quantity,unitCost}))}, 'Create purchase order for ' + supplier.name + ' · ₹' + this.total().toFixed(2));
  }

  transfer() {
    const item = this.items().find(i => i.id === this.itemId);
    const destination = this.destinations().find(o => o.id === this.destinationId);
    if (!item || !destination || !this.quantity || this.quantity <= 0) return;
    this.review({action:'transfer',destinationId:destination.id,itemId:item.id,quantity:this.quantity,reference:this.reference},
      'Move ' + this.quantity + ' ' + item.baseUnit + ' of ' + item.name + ' to ' + destination.name);
  }

  review(command: Command, label: string) {
    if (!this.store.canManageInventory() || this.busy() || this.pending()) return;
    this.pending.set({body:{...command,operationId:crypto.randomUUID()},label});
    this.error.set('');
    this.message.set('');
  }

  async confirm() {
    const scope = this.scope(), request = this.pending();
    if (!scope || !request || this.busy() || !this.store.canManageInventory()) return;
    const seq = ++this.sequence;
    this.busy.set(true);
    this.error.set('');
    try {
      sessionStorage.setItem(scope.key, JSON.stringify(request));
      this.recovery.set(true);
      await firstValueFrom(this.http.post<void>(this.url,request.body,{headers:scope.headers}).pipe(timeout(20000)));
      sessionStorage.removeItem(scope.key);
      if (this.sequence !== seq || this.scope() !== scope) return;
      this.reset();
      this.message.set('Saved. ' + request.label);
      this.busy.set(false);
      void this.store.loadOutletScope(scope.outlet.id);
      await this.load();
    } catch (e) {
      if (this.sequence !== seq) return;
      if (e instanceof HttpErrorResponse && [400,403,409,503].includes(e.status)) {
        sessionStorage.removeItem(scope.key);
        this.recovery.set(false);
      }
      this.error.set(this.failure(e));
    } finally { if (this.sequence === seq) this.busy.set(false); }
  }
}
