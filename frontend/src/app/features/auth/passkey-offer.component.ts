import { Component, inject, signal } from '@angular/core';
import { PasskeyService, passkeyProblem } from '../../core/auth/passkey.service';

/** A card, not a dialog, so nobody has to answer it before getting to work. */
@Component({
  selector: 'app-passkey-offer',
  standalone: true,
  styles: [`
    aside {position:fixed;right:16px;bottom:16px;z-index:900;box-sizing:border-box;width:min(100% - 32px,22rem);display:grid;gap:.75rem;padding:1rem;border:1px solid var(--border-hairline);border-radius:var(--radius-lg,16px);background:var(--bg-surface);color:var(--ink-primary);box-shadow:0 8px 30px rgb(16 28 24 / 18%)}
    h2,p {margin:0;font-size:.95rem}
    button {min-height:44px}
  `],
  template: `
    <aside aria-labelledby="passkey-offer-title">
      @if (done()) {
        <p role="status">Done. Next time, use “Sign in with fingerprint or face”.</p>
        <div class="book-actions"><button type="button" class="book-primary" (click)="close()">Close</button></div>
      } @else {
        <h2 id="passkey-offer-title">Use fingerprint or face next time?</h2>
        <p>Set it up only on a phone or computer that is yours. Your password keeps working.</p>
        @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
        <div class="book-actions">
          <button type="button" [disabled]="busy()" (click)="close()">Not now</button>
          <button type="button" class="book-primary" [disabled]="busy()" (click)="setUp()">{{ busy() ? 'Waiting…' : 'Set it up' }}</button>
        </div>
      }
    </aside>
  `
})
export class PasskeyOfferComponent {
  private readonly passkeys = inject(PasskeyService);
  readonly busy = signal(false);
  readonly done = signal(false);
  readonly error = signal('');

  async setUp(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.passkeys.add();
      this.done.set(true);
    } catch (error) {
      this.error.set(passkeyProblem(error));
    } finally {
      this.busy.set(false);
    }
  }

  close(): void {
    this.passkeys.settle();
  }
}
