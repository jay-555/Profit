import { Component, ElementRef, HostListener, ViewChild, effect, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RoleService } from '../../services/role.service';
import { IconComponent } from './icon.component';

@Component({
  selector: 'app-manager-pin-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent],
  template: `
    @if (roleService.showPinModal()) {
      <div class="desk-modal-back">
        <div #panel class="desk-modal text-center" role="dialog" aria-modal="true" aria-labelledby="pin-modal-title">
          <div class="desk-avatar mx-auto mb-3" style="width: 44px; height: 44px">
            <app-icon name="shield" [size]="20"></app-icon>
          </div>
          <div class="desk-kicker">Manager override</div>
          <h3 id="pin-modal-title">Enter the manager PIN</h3>
          <p class="text-sm text-[var(--ink-secondary)] mt-1 mb-4">
            {{ roleService.currentRole() }} needs approval for
            <span class="block font-semibold text-[var(--ink-primary)]">{{ roleService.pendingActionName() }}</span>
          </p>

          <div class="flex items-center justify-center gap-3 mb-4" aria-hidden="true">
            @for (i of [0, 1, 2, 3]; track i) {
              <div class="desk-pin-dot" [class.is-filled]="enteredPin().length > i"></div>
            }
          </div>

          <div class="grid grid-cols-3 gap-2 max-w-[220px] mx-auto mb-4">
            @for (digit of ['1', '2', '3', '4', '5', '6', '7', '8', '9']; track digit) {
              <button type="button" class="desk-key" (click)="appendDigit(digit)">{{ digit }}</button>
            }
            <button type="button" class="desk-key" (click)="clearPin()">Clear</button>
            <button type="button" class="desk-key" (click)="appendDigit('0')">0</button>
            <button type="button" class="desk-key is-accent" (click)="submitPin()">OK</button>
          </div>

          <div class="flex items-center justify-between gap-3 text-xs">
            <button type="button" class="desk-text-btn" (click)="autoFillManagerPin()">Use manager PIN 1234</button>
            <button type="button" class="desk-text-btn" (click)="cancel()">Cancel</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class ManagerPinModalComponent {
  enteredPin = signal('');
  @ViewChild('panel') panel?: ElementRef<HTMLElement>;

  constructor(public roleService: RoleService) {
    effect(() => {
      if (this.roleService.showPinModal()) {
        setTimeout(() => this.panel?.nativeElement.querySelector('button')?.focus(), 0);
      }
    });
  }

  appendDigit(digit: string) {
    if (this.enteredPin().length < 4) {
      this.enteredPin.update((p) => p + digit);
      if (this.enteredPin().length === 4) {
        setTimeout(() => this.submitPin(), 100);
      }
    }
  }

  clearPin() {
    this.enteredPin.set('');
  }

  submitPin() {
    if (this.enteredPin().length > 0) {
      const ok = this.roleService.submitManagerPin(this.enteredPin());
      if (!ok) this.clearPin();
    }
  }

  autoFillManagerPin() {
    this.enteredPin.set('1234');
    setTimeout(() => this.submitPin(), 100);
  }

  cancel() {
    this.roleService.closePinModal();
    this.clearPin();
  }

  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent) {
    if (!this.roleService.showPinModal()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.cancel();
      return;
    }
    if (event.key === 'Tab') this.trap(event);
  }

  private trap(event: KeyboardEvent) {
    const root = this.panel?.nativeElement;
    if (!root) return;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('button')).filter((node) => !node.hasAttribute('disabled'));
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
