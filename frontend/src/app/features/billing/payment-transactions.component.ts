import { Component, computed, inject, input, signal } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { PermissionService } from '../../core/auth/permission.service';
import { environment } from '../../../environments/environment';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

interface Transaction {
  id:string; billNumber:string; method:string; channel:string; recordedAt:string;
  received:number; refunded:number; due:number; tip:number; outletId:string;
}

@Component({
  selector:'app-payment-transactions',
  standalone:true,
  imports:[CurrencyPipe,DatePipe],
  styles:[`
    summary {cursor:pointer;font-weight:650;padding:.6rem 0}
    article,.filters {display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:.75rem;padding:.75rem 0}
    article {border-top:1px solid #dfe3ec;font-variant-numeric:tabular-nums}
    small {display:block;overflow-wrap:anywhere}
  `],
  template:`
    <details class="book-card" (toggle)="open($event)">
      <summary>Payment transactions</summary>
      <div class="filters">
        @if (admin()) {
          <label><input type="checkbox" [checked]="all()" [disabled]="busy()" (change)="all.set(!all());load(0)"> All outlets</label>
        }
        <button type="button" [disabled]="busy()" (click)="load(0)">Refresh transactions</button>
      </div>
      @if (busy()) { <p role="status">Checking transactions…</p> }
      @else if (error()) { <p role="alert">{{ error() }}</p> }
      @else {
        @for (row of rows();track row.id) {
          <article>
            <div><strong>{{ row.billNumber }} · {{ row.channel }}</strong>
              <small>{{ row.method.replace('_',' ') }} · {{ row.recordedAt | date:'dd MMM, HH:mm':'+0530' }} IST</small>
              @if (all()) { <small>{{ row.outletId }}</small> }
            </div>
            <div>
              <strong>{{ (row.received-row.refunded)/100 | currency:'INR' }} net</strong>
              @if (row.due) { <small>{{ row.due/100 | currency:'INR' }} due</small> }
              @if (row.tip) { <small>Tip {{ row.tip/100 | currency:'INR' }}</small> }
              @if (row.refunded) { <small>Refunded {{ row.refunded/100 | currency:'INR' }}</small> }
            </div>
          </article>
        } @empty { <p>No recorded payments on this page.</p> }
        <div class="book-actions">
          <button [disabled]="!offset()" (click)="load(offset()-30)">Previous</button>
          <button [disabled]="rows().length < 30" (click)="load(offset()+30)">Next</button>
        </div>
      }
    </details>
  `
})
export class PaymentTransactionsComponent {
  readonly outlet = input.required<string>();
  readonly rows = signal<Transaction[]>([]);
  readonly offset = signal(0);
  readonly busy = signal(false);
  readonly all = signal(false);
  readonly error = signal('');
  private readonly permissions = inject(PermissionService);
  readonly admin = computed(()=>this.permissions.hasPermission('tenant:manage'));
  private readonly http = inject(HttpClient);

  open(event:Event) {
    if ((event.target as HTMLDetailsElement).open) void this.load(0);
  }

  async load(offset:number) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const url=environment.apiBaseUrl+'/tenants/current/billing/transactions'+(this.all()?'/all':'');
      const rows=await firstValueFrom(this.http.get<Transaction[]>(url,{
        headers:{'X-Outlet-Id':this.outlet()},params:{offset}
      }).pipe(timeout(15000)));
      this.offset.set(offset);
      this.rows.set(rows);
    } catch(e) { this.error.set(extractApiErrorMessage(e)); }
    finally { this.busy.set(false); }
  }
}
