import { Component, DestroyRef, effect, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { DiningCustomer, DiningCustomerScope, LiveTablesService } from '../../core/tenant/live-tables.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

@Component({
  selector: 'app-dining-customer',
  standalone: true,
  template: `
    <fieldset class="customer-details desk-form">
      <legend>Customer details (optional)</legend>
      <label>Phone number
        <input class="desk-input" type="tel" autocomplete="off" maxlength="40"
          [value]="phone()" [disabled]="(!autoLookup() && busy()) || disabled()" (input)="changePhone($any($event.target).value)" />
      </label>
      @if (!autoLookup() || error()) { <div class="book-actions">
        <button type="button" [disabled]="busy() || disabled() || !phone().trim()" (click)="lookup()">{{ autoLookup() ? 'Retry lookup' : 'Find customer' }}</button>
      </div> }
      @if (busy()) { <p role="status">Finding customer…</p> }
      @if (match() === 'existing') {
        <p class="book-note">Found {{ name() || 'a customer record for this number' }}.</p>
      } @else if (match() === 'new') {
        <label>Name (optional)
          <input class="desk-input" maxlength="120" [value]="name()" [disabled]="busy() || disabled()"
            (input)="changeName($any($event.target).value)" />
        </label>
        <p class="book-note">A customer record will be created when these details are saved.</p>
      }
      @if (match() && !selected()) {
        <div class="book-actions">
          <button type="button" [disabled]="busy() || disabled()" (click)="useCustomer()">
            {{ sessionId() ? 'Attach customer' : 'Use customer details' }}
          </button>
        </div>
      }
      @if (selected()) {
        <p class="book-note" role="status">{{ sessionId() ? 'Customer attached to this session.' : 'Customer details will be saved when the table opens.' }}</p>
      }
      @if (error()) { <p class="desk-alert is-error" role="alert">{{ error() }}</p> }
    </fieldset>
  `,
  styles: ['.customer-details { min-inline-size: 0; margin: 0; padding: 12px; border: 1px solid var(--border-hairline); border-radius: var(--radius-md); }']
})
export class DiningCustomerComponent {
  private readonly api = inject(LiveTablesService);
  readonly scope = input.required<DiningCustomerScope>();
  readonly sessionId = input<string>();
  readonly autoLookup = input(false);
  readonly contextKey = input('');
  private timer:ReturnType<typeof setTimeout>|undefined;
  private cancelTimer(){if(this.timer!==undefined){clearTimeout(this.timer);this.timer=undefined;}}
  readonly disabled = input(false);
  readonly customerChange = output<DiningCustomer | null>();
  readonly phone = signal('');
  readonly name = signal('');
  readonly match = signal<'existing' | 'new' | null>(null);
  readonly selected = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  private generation = 0;

  constructor() {
    effect(() => {
      this.scope();
      this.sessionId();
      this.contextKey();
      this.reset();
    });
    inject(DestroyRef).onDestroy(() => { this.generation++; this.cancelTimer(); });
  }

  private reset(): void {
    this.cancelTimer();
    this.generation++;
    this.phone.set('');
    this.name.set('');
    this.match.set(null);
    this.selected.set(false);
    this.busy.set(false);
    this.error.set('');
  }

  changePhone(value: string): void {
    this.reset();
    this.phone.set(value);
    this.customerChange.emit(null);
    if(this.autoLookup() && normalizeDiningCustomer(value,'')){
      const generation=this.generation;
      this.timer=setTimeout(()=>{if(generation===this.generation)void this.lookup();},350);
    }
  }

  changeName(value: string): void {
    this.name.set(value);
    this.selected.set(false);
    this.customerChange.emit(null);
    if(this.autoLookup() && !this.sessionId() && this.match()==='new')this.emitSelection();
  }

  private emitSelection():void {
    const customer=normalizeDiningCustomer(this.phone(),this.name());
    if(!customer || !this.match())return;
    this.customerChange.emit(customer);this.selected.set(true);
  }

  async lookup(): Promise<void> {
    if (this.busy() || this.disabled() || !normalizeDiningCustomer(this.phone(),'')) return;
    this.cancelTimer();
    const generation = ++this.generation;
    this.selected.set(false);
    this.customerChange.emit(null);
    this.match.set(null);
    this.name.set('');
    this.error.set('');
    this.busy.set(true);
    try {
      const match = await firstValueFrom(this.api.findCustomer(this.scope(), normalizeDiningCustomer(this.phone(),'')!.phone));
      if (generation !== this.generation) return;
      this.name.set(match.customer?.name ?? '');
      this.match.set(match.customer ? 'existing' : 'new');
      if(this.autoLookup() && !this.sessionId())this.emitSelection();
    } catch (error) {
      if (generation !== this.generation) return;
      this.error.set(extractApiErrorMessage(error));
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }

  async useCustomer(): Promise<void> {
    if (this.busy() || this.disabled() || !this.match() || this.selected()) return;
    const customer = normalizeDiningCustomer(this.phone(),this.name());
    if(!customer)return;
    const sessionId = this.sessionId();
    if (!sessionId) {
      this.customerChange.emit(customer);
      this.selected.set(true);
      return;
    }
    const generation = ++this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(this.api.attachCustomer(this.scope(), sessionId, customer));
      if (generation === this.generation) this.selected.set(true);
    } catch (error) {
      if (generation === this.generation) this.error.set(extractApiErrorMessage(error));
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
}
