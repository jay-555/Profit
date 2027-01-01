import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';

export const FREE_NOTE_MAX = 100;
/** Why a bill is free. The server keeps the same list. */
export const FREE_REASONS: readonly { code: string; label: string }[] = [
  { code: 'guest_complaint', label: 'Guest complaint' }, { code: 'long_wait', label: 'Long wait' },
  { code: 'owner_guest', label: "Owner's guest" }, { code: 'staff_meal', label: 'Staff meal' },
  { code: 'promotion', label: 'Promotion' }, { code: 'other', label: 'Other' }];
export function freeReason(code: string): string { return FREE_REASONS.find(r => r.code === code)?.label ?? 'Other'; }

export interface FreeBillAsk { reasonCode: string; note: string | null; approverEmployeeId?: string; approverPin?: string; }

/** The reason and approval for a free bill. It only asks; the bill screen that holds it makes the bill. */
@Component({
  selector: 'app-free-bill',
  standalone: true,
  imports: [CurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="fb-sum" data-free-sum>Worth {{ worthMinor() / 100 | currency:'INR' }}. The guest pays nothing and there is no tax.</p>
    <div class="fb-reasons" role="radiogroup" aria-label="Why is it free?">
      @for (r of reasons; track r.code) {
        <button type="button" role="radio" [attr.data-reason]="r.code" [attr.aria-checked]="reason() === r.code" [disabled]="busy()" (click)="reason.set(r.code)">{{ r.label }}</button>
      }
    </div>
    <label class="fb-field">Note{{ reason() === 'other' ? ' (required)' : ' (optional)' }}
      <input data-free-note autocomplete="off" [attr.maxlength]="noteMax" [value]="note()" [disabled]="busy()" (input)="note.set($any($event.target).value)" />
    </label>
    @if (needsApproval()) {
      <fieldset class="fb-approve"><legend>Manager approval</legend>
        <label class="fb-field">Mobile number or employee ID <input data-approver type="text" autocomplete="off" maxlength="64" [value]="employeeId()" [disabled]="busy()" (input)="employeeId.set($any($event.target).value)" /></label>
        <label class="fb-field">PIN <input data-approver-pin class="pin-text" type="text" inputmode="numeric" autocomplete="off" data-1p-ignore data-lpignore="true" maxlength="6" [value]="pin()" [disabled]="busy()" (input)="pin.set($any($event.target).value)" /></label>
      </fieldset>
    }
    <label class="fb-print"><input type="checkbox" data-print [checked]="printReceipt()" [disabled]="busy()" (change)="printReceiptChange.emit($any($event.target).checked)" /> Print receipt</label>
    <button type="button" class="fb-go" data-action="make-free" [disabled]="busy() || !valid()" (click)="go()">{{ busy() ? 'Closing the bill…' : 'Make bill free and close' }}</button>
    <button type="button" class="fb-back" [disabled]="busy()" (click)="cancel.emit()">Back to payment</button>
  `,
  styles: [`
    :host { display: grid; gap: 12px; }
    button { font: inherit; cursor: pointer; } button:disabled { opacity: .5; cursor: not-allowed; }
    .fb-sum { margin: 0; }
    .fb-reasons { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .fb-reasons button { min-height: 44px; border: 1px solid var(--border-strong, #8A90A6); border-radius: 10px; background: #fff; font-weight: 600; }
    .fb-reasons button[aria-checked='true'] { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; }
    .fb-field { display: grid; gap: 4px; font-size: .9rem; }
    .fb-field input { box-sizing: border-box; width: 100%; min-height: 44px; padding: 0 12px; border: 1px solid var(--border-strong, #8A90A6); border-radius: 10px; font: inherit; }
    .fb-approve { display: grid; gap: 8px; margin: 0; min-width: 0; padding: 8px 12px 12px; border: 1px solid var(--border-hairline, #D9DCE8); border-radius: 10px; }
    .fb-print { display: flex; align-items: center; gap: 8px; min-height: 44px; }
    .fb-go { min-height: 56px; border: 0; border-radius: 12px; background: var(--accent-primary, #3B3FB0); color: #fff; font-size: 1.1rem; font-weight: 700; }
    .fb-back { justify-self: start; min-height: 44px; padding: 0; border: 0; background: none; color: var(--accent-ink, #2C2E80); text-decoration: underline; }
  `],
})
export class FreeBillComponent {
  /** What the food would have cost before tax. */
  readonly worthMinor = input.required<number>();
  /** False when the person at the till may approve it themselves. */
  readonly needsApproval = input(false);
  readonly busy = input(false);
  readonly printReceipt = input(true);
  readonly printReceiptChange = output<boolean>();
  readonly confirm = output<FreeBillAsk>();
  readonly cancel = output<void>();

  readonly reasons = FREE_REASONS;
  readonly noteMax = FREE_NOTE_MAX;
  readonly reason = signal('');
  readonly note = signal('');
  readonly employeeId = signal('');
  readonly pin = signal('');
  readonly valid = computed(() => !!this.reason() && (this.reason() !== 'other' || !!this.note().trim())
    && (!this.needsApproval() || (!!this.employeeId().trim() && /^[0-9]{6}$/.test(this.pin()))));

  go() {
    if (this.busy() || !this.valid()) return;
    const approval = this.needsApproval() ? { approverEmployeeId: this.employeeId().trim(), approverPin: this.pin() } : {};
    // The PIN is used once. Another try, or the next bill, asks the manager again.
    this.pin.set('');
    this.confirm.emit({ reasonCode: this.reason(), note: this.note().trim() || null, ...approval });
  }
}
