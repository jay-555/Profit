import { AfterViewInit, Component, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { NewPinComponent } from '../../shared/ui/new-pin.component';
import { PinPadComponent } from '../../shared/ui/pin-pad.component';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-change-pin',
  standalone: true,
  imports: [FormsModule, PinPadComponent, NewPinComponent],
  styles: [`
    dialog {box-sizing:border-box;width:min(100% - 28px,24rem);max-height:calc(100dvh - 32px);margin:auto;padding:1.1rem;border:1px solid var(--border-hairline);border-radius:var(--radius-lg,16px);background:var(--bg-surface);color:var(--ink-primary)}
    dialog::backdrop {background:rgb(16 28 24 / 54%)}
    form {display:grid;gap:.75rem;min-width:0}
    h2,p {margin:0 0 .75rem}
    button {min-height:44px}
    .book-actions {margin-top:.75rem}
  `],
  template: `
    <dialog #dialog aria-labelledby="change-pin-title" (cancel)="close($event)">
      <h2 id="change-pin-title">Change my PIN</h2>
      @if (done()) {
        <p role="status">Your PIN is changed. Use the new one next time you sign in. Your other devices are signed out.</p>
        <div class="book-actions"><button type="button" class="book-primary" (click)="close()">Done</button></div>
      } @else {
        @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
        @if (!checked()) {
          <form aria-label="Change my PIN" (ngSubmit)="next()">
            <app-pin-pad label="Current PIN" name="currentPin" [(value)]="currentPin" (complete)="next()"/>
            <div class="book-actions">
              <button type="button" (click)="close()">Cancel</button>
              <button type="submit" class="book-primary">Next</button>
            </div>
          </form>
        } @else {
          <app-new-pin [digits]="digits()" [disabled]="busy()" (chosen)="save($event)"/>
          <div class="book-actions"><button type="button" [disabled]="busy()" (click)="close()">Cancel</button></div>
        }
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
  readonly currentPin = signal('');
  /** The current PIN is entered; whether it is right is found out together with the new one. */
  readonly checked = signal(false);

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

  next(): void {
    const complete = /^([0-9]{4}|[0-9]{6})$/.test(this.currentPin());
    this.error.set(complete ? '' : 'Enter all the digits of your current PIN.');
    this.checked.set(complete);
  }

  async save(newPin: string): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(this.http.post(environment.apiBaseUrl + '/staff-pin/my-pin', { currentPin: this.currentPin(), newPin }));
      this.currentPin.set('');
      this.done.set(true);
    } catch (error) {
      this.error.set(extractApiErrorMessage(error));
      this.currentPin.set('');
      this.checked.set(false);
    } finally {
      this.busy.set(false);
    }
  }
}
