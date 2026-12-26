import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from '@angular/core';
import { BUSINESS_ADDRESS_MAX, BUSINESS_NAME_MAX, CustomerBusiness, CustomerBusinessEdit, businessError, cleanBusiness } from '../../core/tenant/customer-business';

/** GSTIN, business name and address, used on the ticket and on the customer's profile. Emits only details the server accepts. */
@Component({
  selector: 'app-gst-details-form',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form (submit)="$event.preventDefault(); submit()">
      <label>GSTIN<input name="gstin" maxlength="20" autocomplete="off" autocapitalize="characters" placeholder="15 characters"
        [value]="form().gstin" [disabled]="busy()" (input)="edit('gstin', $any($event.target).value)"></label>
      <label>Business name<input name="businessName" [attr.maxlength]="nameMax" autocomplete="off"
        [value]="form().name" [disabled]="busy()" (input)="edit('name', $any($event.target).value)"></label>
      <label>Business address<input name="businessAddress" [attr.maxlength]="addressMax" autocomplete="off"
        [value]="form().address" [disabled]="busy()" (input)="edit('address', $any($event.target).value)"></label>
      <p>These print on the customer's bills. Clear all three to remove them.</p>
      @if (problem() || error()) { <p class="error" role="alert">{{ problem() || error() }}</p> }
      <div class="actions">
        <button class="primary" type="submit" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save GST details' }}</button>
        <button type="button" [disabled]="busy()" (click)="cancelled.emit()">Cancel</button>
      </div>
    </form>`,
  styles: [`
    form { display: grid; gap: 10px; }
    label { display: grid; gap: 4px; font-size: .85rem; font-weight: 600; }
    input { min-height: 44px; padding: 0 12px; border: 1px solid var(--border-strong); border-radius: 10px; font: inherit; font-size: 1rem; width: 100%; box-sizing: border-box; }
    input[name=gstin] { text-transform: uppercase; }
    input[name=gstin]::placeholder { text-transform: none; }
    p { margin: 0; font-size: .85rem; color: var(--ink-tertiary, #5E6480); }
    .error { padding: 8px 10px; border-radius: 8px; background: var(--status-danger-bg); color: var(--status-danger-ink); }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    button { min-height: 44px; padding: 0 16px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; cursor: pointer; }
    .primary { background: var(--accent-primary, #3B3FB0); border-color: var(--accent-primary, #3B3FB0); color: #fff; }
    button:disabled { opacity: .55; cursor: not-allowed; }
  `],
})
export class GstDetailsFormComponent {
  readonly value = input.required<CustomerBusiness>();
  readonly busy = input(false);
  /** Why the server refused the last save. */
  readonly error = input('');
  readonly saved = output<CustomerBusiness>();
  readonly cancelled = output<void>();
  readonly nameMax = BUSINESS_NAME_MAX;
  readonly addressMax = BUSINESS_ADDRESS_MAX;
  readonly form = signal<CustomerBusinessEdit>({ gstin: '', name: '', address: '' });
  readonly problem = signal('');

  constructor() {
    effect(() => {
      const v = this.value();
      untracked(() => { this.form.set({ gstin: v.gstin ?? '', name: v.name ?? '', address: v.address ?? '' }); this.problem.set(''); });
    });
  }

  edit(field: keyof CustomerBusinessEdit, value: string) { this.form.update(f => ({ ...f, [field]: value })); this.problem.set(''); }
  submit() {
    if (this.busy()) return;
    this.problem.set(businessError(this.form()));
    if (!this.problem()) this.saved.emit(cleanBusiness(this.form()));
  }
}
