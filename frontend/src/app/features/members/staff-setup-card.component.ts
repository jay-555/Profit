import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, output, signal } from '@angular/core';
import { setupLink } from '../../core/auth/setup-link';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { opensOnGuestPhones, qrImage } from '../setup/table-qr-sheet';

export interface StaffSetup {
  name: string;
  mobile: string;
  employeeId: string;
  setupCode: string;
  /** They already have their own PIN and are only adding a phone or computer. */
  newDevice: boolean;
  /** How long a PIN they choose straight after scanning. Null when they were given a temporary one first. */
  newPinDigits: number | null;
}

/** The one-time code that lets someone sign in on their phone: scan it, or copy it to send. It can't be shown again. */
@Component({
  selector: 'app-staff-setup-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host,section,dl {display:grid;gap:1rem;min-width:0}
    p,dl,dd {margin:0}
    .scan {display:grid;grid-template-columns:11rem 1fr;gap:1rem;align-items:center}
    img {width:11rem;aspect-ratio:1;border-radius:var(--radius-md);background:#fff}
    .steps {margin:0;padding-left:1.25rem;display:grid;gap:.35rem}
    dl {background:var(--accent-tint);padding:1rem;border-radius:var(--radius-md);gap:.6rem}
    dl div {display:flex;justify-content:space-between;flex-wrap:wrap;gap:.25rem 1rem}
    dt {color:var(--ink-secondary)}
    code {font-size:1.1rem;user-select:all;overflow-wrap:anywhere}
    button {min-height:44px}
    @media(max-width:480px){.scan{grid-template-columns:1fr}img{justify-self:center}}
    .note {color:var(--ink-secondary)}
  `],
  template: `
    <section class="setup">
      <div class="scan">
        @if (image()) { <img [src]="image()" [alt]="'Setup QR code for ' + setup().name"> } @else { <span></span> }
        <ol class="steps">
          <li>{{ setup().name }} points their phone's camera at the code and opens the link.</li>
          <li>{{ setup().newDevice ? 'They enter their usual PIN.' : setup().newPinDigits ? 'They choose their own ' + setup().newPinDigits + '-digit PIN and are signed in.' : 'They enter the temporary PIN you give them, then choose their own.' }}</li>
        </ol>
      </div>
      @if (!reachable) { <p class="desk-alert is-error">This page is open on a local address, so phones can't open the QR code. Use the live web address.</p> }
      <p class="note">Can't scan? They choose Staff PIN on the sign-in page, tick First sign-in and type these details. </p>
      <p class="note">The code works once, for 1 hour.{{ setup().newPinDigits ? ' Whoever uses it first chooses the PIN, so share it only with ' + setup().name + '.' : '' }}</p>
      <dl>
        @if (setup().mobile) { <div><dt>Mobile number</dt><dd><code>{{ setup().mobile }}</code></dd></div> }
        <div><dt>Employee ID</dt><dd><code>{{ setup().employeeId }}</code></dd></div>
        <div><dt>Setup code</dt><dd><code>{{ setup().setupCode }}</code></dd></div>
      </dl>
      <p role="status" class="note">{{ message() }}</p>
      <div class="book-actions">
        <button type="button" (click)="copy(setup().setupCode, 'Setup code copied.')">Copy setup code</button>
        <button type="button" (click)="copy(link(), 'Setup link copied. Send it only to ' + setup().name + (setup().newDevice || setup().newPinDigits ? '.' : ', and the temporary PIN separately.'))">Copy setup link</button>
        <button type="button" class="book-primary" (click)="close()">Done</button>
      </div>
    </section>
  `
})
export class StaffSetupCardComponent {
  readonly setup = input.required<StaffSetup>();
  readonly closed = output<void>();
  private readonly confirm = inject(ConfirmService);
  readonly reachable = opensOnGuestPhones(location.origin);
  readonly link = computed(() => setupLink(location.origin, this.setup()));
  readonly image = signal('');
  readonly message = linkedSignal({ source: this.setup, computation: () => '' });
  private readonly copied = linkedSignal({ source: this.setup, computation: () => false });

  constructor() {
    effect(() => {
      const link = this.link();
      this.image.set('');
      // Without the picture the code can still be typed or copied.
      void qrImage(link).then(image => { if (this.link() === link) this.image.set(image); }, () => undefined);
    });
  }

  async copy(text: string, done: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      this.message.set(done);
    } catch {
      this.message.set('This browser didn\'t allow copying. Select the setup code and copy it yourself.');
    }
  }

  async close(): Promise<void> {
    const { name, newDevice } = this.setup();
    if (this.copied() || await this.confirm.ask({
      title: 'Close without copying the setup code?',
      message: `It can't be shown again. If ${name} hasn't used it yet, make a new one ` +
        (newDevice ? 'with Add a device.' : 'with New setup code under Staff PIN.'),
      confirmLabel: 'Close anyway',
      cancelLabel: 'Go back'
    })) this.closed.emit();
  }
}
