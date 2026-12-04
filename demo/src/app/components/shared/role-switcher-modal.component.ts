import { Component, ElementRef, HostListener, ViewChild, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RoleService } from '../../services/role.service';
import { StaffUser } from '../../models/hospitality.model';
import { IconComponent } from './icon.component';

@Component({
  selector: 'app-role-switcher-modal',
  standalone: true,
  imports: [CommonModule, IconComponent],
  template: `
    @if (isOpen()) {
      <div class="desk-modal-back" (click)="close()">
        <div #panel class="desk-modal is-wide" role="dialog" aria-modal="true" aria-labelledby="role-modal-title" (click)="$event.stopPropagation()">
          <div class="flex items-start justify-between gap-4">
            <div>
              <div class="desk-kicker">Staff terminal</div>
              <h2 id="role-modal-title">Select the active profile</h2>
              <p class="text-sm text-[var(--ink-secondary)] mt-1">
                Captains, line chefs, cashiers, and managers keep their own floor permissions.
              </p>
            </div>
            <button type="button" class="desk-icon-btn" (click)="close()" aria-label="Close role switcher">
              <app-icon name="x" [size]="16"></app-icon>
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 my-5">
            @for (staff of roleService.allStaff(); track staff.id) {
              @if (staff.active !== false) {
              <button
                type="button"
                class="desk-role-card"
                [class.is-current]="roleService.currentUser().id === staff.id"
                (click)="selectStaff(staff)"
              >
                <div class="flex items-center justify-between gap-2 mb-2">
                  <div class="flex items-center gap-2">
                    <span class="desk-avatar">{{ staff.avatarText }}</span>
                    <span>
                      <span class="block text-sm font-bold">{{ staff.name }}</span>
                      <span class="block text-[11px] text-[var(--ink-muted)]">{{ staff.title }}</span>
                    </span>
                  </div>
                  <span class="desk-badge capitalize">{{ staff.role }}</span>
                </div>
                <p class="text-xs text-[var(--ink-secondary)] leading-relaxed">{{ staff.description }}</p>
                <p class="mt-3 font-mono text-[11px] text-[var(--ink-muted)]">PIN {{ staff.pin }}</p>
              </button>
              }
            }
          </div>

          <div class="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-hairline)] text-xs text-[var(--ink-secondary)]">
            <span>Manager override PIN is 1234.</span>
            <button type="button" class="desk-primary" (click)="close()">Done</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class RoleSwitcherModalComponent {
  isOpen = signal(false);
  @ViewChild('panel') panel?: ElementRef<HTMLElement>;

  constructor(public roleService: RoleService) {}

  open() {
    this.isOpen.set(true);
    setTimeout(() => this.panel?.nativeElement.querySelector('button')?.focus(), 0);
  }

  close() {
    this.isOpen.set(false);
  }

  selectStaff(staff: StaffUser) {
    this.roleService.switchUser(staff);
    this.close();
  }

  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent) {
    if (!this.isOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
      return;
    }
    if (event.key === 'Tab') this.trap(event);
  }

  private trap(event: KeyboardEvent) {
    const root = this.panel?.nativeElement;
    if (!root) return;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea')).filter(
      (node) => !node.hasAttribute('disabled')
    );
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
