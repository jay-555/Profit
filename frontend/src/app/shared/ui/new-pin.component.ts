import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { PinPadComponent } from './pin-pad.component';

/** Choosing a PIN: entered twice, because nobody can see what they typed. */
@Component({
  selector: 'app-new-pin',
  standalone: true,
  imports: [PinPadComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (differed()) { <p role="alert" class="auth-alert is-error">The two PINs don't match. Choose again.</p> }
    <app-pin-pad name="newPin" exact [label]="first() ? 'Enter the new PIN again' : 'Choose your own ' + digits() + '-digit PIN'"
      [digits]="digits()" [disabled]="disabled()" [(value)]="value" (complete)="entered($event)"/>
  `
})
export class NewPinComponent {
  readonly digits = input.required<number>();
  readonly disabled = input(false);
  readonly chosen = output<string>();
  readonly value = signal('');
  readonly first = signal('');
  readonly differed = signal(false);

  entered(pin: string): void {
    const first = this.first();
    this.value.set('');
    this.differed.set(!!first && first !== pin);
    this.first.set(first ? '' : pin);
    if (first === pin) this.chosen.emit(pin);
  }
}
