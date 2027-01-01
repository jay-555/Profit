import { AfterViewInit, Component, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Passkey, PasskeyService, passkeyProblem } from '../../core/auth/passkey.service';

/** Add, name and remove the passkeys of the signed-in email account. */
@Component({
  selector: 'app-passkeys',
  standalone: true,
  imports: [DatePipe, FormsModule],
  styles: [`
    dialog {box-sizing:border-box;width:min(100% - 28px,28rem);max-height:calc(100dvh - 32px);margin:auto;padding:1.1rem;border:1px solid var(--border-hairline);border-radius:var(--radius-lg,16px);background:var(--bg-surface);color:var(--ink-primary)}
    dialog::backdrop {background:rgb(16 28 24 / 54%)}
    h2,p {margin:0 0 .75rem}
    article {display:grid;gap:.5rem;padding:.75rem 0;border-bottom:1px solid var(--border-strong)}
    article input {min-width:0}
    button {min-height:44px}
  `],
  template: `
    <dialog #dialog aria-labelledby="passkeys-title" (cancel)="close($event)">
      <h2 id="passkeys-title">Passkeys</h2>
      <p>Sign in with fingerprint, face or screen lock. Remove any you don’t recognise or a lost device’s.</p>
      @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
      @for (key of rows(); track key.id) {
        <article>
          <input class="desk-input" maxlength="120" [attr.aria-label]="'Name of ' + key.name" [name]="'name-' + key.id" [(ngModel)]="names[key.id]" [disabled]="busy()"/>
          <span>Added {{ key.addedAt | date:'d MMM y' }}{{ key.lastUsedAt ? ' · last used ' + (key.lastUsedAt | date:'d MMM, h:mm a') : '' }}</span>
          <span class="book-actions">
            <button type="button" [disabled]="busy() || !names[key.id]?.trim() || names[key.id] === key.name" (click)="rename(key)">Save name</button>
            <button type="button" [disabled]="busy()" (click)="remove(key)">Remove</button>
          </span>
        </article>
      } @empty { @if (!busy()) { <p class="book-note">No passkeys yet.</p> } }
      <div class="book-actions">
        <button type="button" [disabled]="busy()" (click)="close()">Close</button>
        <button type="button" class="book-primary" [disabled]="busy()" (click)="add()">Add a passkey on this device</button>
      </div>
    </dialog>
  `
})
export class PasskeysComponent implements AfterViewInit {
  readonly closed = output<void>();
  private readonly passkeys = inject(PasskeyService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly rows = signal<Passkey[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  names: Record<string, string> = {};

  async ngAfterViewInit(): Promise<void> {
    this.dialog().nativeElement.showModal();
    await this.run(async () => undefined);
  }

  add(): Promise<void> {
    return this.run(() => this.passkeys.add());
  }

  rename(key: Passkey): Promise<void> {
    return this.run(() => this.passkeys.rename(key.id, this.names[key.id].trim()));
  }

  remove(key: Passkey): Promise<void> {
    return this.run(() => this.passkeys.remove(key.id));
  }

  close(event?: Event): void {
    event?.preventDefault();
    if (this.busy()) return;
    this.dialog().nativeElement.close();
    this.closed.emit();
  }

  /** Does the change, then shows the list as the sign-in service now has it. */
  private async run(work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await work();
      const rows = await this.passkeys.list();
      this.names = Object.fromEntries(rows.map(key => [key.id, key.name]));
      this.rows.set(rows);
    } catch (error) {
      this.error.set(passkeyProblem(error));
    } finally {
      this.busy.set(false);
    }
  }
}
