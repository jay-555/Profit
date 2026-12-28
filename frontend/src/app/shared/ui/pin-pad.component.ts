import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, booleanAttribute, computed, input, model, output, viewChild } from '@angular/core';

/**
 * A PIN box with its own number keypad. It is not a password field, so browsers never offer to save the PIN or fill one
 * in on a shared computer. A keyboard's number keys work too.
 */
@Component({
  selector: 'app-pin-pad',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'key($event)' },
  styles: [`
    :host {display:grid;gap:12px;touch-action:manipulation}
    label {display:grid;gap:6px;text-align:center;font-weight:600;color:var(--ink-secondary)}
    input {width:100%;box-sizing:border-box;min-height:52px;padding:0;border:1px solid var(--border-hairline);border-radius:var(--radius-sm);background:var(--bg-elevated);color:var(--ink-primary);font-size:1.5rem;line-height:1;letter-spacing:.35em;text-indent:.35em;text-align:center;caret-color:transparent;cursor:default}
    .keys {display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
    .keys button {min-height:56px;border:1px solid var(--border-hairline);border-radius:var(--radius-sm);background:var(--bg-surface);color:var(--ink-primary);font:inherit;font-size:1.35rem;font-weight:600;cursor:pointer;user-select:none}
    .keys button.word {font-size:.95rem;color:var(--ink-secondary)}
    .keys button:active:not(:disabled) {background:var(--accent-tint)}
    .keys button:disabled {opacity:.55;cursor:default}
    .said {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  `],
  template: `
    <label>{{ label() }}
      <input #box type="text" inputmode="none" readonly autocomplete="off" data-1p-ignore data-lpignore="true" [name]="name()" [value]="dots()"/>
    </label>
    <span class="said" role="status">{{ value().length }} digits entered</span>
    <div class="keys" role="group" aria-label="Number keypad">
      @for (digit of ['1','2','3','4','5','6','7','8','9']; track digit) {
        <button type="button" [disabled]="disabled()" (click)="add(digit)">{{ digit }}</button>
      }
      <button type="button" class="word" [disabled]="disabled()" (click)="value.set('')">Clear</button>
      <button type="button" [disabled]="disabled()" (click)="add('0')">0</button>
      <button type="button" class="word" aria-label="Delete last digit" [disabled]="disabled()" (click)="remove()">Delete</button>
    </div>
  `
})
export class PinPadComponent {
  readonly label = input.required<string>();
  readonly name = input('pin');
  /** How many digits it takes. */
  readonly digits = input(6);
  /** Shows a mark for each digit still to come. Leave out when a shorter PIN is fine too. */
  readonly exact = input(false, { transform: booleanAttribute });
  readonly disabled = input(false);
  readonly value = model('');
  /** The last digit was entered. */
  readonly complete = output<string>();
  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');
  readonly dots = computed(() => '●'.repeat(this.value().length) + (this.exact() ? '○'.repeat(Math.max(0, this.digits() - this.value().length)) : ''));

  constructor() {
    // The box opens no on-screen keyboard, so taking the focus costs nothing on a phone and lets a computer's keys work at once.
    afterNextRender(() => {
      const busy = document.activeElement;
      if (!(busy instanceof HTMLInputElement) || !busy.isConnected) this.box().nativeElement.focus({ preventScroll: true });
    });
  }

  add(digit: string): void {
    if (this.disabled() || this.value().length >= this.digits()) return;
    this.value.update(value => value + digit);
    if (this.value().length === this.digits()) this.complete.emit(this.value());
  }

  remove(): void {
    if (!this.disabled()) this.value.update(value => value.slice(0, -1));
  }

  key(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (/^[0-9]$/.test(event.key)) this.add(event.key);
    else if (event.key === 'Backspace') this.remove();
    else return;
    event.preventDefault();
  }
}
