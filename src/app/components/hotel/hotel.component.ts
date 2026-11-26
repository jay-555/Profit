import { Component, HostListener, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HospitalityService } from '../../services/hospitality.service';
import { EntitlementsService } from '../../services/entitlements.service';
import { RoleService } from '../../services/role.service';
import { Room } from '../../models/hospitality.model';
import { IconComponent } from '../shared/icon.component';
import { BookStateComponent } from '../shared/book-state.component';
import { LockedFeatureComponent } from '../shared/locked-feature.component';
import { RoleGuardGateComponent } from '../shared/role-guard-gate.component';

@Component({
  selector: 'app-hotel',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent, BookStateComponent, LockedFeatureComponent, RoleGuardGateComponent],
  styles: [`
    :host { display: block; min-width: 0; max-width: 100%; }
    .book-page, .book-filters { min-width: 0; max-width: 100%; }
    .cat-pills { display: flex; flex-wrap: wrap; gap: 6px; }
    .cat-pills button, .room-card button {
      min-height: 44px; padding: 0 12px; border-radius: var(--radius-pill);
      border: 1px solid var(--border-hairline); background: var(--bg-surface);
      color: var(--ink-secondary); font: inherit; cursor: pointer;
    }
    .cat-pills button.is-active { background: var(--ink-primary); color: var(--bg-surface); border-color: var(--ink-primary); }
    .room-card label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--ink-secondary); }
    .room-card input {
      min-height: 40px; padding: 8px 10px; border-radius: var(--radius-sm); border: 1px solid var(--border-hairline);
      background: var(--bg-surface); color: var(--ink-primary); color-scheme: light; font: inherit;
    }
    .room-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
    .room-card { display: flex; flex-direction: column; gap: 8px; padding: 14px; border: 1px solid var(--border-hairline); border-radius: 10px; background: var(--bg-surface); }
    .room-no { font-family: var(--font-mono); font-size: 1.5rem; font-weight: 650; }
    .room-flag { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 0 8px; border-radius: 999px; border: 1px solid var(--border-hairline); font-size: 13px; }
    .room-flag[data-state="available"], .room-flag[data-state="clean"] { background: #E7F6EE; color: #14532D; border-color: #BBF7D0; }
    .room-flag[data-state="occupied"] { background: #F8F1EA; color: var(--ink-primary); border-color: var(--accent-primary); }
    .room-flag[data-state="reserved"], .room-flag[data-state="inspecting"], .room-flag[data-state="departing"] { background: #FBF6EA; color: #3F2E12; border-color: #E7D7A8; }
    .room-flag[data-state="maintenance"], .room-flag[data-state="dirty"] { background: #F8E8E8; color: #7F1D1D; border-color: #E7C1C1; }
    .room-flag[data-state="in-progress"] { background: var(--bg-muted); color: var(--ink-primary); }
    .rack-scroll { overflow-x: auto; border: 1px solid var(--border-hairline); border-radius: 10px; background: var(--bg-surface); }
    .rack-table { border-collapse: separate; border-spacing: 0; min-width: 760px; width: 100%; font-size: 13px; }
    .rack-table th, .rack-table td { padding: 8px; border-bottom: 1px solid var(--border-hairline); text-align: center; min-width: 88px; }
    .rack-table th:first-child, .rack-table td:first-child {
      position: sticky; left: 0; z-index: 1; text-align: left; min-width: 120px; background: var(--bg-surface);
      box-shadow: 1px 0 0 var(--border-hairline);
    }
    .rack-cell { min-height: 36px; display: flex; align-items: center; justify-content: center; border-radius: 6px; border: 1px solid var(--border-hairline); }
    .rack-cell[data-state="Occupied"] { background: #F8F1EA; }
    .rack-cell[data-state="Reserved"], .rack-cell[data-state="Departing today"] { background: #FBF6EA; }
    .rack-cell[data-state="Maintenance"] { background: #F8E8E8; }
    .book-drawer label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--ink-secondary); }
    .book-drawer input, .book-drawer select {
      min-height: 40px; padding: 8px 10px; border-radius: var(--radius-sm); border: 1px solid var(--border-hairline);
      background: var(--bg-surface); color: var(--ink-primary); color-scheme: light; font: inherit;
    }
    .hk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px; }
    .guest-stats { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
    .guest-stat { padding: 12px; border: 1px solid var(--border-hairline); border-radius: 8px; background: var(--bg-surface); }
    .guest-stat span { display: block; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); }
    @media (max-width: 768px) { .guest-stats { grid-template-columns: 1fr 1fr; } }
  `],
  template: `
    @if (entitlements.moduleAccess('rooms') === 'role') {
      <app-role-guard-gate requiredRole="General Manager / Front Desk"></app-role-guard-gate>
    } @else if (entitlements.moduleAccess('rooms') === 'locked') {
      <app-locked-feature
        featureTitle="Hotel Management (PMS & Front Desk)"
        planRequirement="Growth"
        description="Comprehensive property management: visual room timeline, reservations, folio billing, keycard check-in, and housekeeping dispatch."
      ></app-locked-feature>
    } @else if (entitlements.moduleAccess('rooms') === 'hidden') {
      <p class="book-muted">Rooms are off for this house.</p>
    } @else {
      <div class="book-page">
        <header class="book-bar">
          <div>
            <p class="book-kicker">{{ occupancyPercent() }}% occupied · {{ dirtyRoomsCount() }} rooms to clean</p>
            <h1 class="book-title">Rooms</h1>
          </div>
          <div class="book-actions">
            <button type="button" (click)="openBook($event)">Book a room</button>
            <button type="button" class="book-primary" (click)="openWalkIn($event)">Walk-in check-in</button>
          </div>
        </header>

        <section class="guest-stats" aria-label="House count">
          <div class="guest-stat"><span>Keys</span><strong class="tabular">{{ hospitality.rooms().length }}</strong></div>
          <div class="guest-stat"><span>Available</span><strong class="tabular">{{ availableRoomsCount() }}</strong></div>
          <div class="guest-stat"><span>Occupied</span><strong class="tabular">{{ occupiedRoomsCount() }}</strong></div>
          <div class="guest-stat"><span>Reserved</span><strong class="tabular">{{ reservedRoomsCount() }}</strong></div>
          <div class="guest-stat"><span>Dirty</span><strong class="tabular">{{ dirtyRoomsCount() }}</strong></div>
        </section>

        <div class="cat-pills" role="tablist" aria-label="Front desk">
          <button type="button" role="tab" [class.is-active]="activeTab() === 'rooms'" [attr.aria-selected]="activeTab() === 'rooms'" (click)="activeTab.set('rooms')">Rooms</button>
          <button type="button" role="tab" [class.is-active]="activeTab() === 'timeline'" [attr.aria-selected]="activeTab() === 'timeline'" (click)="activeTab.set('timeline')">7-day rack</button>
          <button type="button" role="tab" [class.is-active]="activeTab() === 'reservations'" [attr.aria-selected]="activeTab() === 'reservations'" (click)="activeTab.set('reservations')">Bookings {{ hospitality.reservations().length }}</button>
          <button type="button" role="tab" [class.is-active]="activeTab() === 'housekeeping'" [attr.aria-selected]="activeTab() === 'housekeeping'" (click)="activeTab.set('housekeeping')">Housekeeping</button>
        </div>

        @if (phase() === 'loading') {
          <app-book-state icon="clock" line="Reading the room rack." actionLabel="Show the book" (action)="phase.set('ready')"></app-book-state>
        } @else if (phase() === 'error') {
          <app-book-state icon="alert-circle" line="The room rack did not load." actionLabel="Try again" (action)="phase.set('ready')"></app-book-state>
        } @else if (activeTab() === 'rooms') {
          @if (hospitality.rooms().length === 0) {
            <app-book-state icon="hotel" line="No rooms on the rack." actionLabel="Walk-in check-in" (action)="openWalkIn()"></app-book-state>
          } @else {
          <div class="room-grid">
            @for (room of hospitality.rooms(); track room.id) {
              <article class="room-card">
                <div class="book-card-top">
                  <span class="room-no">{{ room.roomNumber }}</span>
                  <span class="room-flag" [attr.data-state]="departingToday(room) ? 'departing' : room.status">
                    <app-icon [name]="departingToday(room) ? 'calendar' : statusIcon(room.status)" [size]="14"></app-icon>
                    <span>{{ departingToday(room) ? 'Departing today' : statusLabel(room.status) }}</span>
                  </span>
                </div>
                <p class="book-muted">{{ room.type }} · floor {{ room.floor }}</p>
                <p class="tabular">₹{{ room.pricePerNight | number: '1.0-0' }} / night</p>
                <span class="room-flag" [attr.data-state]="room.housekeeping">
                  <app-icon [name]="houseIcon(room.housekeeping)" [size]="14"></app-icon>
                  <span>{{ houseLabel(room.housekeeping) }}</span>
                </span>
                @if (room.status === 'occupied' && room.currentGuest) {
                  <p>{{ room.currentGuest.name }}</p>
                  <p class="book-muted">Out {{ room.currentGuest.checkOut }} · folio ₹{{ room.currentGuest.folioAmount | number: '1.0-0' }}</p>
                  <label>
                    Folio charge
                    <input type="number" min="1" [ngModel]="chargeFor(room.roomNumber)" (ngModelChange)="setCharge(room.roomNumber, $event)" [name]="'charge-' + room.roomNumber" />
                  </label>
                  <button type="button" (click)="postCharge(room)">Post charge</button>
                }
                <div class="book-row-actions">
                  @if (room.status === 'available') {
                    <button type="button" class="book-primary" (click)="assignWalkIn(room, $event)">Check in</button>
                  } @else if (room.status === 'occupied') {
                    <button type="button" (click)="checkOutRoom(room)">Check out</button>
                  } @else {
                    <button type="button" (click)="hospitality.updateRoomStatus(room.id, 'available', 'clean')">Mark available</button>
                  }
                </div>
              </article>
            }
          </div>
          }
        }

        @if (phase() === 'ready' && activeTab() === 'timeline') {
          <div class="rack-scroll">
            <table class="rack-table">
              <thead>
                <tr>
                  <th>Room</th>
                  @for (day of days(); track day.key) {
                    <th>{{ day.label }}</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (room of hospitality.rooms(); track room.id) {
                  <tr>
                    <td>
                      <strong class="tabular">{{ room.roomNumber }}</strong>
                      <div class="book-muted">{{ room.type }}</div>
                    </td>
                    @for (day of days(); track day.key) {
                      <td>
                        <div class="rack-cell" [attr.data-state]="nightState(room, day.key)">{{ nightState(room, day.key) }}</div>
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }

        @if (phase() === 'ready' && activeTab() === 'reservations') {
          @if (hospitality.reservations().length === 0) {
            <app-book-state icon="calendar" line="No bookings yet." actionLabel="Book a room" (action)="openBook()"></app-book-state>
          } @else {
            <div class="book-table-wrap">
              <table class="book-table">
                <thead>
                  <tr>
                    <th>Booking</th>
                    <th>Guest</th>
                    <th>Room</th>
                    <th>Dates</th>
                    <th class="is-num">Value</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  @for (stay of hospitality.reservations(); track stay.id) {
                    <tr>
                      <td class="tabular">{{ stay.bookingNumber }}</td>
                      <td>
                        <div>{{ stay.guestName }}</div>
                        <div class="book-muted tabular">{{ stay.guestPhone }}</div>
                      </td>
                      <td>{{ stay.roomNumber }} · {{ stay.roomType }}</td>
                      <td>{{ stay.checkIn }} → {{ stay.checkOut }}<div class="book-muted">{{ stay.nights | number:'1.0-0' }} nights</div></td>
                      <td class="is-num tabular">₹{{ stay.totalAmount | number: '1.0-0' }}<div class="book-muted">{{ stay.paymentStatus }}</div></td>
                      <td>{{ stay.status }}</td>
                      <td class="book-row-actions">
                        @if (stay.status === 'confirmed') {
                          <button type="button" class="book-primary" (click)="hospitality.checkInGuest(stay.id)">Check in</button>
                        } @else if (stay.status === 'checked-in') {
                          <button type="button" (click)="hospitality.checkOutGuest(stay.id)">Check out</button>
                        } @else {
                          <span class="book-muted">Completed</span>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <div class="book-cards">
              @for (stay of hospitality.reservations(); track stay.id) {
                <article class="book-card">
                  <div class="book-card-top">
                    <strong class="tabular">{{ stay.bookingNumber }}</strong>
                    <span>{{ stay.status }}</span>
                  </div>
                  <p>{{ stay.guestName }} · room {{ stay.roomNumber }}</p>
                  <p class="book-muted">{{ stay.checkIn }} → {{ stay.checkOut }} · ₹{{ stay.totalAmount | number: '1.0-0' }} · {{ stay.paymentStatus }}</p>
                  <div class="book-row-actions">
                    @if (stay.status === 'confirmed') {
                      <button type="button" class="book-primary" (click)="hospitality.checkInGuest(stay.id)">Check in</button>
                    } @else if (stay.status === 'checked-in') {
                      <button type="button" (click)="hospitality.checkOutGuest(stay.id)">Check out</button>
                    }
                  </div>
                </article>
              }
            </div>
          }
        }

        @if (phase() === 'ready' && activeTab() === 'housekeeping') {
          <div class="hk-grid">
            @for (room of hospitality.rooms(); track room.id) {
              <article class="room-card">
                <div class="book-card-top">
                  <strong>Room {{ room.roomNumber }}</strong>
                  <span class="room-flag" [attr.data-state]="room.housekeeping">
                    <app-icon [name]="houseIcon(room.housekeeping)" [size]="14"></app-icon>
                    <span>{{ houseLabel(room.housekeeping) }}</span>
                  </span>
                </div>
                <p class="book-muted">{{ room.type }} · floor {{ room.floor }} · {{ statusLabel(room.status) }}</p>
                <div class="book-row-actions">
                  <button type="button" (click)="hospitality.updateRoomStatus(room.id, room.status, 'clean')">Mark clean</button>
                  <button type="button" (click)="hospitality.updateRoomStatus(room.id, room.status, 'in-progress')">Cleaning</button>
                </div>
              </article>
            }
          </div>
        }

        @if (showBook()) {
          <div class="book-scrim" (click)="closeDialogs(true)">
            <form id="room-book" class="book-drawer" role="dialog" aria-modal="true" aria-labelledby="room-book-title" (click)="$event.stopPropagation()" (submit)="$event.preventDefault(); confirmBook()">
              <div class="book-card-top">
                <h2 id="room-book-title">Book a room</h2>
                <button type="button" (click)="closeDialogs(true)" aria-label="Close booking"><app-icon name="x" [size]="16"></app-icon></button>
              </div>
              <label>Guest<input [(ngModel)]="walkInGuest" name="guest" required /></label>
              <label>Phone<input [(ngModel)]="walkInPhone" name="phone" /></label>
              <div class="floor-pair">
                <label>
                  Room
                  <select [(ngModel)]="walkInRoom" name="room">
                    @for (room of hospitality.rooms(); track room.id) {
                      @if (room.status === 'available') {
                        <option [value]="room.roomNumber">{{ room.roomNumber }} · {{ room.type }}</option>
                      }
                    }
                  </select>
                </label>
                <label>Nights<input type="number" min="1" max="30" [(ngModel)]="walkInNights" name="nights" /></label>
              </div>
              <div class="book-row-actions">
                <button type="button" (click)="closeDialogs(true)">Cancel</button>
                <button type="submit" class="book-primary">Hold the room</button>
              </div>
            </form>
          </div>
        }

        @if (showWalkInModal()) {
          <div class="book-scrim" (click)="closeDialogs(true)">
            <form id="room-walk" class="book-drawer" role="dialog" aria-modal="true" aria-labelledby="room-walk-title" (click)="$event.stopPropagation()" (submit)="$event.preventDefault(); confirmWalkIn()">
              <div class="book-card-top">
                <h2 id="room-walk-title">Walk-in check-in</h2>
                <button type="button" (click)="closeDialogs(true)" aria-label="Close walk-in"><app-icon name="x" [size]="16"></app-icon></button>
              </div>
              <label>Guest<input [(ngModel)]="walkInGuest" name="guest" required /></label>
              <label>Phone<input [(ngModel)]="walkInPhone" name="phone" /></label>
              <div class="floor-pair">
                <label>
                  Room
                  <select [(ngModel)]="walkInRoom" name="room">
                    @for (room of hospitality.rooms(); track room.id) {
                      @if (room.status === 'available' || room.roomNumber === walkInRoom) {
                        <option [value]="room.roomNumber">{{ room.roomNumber }} · {{ room.type }}</option>
                      }
                    }
                  </select>
                </label>
                <label>Nights<input type="number" min="1" max="30" [(ngModel)]="walkInNights" name="nights" /></label>
              </div>
              <div class="book-row-actions">
                <button type="button" (click)="closeDialogs(true)">Cancel</button>
                <button type="submit" class="book-primary">Check in and issue key</button>
              </div>
            </form>
          </div>
        }
      </div>
    }
  `,
})
export class HotelComponent {
  phase = signal<'ready' | 'loading' | 'error'>('ready');
  activeTab = signal<'rooms' | 'timeline' | 'reservations' | 'housekeeping'>('rooms');
  showWalkInModal = signal(false);
  showBook = signal(false);
  walkInGuest = 'Lt. Col. Abhinav Rathore';
  walkInPhone = '+91 98290 33445';
  walkInRoom = '102';
  walkInNights = 3;
  private charges = signal<Record<string, number>>({});
  private trigger: HTMLElement | null = null;

  readonly availableRoomsCount = computed(() => this.hospitality.rooms().filter((room) => room.status === 'available').length);
  readonly occupiedRoomsCount = computed(() => this.hospitality.rooms().filter((room) => room.status === 'occupied').length);
  readonly reservedRoomsCount = computed(() => this.hospitality.rooms().filter((room) => room.status === 'reserved').length);
  readonly dirtyRoomsCount = computed(() => this.hospitality.rooms().filter((room) => room.housekeeping === 'dirty').length);
  readonly occupancyPercent = computed(() => {
    const total = this.hospitality.rooms().length;
    return total ? Math.round((this.occupiedRoomsCount() / total) * 100) : 0;
  });
  readonly days = computed(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      const label = date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' });
      return { key, label: index === 0 ? `Today ${label}` : label };
    });
  });

  constructor(
    public hospitality: HospitalityService,
    public entitlements: EntitlementsService,
    public roleService: RoleService
  ) {}

  statusIcon(status: Room['status']): string {
    if (status === 'available') return 'check';
    if (status === 'occupied') return 'users';
    if (status === 'reserved') return 'calendar';
    return 'alert-circle';
  }

  statusLabel(status: Room['status']): string {
    if (status === 'available') return 'Available';
    if (status === 'occupied') return 'Occupied';
    if (status === 'reserved') return 'Reserved';
    return 'Maintenance';
  }

  houseIcon(status: Room['housekeeping']): string {
    if (status === 'clean') return 'check';
    if (status === 'dirty') return 'alert-circle';
    if (status === 'inspecting') return 'eye';
    return 'clock';
  }

  houseLabel(status: Room['housekeeping']): string {
    if (status === 'clean') return 'Clean';
    if (status === 'dirty') return 'Dirty';
    if (status === 'inspecting') return 'Inspecting';
    return 'In progress';
  }

  departingToday(room: Room): boolean {
    const today = this.days()[0]?.key;
    if (!today) return false;
    if (room.status === 'occupied' && room.currentGuest?.checkOut === today) return true;
    return this.hospitality.reservations().some((reservation) => reservation.roomNumber === room.roomNumber && reservation.checkOut === today && reservation.status !== 'cancelled' && reservation.status !== 'checked-out');
  }

  nightState(room: Room, key: string): string {
    const today = this.days()[0]?.key;
    const leaving = this.hospitality.reservations().some((reservation) => reservation.roomNumber === room.roomNumber && reservation.checkOut === key && reservation.status !== 'cancelled' && reservation.status !== 'checked-out') || (room.status === 'occupied' && room.currentGuest?.checkOut === key);
    if (key === today && leaving) return 'Departing today';
    const stay = this.hospitality.reservations().find((reservation) => reservation.roomNumber === room.roomNumber && reservation.status !== 'cancelled' && reservation.status !== 'checked-out' && key >= reservation.checkIn && key < reservation.checkOut);
    if (stay) return stay.status === 'checked-in' ? 'Occupied' : 'Reserved';
    if (room.status === 'maintenance') return 'Maintenance';
    return 'Open';
  }

  chargeFor(roomNumber: string): number {
    return this.charges()[roomNumber] ?? 500;
  }

  setCharge(roomNumber: string, amount: number) {
    this.charges.update((current) => ({ ...current, [roomNumber]: Number(amount) || 0 }));
  }

  postCharge(room: Room) {
    this.hospitality.addFolioCharge(room.roomNumber, this.chargeFor(room.roomNumber));
  }

  assignWalkIn(room: Room, event: Event) {
    this.walkInRoom = room.roomNumber;
    this.openWalkIn(event);
  }

  openWalkIn(event?: Event) {
    this.trigger = (event?.currentTarget as HTMLElement) ?? null;
    this.showBook.set(false);
    this.showWalkInModal.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('#room-walk input')?.focus(), 50);
  }

  openBook(event?: Event) {
    this.trigger = (event?.currentTarget as HTMLElement) ?? null;
    this.showWalkInModal.set(false);
    const open = this.hospitality.rooms().find((room) => room.status === 'available');
    if (open) this.walkInRoom = open.roomNumber;
    this.showBook.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('#room-book input')?.focus(), 50);
  }

  closeDialogs(restore: boolean) {
    this.showWalkInModal.set(false);
    this.showBook.set(false);
    if (restore) setTimeout(() => this.trigger?.focus(), 0);
  }

  confirmBook() {
    const booked = this.hospitality.bookRoom({
      guestName: this.walkInGuest,
      guestPhone: this.walkInPhone,
      roomNumber: this.walkInRoom,
      nights: this.walkInNights,
    });
    if (booked) this.closeDialogs(true);
  }

  confirmWalkIn() {
    if (this.hospitality.checkInWalkIn(this.walkInGuest, this.walkInPhone, this.walkInRoom, this.walkInNights)) {
      this.closeDialogs(true);
    }
  }

  checkOutRoom(room: Room) {
    const stay = this.hospitality.reservations().find((reservation) => reservation.roomNumber === room.roomNumber && reservation.status === 'checked-in');
    if (stay) this.hospitality.checkOutGuest(stay.id);
    else this.hospitality.updateRoomStatus(room.id, 'available', 'dirty');
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent) {
    const open = this.showBook() ? 'room-book' : this.showWalkInModal() ? 'room-walk' : '';
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeDialogs(true);
      return;
    }
    if (event.key !== 'Tab') return;
    const root = document.getElementById(open);
    if (!root) return;
    const nodes = [...root.querySelectorAll<HTMLElement>('button, input, select')].filter((node) => !node.hasAttribute('disabled'));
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
