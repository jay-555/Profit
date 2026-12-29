import { ChangeDetectionStrategy, Component, OnInit, computed, input, output, signal } from '@angular/core';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { normalizeDeliveryAddress } from '../../core/tenant/live-tables.service';
import { ModalComponent } from '../../shared/ui/modal.component';

export interface DeliveryCustomer { phone: string; name: string; address: string; }

/** Who a new delivery goes to, and where: one button on the order, and a dialog to add or change it. */
@Component({
  selector: 'app-delivery-customer',
  standalone: true,
  imports: [ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="tc-chip" [class.on]="filled()" (click)="edit()"
      [title]="filled() ? value().address : ''" [attr.aria-label]="filled() ? 'Change customer and address: ' + value().name + ', ' + value().address : 'Add customer and address'">
      @if (filled()) { <strong>{{ value().name }}</strong><span class="dc-address">{{ value().address }}</span> } @else { + Customer & address }
    </button>
    <app-modal [open]="!!draft()" heading="Delivery customer" (closed)="draft.set(null)">
      @if (draft(); as d) {
        <form id="delivery-customer" class="dc-form" (submit)="$event.preventDefault(); save()">
          <label>Customer phone
            <input type="tel" inputmode="tel" autocomplete="off" maxlength="40" placeholder="10-digit mobile" [value]="d.phone" (input)="patch({ phone: $any($event.target).value })" /></label>
          @if (d.phone.trim() && !phoneOk()) { <p class="dc-hint">Enter a valid mobile number.</p> }
          <label>Customer name
            <input autocomplete="off" maxlength="120" [value]="d.name" (input)="patch({ name: $any($event.target).value })" /></label>
          <label>Delivery address
            <textarea maxlength="300" rows="3" placeholder="House, street, area" [value]="d.address" (input)="patch({ address: $any($event.target).value })"></textarea></label>
        </form>
      }
      <button modal-actions type="button" class="ui-button" (click)="draft.set(null)">Cancel</button>
      <button modal-actions type="submit" form="delivery-customer" class="book-primary" [disabled]="!valid()">Save</button>
    </app-modal>
  `,
  styles: [`
    :host { display: contents; }
    .tc-chip { display: inline-flex; align-items: center; background: #fff; color: var(--accent-ink, #2C2E80); font: inherit; cursor: pointer; }
    .tc-chip.on { color: var(--ink-primary, #171933); }
    .dc-address { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 400; color: var(--ink-tertiary, #5E6480); }
    .dc-form { display: grid; gap: 10px; padding: 6px; margin: -6px; }
    .dc-form label { display: grid; gap: 4px; font-size: .85rem; font-weight: 600; }
    .dc-form :is(input, textarea) { box-sizing: border-box; width: 100%; min-height: 44px; padding: 8px 12px; border: 1px solid var(--border-strong, #8A90A6); border-radius: 10px; font: inherit; font-size: 1rem; font-weight: 400; }
    .dc-hint { margin: 0; font-size: .85rem; color: var(--ink-tertiary, #5E6480); }
  `],
})
export class DeliveryCustomerComponent implements OnInit {
  readonly value = input.required<DeliveryCustomer>();
  readonly saved = output<DeliveryCustomer>();
  readonly draft = signal<DeliveryCustomer | null>(null);
  readonly filled = computed(() => !!this.value().name.trim() && !!this.value().address.trim());
  readonly phoneOk = computed(() => !!normalizeDiningCustomer(this.draft()?.phone ?? '', ''));
  readonly valid = computed(() => {
    const d = this.draft();
    return !!d && !!normalizeDiningCustomer(d.phone, d.name)?.name && !!normalizeDeliveryAddress(d.address);
  });

  /** Choosing Delivery asks for the customer straight away, so it takes no extra tap. */
  ngOnInit(): void {
    const { phone, name, address } = this.value();
    if (!(phone + name + address).trim()) this.edit();
  }
  edit(): void { this.draft.set({ ...this.value() }); }
  patch(change: Partial<DeliveryCustomer>): void { this.draft.update(d => d && { ...d, ...change }); }
  save(): void {
    const d = this.draft();
    if (!d || !this.valid()) return;
    this.saved.emit(d);
    this.draft.set(null);
  }
}
