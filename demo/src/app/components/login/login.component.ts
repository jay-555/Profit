import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { RoleService } from '../../services/role.service';
import { StaffUser } from '../../models/hospitality.model';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule],
  styles: [`
    :host { display: block; min-height: 100dvh; background: var(--bg-canvas); color: var(--ink-primary); }
    .sign-in {
      max-width: 440px; margin: 0 auto; padding: 48px 20px 32px;
      display: flex; flex-direction: column; gap: 16px;
    }
    h1 {
      margin: 0; font-family: "Newsreader", Georgia, "Times New Roman", serif;
      font-weight: 560; font-size: clamp(2.4rem, 6vw, 3.25rem); letter-spacing: -0.02em; line-height: 1.05;
    }
    .kicker { margin: 0; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-muted); }
    .roles { display: flex; flex-direction: column; gap: 8px; }
    .roles button, .pad button, .open {
      font: inherit; cursor: pointer; color: var(--ink-primary);
    }
    .roles button {
      min-height: 44px; text-align: left; padding: 10px 12px;
      border: 1px solid var(--border-hairline); border-radius: 10px; background: var(--bg-surface);
      display: flex; justify-content: space-between; gap: 12px; align-items: center;
    }
    .roles button.is-current { border-color: var(--ink-primary); }
    .roles button span { display: block; }
    .muted { color: var(--ink-muted); font-size: 13px; }
    .dots { display: flex; gap: 10px; justify-content: center; }
    .dots i {
      width: 12px; height: 12px; border-radius: 999px; border: 1px solid var(--ink-primary); display: block;
    }
    .dots i.is-filled { background: var(--ink-primary); }
    .pad { display: grid; grid-template-columns: repeat(3, 64px); gap: 8px; justify-content: center; }
    .pad button {
      min-height: 44px; border-radius: 8px; border: 1px solid var(--border-hairline); background: var(--bg-surface);
    }
    .open {
      min-height: 44px; border: 0; border-radius: 8px; background: var(--accent-primary); color: #fff; font-weight: 650;
    }
    .open:hover { background: var(--accent-hover); }
  `],
  template: `
    <main class="sign-in">
      <p class="kicker">Jaipur desk</p>
      <h1>Sign in</h1>
      <p>Choose the role on this terminal, or enter that person's PIN. The same staff book the header uses.</p>

      <div class="roles" role="listbox" aria-label="Staff role">
        @for (person of roleService.allStaff(); track person.id) {
          <button type="button" role="option" [class.is-current]="chosen()?.id === person.id" [attr.aria-selected]="chosen()?.id === person.id" (click)="chosen.set(person)">
            <span>
              <strong>{{ person.name }}</strong>
              <span class="muted">{{ person.title }}</span>
            </span>
            <span class="muted tabular">{{ person.role }}</span>
          </button>
        }
      </div>

      <div class="dots" aria-hidden="true">
        @for (mark of [0, 1, 2, 3]; track mark) {
          <i [class.is-filled]="pin().length > mark"></i>
        }
      </div>
      <p class="muted" style="text-align: center">PIN {{ pin() ? 'entered' : 'optional if a role is selected' }}</p>

      <div class="pad" aria-label="PIN">
        @for (digit of ['1', '2', '3', '4', '5', '6', '7', '8', '9']; track digit) {
          <button type="button" (click)="press(digit)">{{ digit }}</button>
        }
        <button type="button" (click)="pin.set('')">Clear</button>
        <button type="button" (click)="press('0')">0</button>
        <button type="button" (click)="backspace()">Del</button>
      </div>

      <button type="button" class="open" (click)="openDesk()">Open the desk</button>
    </main>
  `,
})
export class LoginComponent {
  chosen = signal<StaffUser | null>(null);
  pin = signal('');

  constructor(
    public roleService: RoleService,
    private router: Router,
    private toast: ToastService
  ) {}

  press(digit: string) {
    if (this.pin().length < 4) this.pin.update((value) => value + digit);
  }

  backspace() {
    this.pin.update((value) => value.slice(0, -1));
  }

  openDesk() {
    const entered = this.pin();
    const picked = this.chosen();
    let person: StaffUser | undefined;
    if (entered.length === 4) {
      person = this.roleService.allStaff().find((staff) => staff.pin === entered);
      if (!person) {
        this.toast.error('Invalid PIN', 'That PIN is not on the staff book.');
        this.pin.set('');
        return;
      }
      if (picked && picked.id !== person.id) {
        this.toast.error('Invalid PIN', 'That PIN does not match the selected role.');
        this.pin.set('');
        return;
      }
    } else if (picked) {
      person = picked;
    } else {
      this.toast.error('Sign in', 'Choose a role or enter a PIN.');
      return;
    }
    this.roleService.switchUser(person);
    const next = person.allowedRoutes[0] || '/dashboard';
    this.router.navigateByUrl(next);
  }
}
