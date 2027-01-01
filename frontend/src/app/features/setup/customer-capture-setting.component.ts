import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { CustomerCaptureMode, LiveTablesService } from '../../core/tenant/live-tables.service';
import { customerError } from '../ticket/ticket-customer.component';

export const CUSTOMER_CAPTURE_CHOICES: { mode: CustomerCaptureMode; label: string; detail: string }[] = [
  { mode: 'optional', label: 'Optional', detail: 'Staff can add a customer from the ticket. Bills work without one.' },
  { mode: 'required_before_bill', label: 'Required before bill', detail: 'Staff can send KOTs freely, but the bill needs a customer first.' },
  { mode: 'off', label: 'Off', detail: 'Hide the Customer button on the ticket.' },
];

/** Per outlet: whether the ticket asks for the customer's mobile number. */
@Component({
  selector: 'app-customer-capture-setting',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="book-card desk-form" aria-labelledby="customer-capture-heading">
      <h2 id="customer-capture-heading">Customer details on bills</h2>
      <p class="book-note">Choose whether staff add the customer's mobile number on the ticket at this outlet. It never blocks sending a KOT.</p>
      @if (loading()) { <p class="book-note" role="status">Loading…</p> }
      @else {
        <fieldset class="capture-choices" [disabled]="!canManage() || busy()">
          <legend class="visually-hidden">Customer details</legend>
          @for (c of choices; track c.mode) {
            <label class="capture-choice">
              <input type="radio" name="customer-capture" [value]="c.mode" [checked]="draft() === c.mode" (change)="draft.set(c.mode)" />
              <span><strong>{{ c.label }}</strong><small>{{ c.detail }}</small></span>
            </label>
          }
        </fieldset>
        @if (canManage()) {
          <div class="book-actions">
            <button type="button" class="book-primary" [disabled]="busy() || draft() === saved()" (click)="save()">{{ busy() ? 'Saving…' : 'Save' }}</button>
          </div>
        } @else { <p class="book-note">Only the owner or an admin can change this.</p> }
      }
      @if (status()) { <p class="book-note" role="status">{{ status() }}</p> }
      @if (error()) { <div class="desk-alert is-error" role="alert">{{ error() }}</div> }
    </section>
  `,
  styles: [`
    .capture-choices { border: 0; margin: 0; padding: 0; display: grid; gap: 8px; }
    .capture-choice { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--border-hairline, #E3E5EE); border-radius: 10px; cursor: pointer; }
    .capture-choice input { margin-top: 4px; }
    .capture-choice span { display: grid; gap: 2px; }
    .capture-choice small { color: var(--ink-tertiary, #5E6480); }
    .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  `],
})
export class CustomerCaptureSettingComponent {
  private readonly api = inject(LiveTablesService);
  private readonly tenant = inject(TenantService);
  private readonly permissions = inject(PermissionService);
  readonly outletId = input.required<string>();
  readonly choices = CUSTOMER_CAPTURE_CHOICES;
  readonly canManage = computed(() => this.permissions.hasPermission('tenant:manage'));
  readonly saved = signal<CustomerCaptureMode>('optional');
  readonly draft = signal<CustomerCaptureMode>('optional');
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly status = signal('');
  readonly error = signal('');

  private scope() {
    const tenantId = this.tenant.activeTenantId(), outletId = this.outletId();
    return tenantId && outletId ? { tenantId, outletId } : null;
  }

  constructor() {
    effect(() => { this.outletId(); untracked(() => void this.load()); });
  }

  async load() {
    const scope = this.scope();
    this.status.set(''); this.error.set('');
    if (!scope) { this.loading.set(false); return; }
    this.loading.set(true);
    try {
      const result = await firstValueFrom(this.api.customerCapture(scope).pipe(timeout(15000)));
      if (scope.outletId !== this.outletId()) return;
      this.saved.set(result.mode); this.draft.set(result.mode);
    } catch (e) {
      this.error.set(customerError(e, 'Could not load this setting.'));
    } finally { this.loading.set(false); }
  }

  async save() {
    const scope = this.scope(), mode = this.draft();
    if (!scope || this.busy()) return;
    this.busy.set(true); this.status.set(''); this.error.set('');
    try {
      await firstValueFrom(this.api.saveCustomerCapture(scope, mode).pipe(timeout(15000)));
      this.saved.set(mode);
      this.status.set('Saved.');
    } catch (e) {
      this.error.set(e && (e as { status?: number }).status === 503
        ? 'This setting needs the crm_customer_entry database update first.'
        : customerError(e, 'Could not save this setting.'));
    } finally { this.busy.set(false); }
  }
}
