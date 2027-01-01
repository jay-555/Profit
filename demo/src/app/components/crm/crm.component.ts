import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HospitalityService } from '../../services/hospitality.service';
import { RoleService } from '../../services/role.service';
import { Customer, CustomerSegment, LoyaltyTier, Order } from '../../models/hospitality.model';
import { IconComponent } from '../shared/icon.component';
import { BookStateComponent } from '../shared/book-state.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';
import { ToastService } from '../../services/toast.service';
import { ExportService } from '../../services/export.service';

@Component({
  selector: 'app-crm',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent, BookStateComponent, RoleGuardGateComponent],
  styles: [`
    :host { display: block; min-width: 0; max-width: 100%; }
    .book-page, .book-filters { min-width: 0; max-width: 100%; }
    .cat-pills { display: flex; flex-wrap: wrap; gap: 6px; max-width: 100%; }
    .cat-pills button { min-height: 40px; }
    .cat-pills button.is-active { background: var(--ink-primary); color: var(--bg-surface); border-color: var(--ink-primary); }
    .guest-name { font-weight: 650; }
    .guest-id { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .guest-face {
      width: 40px; height: 40px; flex: 0 0 40px; border-radius: 8px; object-fit: cover;
      display: grid; place-items: center; overflow: hidden; background: var(--bg-muted);
      color: var(--ink-primary); font-size: 13px; font-weight: 650;
    }
    .book-drawer label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--ink-secondary); }
    .book-drawer input, .book-drawer select {
      min-height: 40px; padding: 8px 10px; border-radius: var(--radius-sm); border: 1px solid var(--border-hairline);
      background: var(--bg-surface); color: var(--ink-primary); color-scheme: light; font: inherit;
    }
    .guest-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    .guest-stat { padding: 10px; border: 1px solid var(--border-hairline); border-radius: 8px; background: var(--bg-canvas); }
    .guest-stat span { display: block; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); }
    .guest-notes { margin: 0; padding: 10px; background: #FBF6EA; color: #3F2E12; border-radius: 8px; }
    .guest-visits { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .guest-visits li, .book-meta div { display: flex; justify-content: space-between; gap: 12px; }
    .book-drawer .book-row-actions button, .book-drawer .book-primary { min-height: 44px; }
  `],
  template: `
    @if (!roleService.isManager()) {
      <app-role-guard-gate requiredRole="General Manager"></app-role-guard-gate>
    } @else {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">{{ filteredCustomers().length }} shown · {{ hospitality.customers().length }} on the book</p>
            <h1 class="book-title">Guests</h1>
          </div>
          <div class="book-actions">
            <button type="button" (click)="exportCsv()">Export guests</button>
            <button type="button" class="book-primary" (click)="openAdd($event)">Add guest</button>
          </div>
        </header>

        <div class="book-filters">
          <div class="cat-pills" role="group" aria-label="Guest segment">
            @for (segment of segments; track segment.id) {
              <button type="button" [class.is-active]="selectedSegment() === segment.id" [attr.aria-pressed]="selectedSegment() === segment.id" (click)="selectedSegment.set(segment.id)">
                {{ segment.label }} {{ segment.id === 'all' ? hospitality.customers().length : countSegment(segment.id) }}
              </button>
            }
          </div>
          <label class="book-search">
            <span>Search</span>
            <input [ngModel]="searchQuery()" (ngModelChange)="searchQuery.set($event)" placeholder="Name, phone, email, notes" />
          </label>
        </div>

        @if (phase() === 'loading') {
          <app-book-state icon="clock" line="Reading the guest book." actionLabel="Show the book" (action)="phase.set('ready')"></app-book-state>
        } @else if (phase() === 'error') {
          <app-book-state icon="alert-circle" line="The guest book did not load." actionLabel="Try again" (action)="phase.set('ready')"></app-book-state>
        } @else if (filteredCustomers().length === 0) {
          <app-book-state icon="customers" line="No guests match." actionLabel="Clear filters" (action)="clearGuestFilters()"></app-book-state>
        } @else {
          <div class="book-table-wrap">
            <table class="book-table">
              <thead>
                <tr>
                  <th>Guest</th>
                  <th>Contact</th>
                  <th>Segment</th>
                  <th class="is-num">Visits</th>
                  <th class="is-num">Spend</th>
                  <th class="is-num">Points</th>
                  <th>Last visit</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (guest of filteredCustomers(); track guest.id) {
                  <tr>
                    <td>
                      <div class="guest-id">
                        @if (showPortrait(guest)) {
                          <img class="guest-face" [src]="guest.avatar" alt="" (error)="hidePortrait(guest.id)" />
                        } @else {
                          <span class="guest-face" aria-hidden="true">{{ initials(guest.name) }}</span>
                        }
                        <div>
                          <div class="guest-name">{{ guest.name }}</div>
                          <div class="book-muted">{{ guest.tier }} · {{ guest.notes }}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div class="tabular">{{ guest.phone }}</div>
                      <div class="book-muted">{{ guest.email }}</div>
                    </td>
                    <td>{{ guest.segment }}</td>
                    <td class="is-num tabular">{{ guest.totalVisits | number:'1.0-0' }}</td>
                    <td class="is-num tabular">₹{{ guest.totalSpent | number:'1.0-0' }}</td>
                    <td class="is-num tabular">{{ guest.loyaltyPoints | number:'1.0-0' }}</td>
                    <td>{{ guest.lastVisitDate }}</td>
                    <td class="book-row-actions">
                      <button type="button" (click)="openGuest(guest, $event)">Profile</button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="book-cards">
            @for (guest of filteredCustomers(); track guest.id) {
              <article class="book-card">
                <div class="book-card-top">
                  <div class="guest-id">
                    @if (showPortrait(guest)) {
                      <img class="guest-face" [src]="guest.avatar" alt="" (error)="hidePortrait(guest.id)" />
                    } @else {
                      <span class="guest-face" aria-hidden="true">{{ initials(guest.name) }}</span>
                    }
                    <strong>{{ guest.name }}</strong>
                  </div>
                  <span>{{ guest.segment }}</span>
                </div>
                <p class="book-muted">{{ guest.tier }} · {{ guest.phone }}</p>
                <p class="tabular">{{ guest.totalVisits | number:'1.0-0' }} visits · ₹{{ guest.totalSpent | number:'1.0-0' }} · {{ guest.loyaltyPoints | number:'1.0-0' }} pts</p>
                <div class="book-row-actions">
                  <button type="button" (click)="openGuest(guest, $event)">Profile</button>
                </div>
              </article>
            }
          </div>
        }

        @if (selectedCustomer(); as guest) {
          <div class="book-scrim" (click)="closeGuest(true)">
            <aside id="guest-profile" class="book-drawer" role="dialog" aria-modal="true" aria-labelledby="guest-profile-title" (click)="$event.stopPropagation()">
              <div class="book-card-top">
                <div class="guest-id">
                  @if (showPortrait(guest)) {
                    <img class="guest-face" [src]="guest.avatar" alt="" (error)="hidePortrait(guest.id)" />
                  } @else {
                    <span class="guest-face" aria-hidden="true">{{ initials(guest.name) }}</span>
                  }
                  <h2 id="guest-profile-title">{{ guest.name }}</h2>
                </div>
                <button type="button" (click)="closeGuest(true)" aria-label="Close guest profile">
                  <app-icon name="x" [size]="16"></app-icon>
                </button>
              </div>
              <p class="book-muted">{{ guest.tier }} member · {{ guest.segment }}</p>
              <div class="guest-stats">
                <div class="guest-stat"><span>Spend</span><strong class="tabular">₹{{ guest.totalSpent | number:'1.0-0' }}</strong></div>
                <div class="guest-stat"><span>Visits</span><strong class="tabular">{{ guest.totalVisits | number:'1.0-0' }}</strong></div>
                <div class="guest-stat"><span>Points</span><strong class="tabular">{{ guest.loyaltyPoints | number:'1.0-0' }}</strong></div>
              </div>
              <div class="book-meta">
                <div><span>Phone</span><span class="tabular">{{ guest.phone }}</span></div>
                <div><span>Email</span><span>{{ guest.email }}</span></div>
                <div><span>Last visit</span><span>{{ guest.lastVisitDate }}</span></div>
              </div>
              <div>
                <p class="book-kicker">Preferences</p>
                <p>{{ guest.favoriteItems.join(', ') || 'No favourite dishes noted' }}</p>
              </div>
              <p class="guest-notes">{{ guest.notes }}</p>
              <div>
                <p class="book-kicker">Visit history</p>
                @if (visits(guest).length === 0) {
                  <p class="book-muted">No tickets on file for this phone or name.</p>
                } @else {
                  <ul class="guest-visits">
                    @for (order of visits(guest); track order.id) {
                      <li>
                        <span>{{ order.orderNumber }} · {{ order.createdAt }}</span>
                        <span class="tabular">₹{{ order.total | number:'1.0-0' }}</span>
                      </li>
                    }
                  </ul>
                }
              </div>
              <label>
                Award points
                <input type="number" min="1" [(ngModel)]="awardAmount" name="award" />
              </label>
              <div class="book-row-actions">
                <button type="button" (click)="award(guest)">Award</button>
                <button type="button" (click)="sendPersonalPromo(guest)">Send offer</button>
                <button type="button" class="book-primary" (click)="closeGuest(true)">Close</button>
              </div>
            </aside>
          </div>
        }

        @if (showAddModal()) {
          <div class="book-scrim" (click)="closeAdd(true)">
            <form id="guest-add" class="book-drawer" role="dialog" aria-modal="true" aria-labelledby="guest-add-title" (click)="$event.stopPropagation()" (submit)="$event.preventDefault(); saveNewGuest()">
              <div class="book-card-top">
                <h2 id="guest-add-title">Add guest</h2>
                <button type="button" (click)="closeAdd(true)" aria-label="Close add guest">
                  <app-icon name="x" [size]="16"></app-icon>
                </button>
              </div>
              <label>Full name<input [(ngModel)]="newCustName" name="name" required /></label>
              <div class="floor-pair">
                <label>Phone<input [(ngModel)]="newCustPhone" name="phone" required /></label>
                <label>Email<input type="email" [(ngModel)]="newCustEmail" name="email" /></label>
              </div>
              <div class="floor-pair">
                <label>
                  Segment
                  <select [(ngModel)]="newCustSegment" name="segment">
                    <option value="New">New</option>
                    <option value="Regular">Regular</option>
                    <option value="VIP">VIP</option>
                  </select>
                </label>
                <label>
                  Tier
                  <select [(ngModel)]="newCustTier" name="tier">
                    <option value="Silver">Silver</option>
                    <option value="Gold">Gold</option>
                    <option value="Platinum">Platinum</option>
                  </select>
                </label>
              </div>
              <label>Notes<input [(ngModel)]="newCustNotes" name="notes" placeholder="Corner table, Jain menu" /></label>
              <div class="book-row-actions">
                <button type="button" (click)="closeAdd(true)">Cancel</button>
                <button type="submit" class="book-primary">Save guest</button>
              </div>
            </form>
          </div>
        }
      </div>
    }
  `,
})
export class CrmComponent {
  public roleService = inject(RoleService);
  public hospitality = inject(HospitalityService);
  private toast = inject(ToastService);
  private exporter = inject(ExportService);

  readonly segments: { id: 'all' | CustomerSegment; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'VIP', label: 'VIP' },
    { id: 'Regular', label: 'Regular' },
    { id: 'New', label: 'New' },
    { id: 'At Risk', label: 'At risk' },
  ];

  phase = signal<'ready' | 'loading' | 'error'>('ready');
  selectedSegment = signal<'all' | CustomerSegment>('all');
  searchQuery = signal('');

  clearGuestFilters() {
    this.selectedSegment.set('all');
    this.searchQuery.set('');
  }
  selectedCustomer = signal<Customer | null>(null);
  showAddModal = signal(false);
  awardAmount = 100;
  newCustName = '';
  newCustPhone = '';
  newCustEmail = '';
  newCustSegment: CustomerSegment = 'New';
  newCustTier: LoyaltyTier = 'Silver';
  newCustNotes = '';
  private trigger: HTMLElement | null = null;
  private hiddenPortraits = signal<Record<string, true>>({});

  readonly filteredCustomers = computed(() => {
    const segment = this.selectedSegment();
    const query = this.searchQuery().toLowerCase().trim();
    return this.hospitality.customers().filter((guest) => {
      if (segment !== 'all' && guest.segment !== segment) return false;
      if (!query) return true;
      return guest.name.toLowerCase().includes(query) || guest.phone.toLowerCase().includes(query) || guest.email.toLowerCase().includes(query) || guest.notes.toLowerCase().includes(query);
    });
  });

  showPortrait(guest: Customer): boolean {
    return !!guest.avatar && !this.hiddenPortraits()[guest.id];
  }

  hidePortrait(id: string) {
    this.hiddenPortraits.update((current) => ({ ...current, [id]: true }));
  }

  initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  countSegment(segment: CustomerSegment): number {
    return this.hospitality.customers().filter((guest) => guest.segment === segment).length;
  }

  visits(guest: Customer): Order[] {
    return this.hospitality.orders().filter((order) => order.customerPhone === guest.phone || order.customerName === guest.name);
  }

  openGuest(guest: Customer, event: Event) {
    this.trigger = event.currentTarget as HTMLElement;
    this.selectedCustomer.set(guest);
    setTimeout(() => document.querySelector<HTMLElement>('#guest-profile button')?.focus(), 50);
  }

  closeGuest(restore: boolean) {
    this.selectedCustomer.set(null);
    if (restore) setTimeout(() => this.trigger?.focus(), 0);
  }

  openAdd(event: Event) {
    this.trigger = event.currentTarget as HTMLElement;
    this.showAddModal.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('#guest-add input')?.focus(), 50);
  }

  closeAdd(restore: boolean) {
    this.showAddModal.set(false);
    if (restore) setTimeout(() => this.trigger?.focus(), 0);
  }

  award(guest: Customer) {
    this.hospitality.awardLoyaltyPoints(guest.id, this.awardAmount);
    const fresh = this.hospitality.customers().find((entry) => entry.id === guest.id);
    if (fresh) this.selectedCustomer.set(fresh);
  }

  sendPersonalPromo(guest: Customer) {
    this.toast.success('SMS Dispatched', `VIP festive promotion code sent to ${guest.phone}`);
  }

  saveNewGuest() {
    if (!this.newCustName || !this.newCustPhone) {
      this.toast.error('Validation Error', 'Guest name and phone are required');
      return;
    }
    this.hospitality.addCustomer({
      name: this.newCustName,
      phone: this.newCustPhone,
      email: this.newCustEmail || 'guest@dining.in',
      segment: this.newCustSegment,
      tier: this.newCustTier,
      totalVisits: 1,
      totalSpent: 0,
      loyaltyPoints: 100,
      lastVisitDate: 'Today',
      favoriteItems: ['Paneer Tikka Angara'],
      notes: this.newCustNotes || 'First time walk-in guest.',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80',
    });
    this.newCustName = '';
    this.newCustPhone = '';
    this.closeAdd(true);
  }

  exportCsv() {
    const headers = ['Guest Name', 'Phone', 'Email', 'Segment', 'Tier', 'Visits', 'Total Spent (INR)', 'Loyalty Points', 'Last Visit'];
    const rows = this.hospitality.customers().map((guest) => [guest.name, guest.phone, guest.email, guest.segment, guest.tier, guest.totalVisits, guest.totalSpent, guest.loyaltyPoints, guest.lastVisitDate]);
    this.exporter.downloadCsv('HospitalityOS-CRM-Guests', headers, rows);
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent) {
    const open = this.selectedCustomer() ? 'guest-profile' : this.showAddModal() ? 'guest-add' : '';
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (this.selectedCustomer()) this.closeGuest(true);
      else this.closeAdd(true);
      return;
    }
    if (event.key !== 'Tab') return;
    const root = document.getElementById(open);
    if (!root) return;
    const nodes = [...root.querySelectorAll<HTMLElement>('button, input, select, textarea')].filter((node) => !node.hasAttribute('disabled'));
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
