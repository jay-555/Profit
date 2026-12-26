import { AfterViewInit, Component, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Enrolment, SecondStepService } from '../../core/auth/second-step.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';

type View = 'loading' | 'ask' | 'off' | 'enrol' | 'on' | 'done';

/** Asks for an authenticator code, or (with manage) turns the second sign-in step on and off. */
@Component({
  selector: 'app-second-step',
  standalone: true,
  imports: [FormsModule],
  styles: [`
    dialog {box-sizing:border-box;width:min(100% - 28px,24rem);max-height:calc(100dvh - 32px);margin:auto;padding:1.1rem;border:1px solid var(--border-hairline);border-radius:var(--radius-lg,16px);background:var(--bg-surface);color:var(--ink-primary)}
    dialog::backdrop {background:rgb(16 28 24 / 54%)}
    form,label {display:grid;gap:.75rem;min-width:0}
    label {gap:.35rem;font-weight:600}
    h2,p {margin:0 0 .75rem}
    img {display:block;width:11rem;height:11rem;margin:0 auto;background:#fff}
    code {overflow-wrap:anywhere;user-select:all}
    button {min-height:44px}
  `],
  template: `
    <dialog #dialog aria-labelledby="second-step-title" (cancel)="close($event)">
      <h2 id="second-step-title">{{ manage() ? 'Second sign-in step' : 'Enter your code' }}</h2>
      @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
      @switch (view()) {
        @case ('loading') { <p role="status">Loading…</p> }
        @case ('off') {
          <p>Ask for a code from an authenticator app, such as Google Authenticator, before anyone using your account can change staff access.</p>
          <p>If you lose the phone, your system administrator has to reset it.</p>
          <div class="book-actions"><button type="button" [disabled]="busy()" (click)="close()">Not now</button>
            <button type="button" class="book-primary" [disabled]="busy()" (click)="start()">Set it up</button></div>
        }
        @case ('done') {
          <p role="status">{{ message() }}</p>
          <div class="book-actions"><button type="button" class="book-primary" (click)="close()">Done</button></div>
        }
        @default {
          @if (view() === 'enrol' && enrolment(); as added) {
            <p>Scan this in your authenticator app, then enter the code it shows.</p>
            <img [src]="added.qrCode" alt="QR code for your authenticator app"/>
            <p>Can’t scan? Type this key: <code>{{ added.secret }}</code></p>
          }
          @if (view() === 'on') { <p>It is on. To switch it off, enter a code from your authenticator app.</p> }
          @if (view() === 'ask') { <p>Open your authenticator app and enter the six-digit code.</p> }
          <form #form="ngForm" aria-label="Authenticator code" (ngSubmit)="form.valid && submit()">
            <label>Six-digit code<input class="desk-input" name="code" inputmode="numeric" autocomplete="one-time-code" required pattern="[0-9]{6}" maxlength="6" [(ngModel)]="code" [disabled]="busy()"/></label>
            <div class="book-actions">
              <button type="button" [disabled]="busy()" (click)="close()">Cancel</button>
              <button type="submit" class="book-primary" [disabled]="busy() || !form.valid">{{ view() === 'on' ? 'Switch it off' : 'Confirm' }}</button>
            </div>
          </form>
        }
      }
    </dialog>
  `
})
export class SecondStepComponent implements AfterViewInit {
  readonly manage = input(false);
  readonly closed = output<void>();
  private readonly secondStep = inject(SecondStepService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly view = signal<View>('loading');
  readonly enrolment = signal<Enrolment | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  code = '';
  private factorId: string | null = null;

  async ngAfterViewInit(): Promise<void> {
    this.dialog().nativeElement.showModal();
    await this.run(async () => {
      if (!this.manage()) {
        this.factorId = await this.secondStep.factorId();
        if (!this.factorId) throw new Error('No authenticator app is set up for this account.');
        this.view.set('ask');
        return;
      }
      const on = await this.secondStep.enabled();
      this.factorId = await this.secondStep.factorId();
      this.view.set(on && this.factorId ? 'on' : 'off');
    });
  }

  start(): Promise<void> {
    return this.run(async () => {
      // An app already added (but the step left off) only needs a code.
      if (this.factorId) { this.view.set('ask'); return; }
      const added = await this.secondStep.enrol();
      this.enrolment.set(added);
      this.factorId = added.factorId;
      this.view.set('enrol');
    });
  }

  submit(): Promise<void> {
    return this.run(async () => {
      const factor = this.factorId!;
      const view = this.view();
      await this.secondStep.verify(factor, this.code);
      this.code = '';
      if (view === 'on') {
        await this.secondStep.turnOff(factor);
        this.message.set('The second step is off.');
      } else if (this.manage()) {
        await this.secondStep.turnOn();
        this.message.set('The second step is on. You’ll be asked for a code when you sign in.');
      } else {
        // Nothing more to say: get out of the way.
        this.dialog().nativeElement.close();
        this.closed.emit();
        return;
      }
      this.view.set('done');
    });
  }

  close(event?: Event): void {
    event?.preventDefault();
    if (this.busy()) return;
    this.dialog().nativeElement.close();
    this.closed.emit();
  }

  private async run(work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try { await work(); }
    catch (error) { this.error.set(extractApiErrorMessage(error)); }
    finally { this.busy.set(false); }
  }
}
