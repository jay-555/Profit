import { AfterViewInit, Component, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-change-pin',
  standalone: true,
  imports: [FormsModule],
  styles: [`
    dialog {box-sizing:border-box;width:min(100% - 28px,24rem);max-height:calc(100dvh - 32px);margin:auto;padding:1.1rem;border:1px solid var(--border-hairline);border-radius:var(--radius-lg,16px);background:var(--bg-surface);color:var(--ink-primary)}
    dialog::backdrop {background:rgb(16 28 24 / 54%)}
    form,label {display:grid;gap:.75rem;min-width:0}
    label {gap:.35rem;font-weight:600}
    h2,p {margin:0 0 .75rem}
    button {min-height:44px}
  `],
  template: `
    <dialog #dialog aria-labelledby="change-pin-title" (cancel)="close($event)">
      <h2 id="change-pin-title">Change my PIN</h2>
      @if (done()) {
        <p role="status">Your PIN is changed. Use the new one next time you sign in. Your other devices are signed out.</p>
        <div class="book-actions"><button type="button" class="book-primary" (click)="close()">Done</button></div>
      } @else {
        @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
        <form #form="ngForm" aria-label="Change my PIN" (ngSubmit)="form.valid && save()">
          <label>Current PIN<input class="desk-input" type="password" inputmode="numeric" autocomplete="current-password" name="currentPin" required pattern="[0-9]{4}|[0-9]{6}" maxlength="6" [(ngModel)]="currentPin" [disabled]="busy()"/></label>
          <label>New {{ digits() }}-digit PIN<input class="desk-input" type="password" inputmode="numeric" autocomplete="new-password" name="newPin" required [pattern]="'[0-9]{'+digits()+'}'" [attr.maxlength]="digits()" [(ngModel)]="newPin" [disabled]="busy()"/></label>
          <label>New PIN again<input class="desk-input" type="password" inputmode="numeric" autocomplete="new-password" name="repeatPin" required [pattern]="'[0-9]{'+digits()+'}'" [attr.maxlength]="digits()" [(ngModel)]="repeatPin" [disabled]="busy()"/></label>
          <div class="book-actions">
            <button type="button" [disabled]="busy()" (click)="close()">Cancel</button>
            <button type="submit" class="book-primary" [disabled]="busy() || !form.valid">{{ busy() ? 'Saving…' : 'Change PIN' }}</button>
          </div>
        </form>
      }
    </dialog>
  `
})
export class ChangePinComponent implements AfterViewInit {
  readonly closed = output<void>();
  private readonly http = inject(HttpClient);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly busy = signal(false);
  readonly done = signal(false);
  readonly digits = signal(6);
  readonly error = signal('');
  currentPin = '';
  newPin = '';
  repeatPin = '';

  ngAfterViewInit(): void {
    this.dialog().nativeElement.showModal();
    void firstValueFrom(this.http.get<{ digits: number }>(environment.apiBaseUrl + '/staff-pin/my-pin'))
      .then(rule => this.digits.set(rule.digits)).catch(error => this.error.set(extractApiErrorMessage(error)));
  }

  close(event?: Event): void {
    event?.preventDefault();
    if (this.busy()) return;
    this.dialog().nativeElement.close();
    this.closed.emit();
  }

  async save(): Promise<void> {
    if (this.busy()) return;
    if (this.newPin !== this.repeatPin) {
      this.error.set('The two new PINs don’t match.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(this.http.post(environment.apiBaseUrl + '/staff-pin/my-pin', { currentPin: this.currentPin, newPin: this.newPin }));
      this.currentPin = this.newPin = this.repeatPin = '';
      this.done.set(true);
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
