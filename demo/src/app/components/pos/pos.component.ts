import { Component, ElementRef, HostListener, OnInit, AfterViewInit, signal, computed, ViewChild, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HospitalityService } from '../../services/hospitality.service';
import { EntitlementsService } from '../../services/entitlements.service';
import { RoleService } from '../../services/role.service';
import { MenuCategory, MenuItem } from '../../models/hospitality.model';
import { IconComponent } from '../shared/icon.component';

@Component({
  selector: 'app-pos',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent],
  styles: [`
    .term-add:disabled { background: var(--bg-muted); color: var(--ink-secondary); opacity: 1; cursor: not-allowed; }
  `],
  template: `
    <div class="term-bleed" [attr.data-terminal-theme]="terminalDark() ? 'dark' : 'light'">
      <div class="term-shell">
        <div class="term-bar">
          <div class="term-bar-left">
            <h1 class="term-title">{{ registerTitle() }}</h1>
            <div class="term-segments" role="tablist" aria-label="Order type">
              @if (entitlements.isModuleEnabled('tables')) {
                <button type="button" role="tab" [class.is-active]="hospitality.posOrderType() === 'dine-in'" [attr.aria-selected]="hospitality.posOrderType() === 'dine-in'" (click)="hospitality.posOrderType.set('dine-in')">Dine-in</button>
              }
              @if (entitlements.isModuleEnabled('takeaway-delivery')) {
                <button type="button" role="tab" [class.is-active]="hospitality.posOrderType() === 'takeaway'" [attr.aria-selected]="hospitality.posOrderType() === 'takeaway'" (click)="hospitality.posOrderType.set('takeaway')">Takeaway</button>
                <button type="button" role="tab" [class.is-active]="hospitality.posOrderType() === 'delivery'" [attr.aria-selected]="hospitality.posOrderType() === 'delivery'" (click)="hospitality.posOrderType.set('delivery')">Delivery</button>
              }
            </div>
            @if (hospitality.posOrderType() === 'dine-in') {
              <label class="term-table">
                <span>Table</span>
                <select
                  aria-label="Assign table"
                  [ngModel]="hospitality.posSelectedTable()"
                  (ngModelChange)="hospitality.posSelectedTable.set($event)"
                >
                  @for (table of hospitality.tables(); track table.id) {
                    <option [value]="table.tableNumber">{{ table.tableNumber }} · {{ table.capacity }} seats · {{ table.status }}</option>
                  }
                </select>
              </label>
            }
          </div>
          <button type="button" class="term-ghost" (click)="terminalDark.set(!terminalDark())" [attr.aria-pressed]="terminalDark()">
            {{ terminalDark() ? 'Counter light' : 'Kitchen dark' }}
          </button>
        </div>

        <div class="term-workspace">
          <div #catRow class="term-cats" [class.has-more]="catsHaveMore()" (scroll)="syncCatFade()" role="tablist" aria-label="Menu categories">
            @for (cat of categories; track cat.id) {
              <button
                type="button"
                role="tab"
                class="term-cat"
                [class.is-active]="selectedCategory() === cat.id"
                [attr.aria-selected]="selectedCategory() === cat.id"
                (click)="chooseCategory(cat.id, $event)"
              >
                <span>{{ cat.name }}</span>
                <span class="term-count">{{ getItemCountForCategory(cat.id) | number:'1.0-0' }}</span>
              </button>
            }
          </div>

          <div class="term-menu">
            <div class="term-filters">
              <label class="term-search">
                <app-icon name="search" [size]="15"></app-icon>
                <input type="text" placeholder="Filter dishes" aria-label="Filter dishes" [ngModel]="menuSearch()" (ngModelChange)="menuSearch.set($event)" />
              </label>
              <label class="term-veg">
                <input type="checkbox" [ngModel]="vegOnly()" (ngModelChange)="vegOnly.set($event)" />
                <i class="ops-diet is-veg" aria-hidden="true"></i>
                <span>Pure veg</span>
              </label>
            </div>
            <div class="term-scroll">
              @if (filteredMenuItems().length === 0) {
                <p class="term-empty">No dishes match that filter. Clear the search or turn off Pure veg.</p>
              } @else {
                <div class="term-grid">
                  @for (item of filteredMenuItems(); track item.id) {
                    <article class="term-tile">
                      <div class="term-photo">
                        <img [src]="item.image" [alt]="item.name" width="320" height="160" loading="lazy" />
                        <span class="ops-diet" role="img" [class.is-veg]="item.isVeg" [class.is-nonveg]="!item.isVeg" [attr.aria-label]="item.isVeg ? 'Vegetarian' : 'Non-vegetarian'"></span>
                        @if (item.isBestseller) {
                          <span class="term-best">Bestseller</span>
                        }
                      </div>
                      <h2 class="term-dish">{{ item.name }}</h2>
                      <p class="term-meta">{{ item.preparationTime }}m prep{{ item.variants?.length ? ' · ' + item.variants!.length + ' sizes' : '' }}</p>
                      <div class="term-foot">
                        <span class="tabular">₹{{ item.price | number:'1.0-0' }}</span>
                        <button type="button" class="term-add" [disabled]="!item.isAvailable" (click)="openItemConfig(item, $event)">
                          @if (item.isAvailable) {
                            <app-icon name="plus" [size]="14"></app-icon>
                            <span>Add</span>
                          } @else {
                            <span>86</span>
                          }
                        </button>
                      </div>
                    </article>
                  }
                </div>
              }
            </div>
          </div>

          <aside
            id="term-ticket"
            class="term-ticket"
            [class.is-open]="ticketOpen()"
            aria-label="Current ticket"
            [attr.role]="ticketDrawer() && ticketOpen() ? 'dialog' : null"
            [attr.aria-modal]="ticketDrawer() && ticketOpen() ? 'true' : null"
            [attr.inert]="ticketDrawer() && !ticketOpen() ? '' : null"
          >
            <div class="term-ticket-head">
              <div class="term-ticket-id">
                <span class="term-kicker">{{ ticketHeading() }}</span>
                <div class="term-ticket-tools">
                  @if (hospitality.cartItems().length > 0) {
                    <button type="button" class="term-clear" (click)="hospitality.clearCart()">Clear</button>
                  }
                  <button #ticketClose type="button" class="term-close" (click)="closeTicket(true)" aria-label="Close ticket">
                    <app-icon name="x" [size]="16"></app-icon>
                  </button>
                </div>
              </div>
              <div class="term-guests">
                <input type="text" aria-label="Guest name" placeholder="Guest name" [ngModel]="hospitality.posCustomerName()" (ngModelChange)="hospitality.posCustomerName.set($event)" />
                <input type="tel" aria-label="Guest mobile" placeholder="Mobile" [ngModel]="hospitality.posCustomerPhone()" (ngModelChange)="hospitality.posCustomerPhone.set($event)" />
              </div>
            </div>

            <div class="term-lines">
              @for (cartItem of hospitality.cartItems(); track cartItem.id) {
                <div class="term-line">
                  <div>
                    <div class="term-line-name">{{ cartItem.menuItem.name }}</div>
                    @if (cartItem.selectedVariant) {
                      <div class="term-line-note">{{ cartItem.selectedVariant }}</div>
                    }
                    @if (cartItem.selectedModifiers.length > 0) {
                      <div class="term-line-mod">+ {{ cartItem.selectedModifiers.join(', ') }}</div>
                    }
                    @if (cartItem.specialInstructions) {
                      <div class="term-line-note">{{ cartItem.specialInstructions }}</div>
                    }
                    <div class="term-line-math tabular">₹{{ cartItem.unitPrice | number:'1.0-2' }} × {{ cartItem.quantity | number:'1.0-0' }} = ₹{{ cartItem.unitPrice * cartItem.quantity | number:'1.0-2' }}</div>
                  </div>
                  <div class="term-stepper">
                    <button type="button" (click)="hospitality.updateCartQuantity(cartItem.id, -1)" aria-label="Decrease quantity">
                      <app-icon name="minus" [size]="14"></app-icon>
                    </button>
                    <span class="tabular">{{ cartItem.quantity | number:'1.0-0' }}</span>
                    <button type="button" (click)="hospitality.updateCartQuantity(cartItem.id, 1)" aria-label="Increase quantity">
                      <app-icon name="plus" [size]="14"></app-icon>
                    </button>
                  </div>
                </div>
              } @empty {
                <div class="term-empty">
                  <app-icon name="orders" [size]="28"></app-icon>
                  <strong>Ticket is empty</strong>
                  <span>Add a dish to start the KOT</span>
                </div>
              }
            </div>

            <div class="term-pay">
              <div class="term-coupon">
                <input type="text" aria-label="Promo code" placeholder="Promo (e.g. FESTIVE15)" [(ngModel)]="couponInput" />
                <button type="button" class="term-ghost" (click)="applyCoupon()">Apply</button>
              </div>
              @if (hospitality.posAppliedCoupon()) {
                <div class="term-applied">
                  <span>{{ hospitality.posAppliedCoupon()!.code }} applied</span>
                  <button type="button" (click)="hospitality.removePosCoupon()">Remove</button>
                </div>
              }
              <div class="term-sums">
                <div><span>Subtotal</span><span class="tabular">₹{{ hospitality.cartSubtotal() | number:'1.2-2' }}</span></div>
                @if (hospitality.cartDiscount() > 0) {
                  <div class="is-discount"><span>Promo</span><span class="tabular">-₹{{ hospitality.cartDiscount() | number:'1.2-2' }}</span></div>
                }
                <div><span>GST ({{ hospitality.houseProfile().gstPercent }}%, split CGST and SGST)</span><span class="tabular">₹{{ hospitality.cartTax() | number:'1.2-2' }}</span></div>
                @if (hospitality.posOrderType() === 'dine-in') {
                  <div>
                    <label>
                      <input type="checkbox" [ngModel]="hospitality.posApplyServiceCharge()" (ngModelChange)="hospitality.posApplyServiceCharge.set($event)" />
                      <span>Service charge ({{ hospitality.houseProfile().serviceChargePercent }}%)</span>
                    </label>
                    <span class="tabular">₹{{ hospitality.cartServiceCharge() | number:'1.2-2' }}</span>
                  </div>
                }
                <div class="term-payable"><span>Payable</span><span class="tabular">₹{{ hospitality.cartTotal() | number:'1.2-2' }}</span></div>
              </div>
              @if (openTableOrder(); as running) {
                <div class="term-running">
                  <div class="term-kicker">Running {{ running.orderNumber }} · {{ running.status }}</div>
                  @for (item of running.items; track item.id) {
                    <div><span>{{ item.quantity }} × {{ item.name }}</span><span class="tabular">₹{{ item.price * item.quantity | number:'1.2-2' }}</span></div>
                  }
                  <div><span>On the bill</span><span class="tabular">₹{{ running.total | number:'1.2-2' }}</span></div>
                </div>
              }
              @if (roleService.hasPermission('canSettleBills')) {
                <div class="term-methods" role="radiogroup" aria-label="Payment method">
                  <button type="button" role="radio" [attr.aria-checked]="hospitality.posPaymentMethod() === 'upi'" [class.is-active]="hospitality.posPaymentMethod() === 'upi'" (click)="hospitality.posPaymentMethod.set('upi')">UPI</button>
                  <button type="button" role="radio" [attr.aria-checked]="hospitality.posPaymentMethod() === 'card'" [class.is-active]="hospitality.posPaymentMethod() === 'card'" (click)="hospitality.posPaymentMethod.set('card')">Card</button>
                  <button type="button" role="radio" [attr.aria-checked]="hospitality.posPaymentMethod() === 'cash'" [class.is-active]="hospitality.posPaymentMethod() === 'cash'" (click)="hospitality.posPaymentMethod.set('cash')">Cash</button>
                </div>
              }
              <div class="term-actions">
                @if (roleService.hasPermission('canTakeOrders')) {
                  <button type="button" [class.term-settle]="!roleService.hasPermission('canSettleBills')" [class.term-ghost]="roleService.hasPermission('canSettleBills')" (click)="sendKot()" [disabled]="hospitality.cartItems().length === 0">
                    Send to KOT
                  </button>
                }
                @if (roleService.isWaiter() && openTableOrder()) {
                  <button type="button" class="term-ghost" (click)="requestBill()">Request Bill</button>
                }
                @if (roleService.hasPermission('canSettleBills')) {
                  <button type="button" class="term-settle" (click)="settleAndPrint()" [disabled]="!canSettleNow()">
                    <app-icon name="printer" [size]="16"></app-icon>
                    <span>Settle &amp; Print</span>
                  </button>
                }
              </div>
            </div>
          </aside>
        </div>

        <div class="term-mobile-bar">
          <div>
            <div class="term-kicker">{{ itemCount() }} items</div>
            <div class="term-mobile-total tabular">₹{{ hospitality.cartTotal() | number:'1.0-2' }}</div>
          </div>
          <button #ticketTrigger type="button" class="term-settle" (click)="openTicket()">
            <app-icon name="orders" [size]="16"></app-icon>
            <span>View Ticket</span>
          </button>
        </div>
      </div>

      @if (ticketDrawer() && ticketOpen()) {
        <button type="button" class="term-scrim" aria-label="Close ticket" (click)="closeTicket(true)"></button>
      }

      @if (configuringItem()) {
        <div class="term-modal-scrim" (click)="closeConfig()">
          <div
            id="term-config"
            class="term-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="term-config-title"
            (click)="$event.stopPropagation()"
          >
            <div class="term-modal-head">
              <div>
                <h2 id="term-config-title">{{ configuringItem()!.name }}</h2>
                <p>{{ configuringItem()!.preparationTime }}m prep</p>
              </div>
              <button type="button" (click)="closeConfig()" aria-label="Close dish options">
                <app-icon name="x" [size]="16"></app-icon>
              </button>
            </div>
            @if (configuringItem()!.variants?.length) {
              <fieldset>
                <legend>Portion</legend>
                <div class="term-variants">
                  @for (variant of configuringItem()!.variants; track variant.name) {
                    <button type="button" [class.is-active]="selectedVariant === variant.name" (click)="selectedVariant = variant.name">
                      <span>{{ variant.name }}</span>
                      <span class="tabular">₹{{ variant.price | number:'1.0-0' }}</span>
                    </button>
                  }
                </div>
              </fieldset>
            }
            @if (configuringItem()!.modifiers?.length) {
              @for (group of configuringItem()!.modifiers; track group.name) {
                <fieldset>
                  <legend>{{ group.name }}</legend>
                  @for (option of group.options; track option.name) {
                    <label class="term-mod">
                      <span>
                        <input type="checkbox" [checked]="isModifierSelected(option.name)" (change)="toggleModifier(option.name)" />
                        {{ option.name }}
                      </span>
                      <span class="tabular">@if (option.price > 0) { +₹{{ option.price | number:'1.0-0' }} } @else { Free }</span>
                    </label>
                  }
                </fieldset>
              }
            }
            <label class="term-notes">
              Kitchen instructions
              <input type="text" aria-label="Kitchen instructions" placeholder="Less spicy, extra lemon" [(ngModel)]="customInstructions" />
            </label>
            <div class="term-modal-foot">
              <span class="tabular">₹{{ calculateConfiguredPrice() | number:'1.0-0' }}</span>
              <button type="button" class="term-settle" (click)="addConfiguredItemToCart()">Add to ticket</button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class PosComponent implements OnInit, AfterViewInit {
  selectedCategory = signal<MenuCategory>('all');
  catsHaveMore = signal(false);
  menuSearch = signal('');
  vegOnly = signal(false);
  couponInput = '';
  terminalDark = signal(false);
  ticketOpen = signal(false);

  configuringItem = signal<MenuItem | null>(null);
  selectedVariant = '';
  selectedModifiers: string[] = [];
  customInstructions = '';

  @ViewChild('ticketTrigger') ticketTrigger?: ElementRef<HTMLButtonElement>;
  @ViewChild('ticketClose') ticketClose?: ElementRef<HTMLButtonElement>;
  @ViewChild('catRow') catRow?: ElementRef<HTMLElement>;

  private configTrigger: HTMLElement | null = null;
  private drawerQuery?: MediaQueryList;

  readonly categories: { id: MenuCategory; name: string }[] = [
    { id: 'all', name: 'All menu' },
    { id: 'starters', name: 'Starters' },
    { id: 'main-course', name: 'Main course' },
    { id: 'pizza', name: 'Pizza' },
    { id: 'burgers', name: 'Burgers' },
    { id: 'beverages', name: 'Beverages' },
    { id: 'desserts', name: 'Desserts' },
  ];

  readonly filteredMenuItems = computed(() => {
    const cat = this.selectedCategory();
    const q = this.menuSearch().toLowerCase().trim();
    const veg = this.vegOnly();
    return this.hospitality.menuItems().filter((item) => {
      if (cat !== 'all' && item.category !== cat) return false;
      if (veg && !item.isVeg) return false;
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q);
    });
  });

  readonly itemCount = computed(() => this.hospitality.cartItems().reduce((sum, item) => sum + item.quantity, 0));

  constructor(
    public hospitality: HospitalityService,
    public roleService: RoleService,
    public entitlements: EntitlementsService
  ) {
    effect(() => {
      const dine = this.entitlements.isModuleEnabled('tables');
      const away = this.entitlements.isModuleEnabled('takeaway-delivery');
      const current = this.hospitality.posOrderType();
      if (current === 'dine-in' && !dine && away) this.hospitality.posOrderType.set('takeaway');
      if ((current === 'takeaway' || current === 'delivery') && !away && dine) this.hospitality.posOrderType.set('dine-in');
    });
  }

  ngOnInit() {
    this.drawerQuery = window.matchMedia('(max-width: 768px)');
    this.drawerQuery.addEventListener('change', () => {
      if (!this.ticketDrawer()) this.ticketOpen.set(false);
    });
  }

  ngAfterViewInit() {
    this.revealCategory();
  }

  chooseCategory(id: MenuCategory, event: Event) {
    this.selectedCategory.set(id);
    this.revealCategory(event.currentTarget as HTMLElement);
  }

  revealCategory(button?: HTMLElement) {
    const row = this.catRow?.nativeElement;
    if (!row) return;
    const narrow = window.matchMedia('(max-width: 390px)').matches;
    const target = button ?? row.querySelector<HTMLElement>('.term-cat.is-active');
    if (narrow && target) {
      const rowBox = row.getBoundingClientRect();
      const box = target.getBoundingClientRect();
      const inset = 36;
      const max = row.scrollWidth - row.clientWidth;
      if (box.right > rowBox.right - inset) {
        row.scrollLeft = Math.min(max, row.scrollLeft + box.right - (rowBox.right - inset));
      } else if (box.left < rowBox.left) {
        row.scrollLeft = Math.max(0, row.scrollLeft - (rowBox.left - box.left));
      }
    }
    this.syncCatFade();
  }

  syncCatFade() {
    const row = this.catRow?.nativeElement;
    if (!row) return;
    const narrow = window.matchMedia('(max-width: 390px)').matches;
    const leftover = row.scrollWidth - row.clientWidth - row.scrollLeft;
    this.catsHaveMore.set(narrow && leftover > 8);
  }

  @HostListener('window:resize')
  onResize() {
    this.revealCategory();
  }

  registerTitle(): string {
    const name = this.roleService.currentUser().name;
    if (this.roleService.isWaiter()) return `Captain KOT · ${name}`;
    if (this.roleService.isCashier()) return `Counter · ${name}`;
    if (this.roleService.isChef()) return `Kitchen view · ${name}`;
    return `Register · ${name}`;
  }

  ticketHeading(): string {
    const type = this.hospitality.posOrderType();
    const table = type === 'dine-in' ? ` · ${this.hospitality.posSelectedTable()}` : '';
    return `${type.replace('-', ' ')}${table}`;
  }

  readonly openTableOrder = computed(() => {
    if (this.hospitality.posOrderType() !== 'dine-in') return undefined;
    return this.hospitality.openOrderForTable(this.hospitality.posSelectedTable());
  });

  canSettleNow(): boolean {
    return this.hospitality.cartItems().length > 0 || !!this.openTableOrder();
  }

  ticketDrawer(): boolean {
    return window.matchMedia('(max-width: 768px)').matches;
  }

  getItemCountForCategory(catId: MenuCategory): number {
    if (catId === 'all') return this.hospitality.menuItems().length;
    return this.hospitality.menuItems().filter((item) => item.category === catId).length;
  }

  openItemConfig(item: MenuItem, event?: Event) {
    if (!item.isAvailable) return;
    this.configTrigger = (event?.currentTarget as HTMLElement) ?? null;
    if ((item.variants && item.variants.length > 0) || (item.modifiers && item.modifiers.length > 0)) {
      this.configuringItem.set(item);
      this.selectedVariant = item.variants ? item.variants[0].name : '';
      this.selectedModifiers = [];
      this.customInstructions = '';
      setTimeout(() => document.querySelector<HTMLElement>('#term-config button, #term-config input')?.focus(), 50);
    } else {
      this.hospitality.addToCart(item);
    }
  }

  closeConfig() {
    this.configuringItem.set(null);
    const trigger = this.configTrigger;
    setTimeout(() => trigger?.focus(), 0);
  }

  openTicket() {
    if (!this.ticketDrawer()) return;
    this.ticketOpen.set(true);
    setTimeout(() => this.ticketClose?.nativeElement.focus(), 50);
  }

  closeTicket(restore: boolean) {
    if (!this.ticketOpen()) return;
    this.ticketOpen.set(false);
    if (restore) setTimeout(() => this.ticketTrigger?.nativeElement.focus(), 0);
  }

  isModifierSelected(name: string): boolean {
    return this.selectedModifiers.includes(name);
  }

  toggleModifier(name: string) {
    if (this.selectedModifiers.includes(name)) {
      this.selectedModifiers = this.selectedModifiers.filter((modifier) => modifier !== name);
    } else {
      this.selectedModifiers.push(name);
    }
  }

  calculateConfiguredPrice(): number {
    const item = this.configuringItem();
    if (!item) return 0;
    let price = item.price;
    if (this.selectedVariant && item.variants) {
      const variant = item.variants.find((entry) => entry.name === this.selectedVariant);
      if (variant) price = variant.price;
    }
    if (this.selectedModifiers.length > 0 && item.modifiers) {
      item.modifiers.forEach((group) => {
        group.options.forEach((option) => {
          if (this.selectedModifiers.includes(option.name)) price += option.price;
        });
      });
    }
    return price;
  }

  addConfiguredItemToCart() {
    const item = this.configuringItem();
    if (!item) return;
    this.hospitality.addToCart(item, this.selectedVariant, this.selectedModifiers, this.customInstructions);
    this.closeConfig();
  }

  applyCoupon() {
    if (!this.couponInput) return;
    if (this.roleService.isWaiter()) {
      const code = this.couponInput;
      this.roleService.requestManagerPin(`Apply Discount Promo [${code}]`, () => {
        this.hospitality.applyPosCoupon(code);
        this.couponInput = '';
      });
    } else {
      this.hospitality.applyPosCoupon(this.couponInput);
      this.couponInput = '';
    }
  }

  sendKot() {
    const order = this.hospitality.sendKot();
    if (order && this.ticketDrawer()) this.closeTicket(false);
  }

  requestBill() {
    this.hospitality.requestBill(this.hospitality.posSelectedTable());
  }

  settleAndPrint() {
    const order = this.hospitality.settleAndPrint();
    if (order && this.ticketDrawer()) this.closeTicket(false);
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent) {
    if (this.configuringItem()) {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeConfig();
      } else if (event.key === 'Tab') {
        this.trapTab(event, '#term-config');
      }
      return;
    }
    if (!this.ticketDrawer() || !this.ticketOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeTicket(true);
    } else if (event.key === 'Tab') {
      this.trapTab(event, '#term-ticket');
    }
  }

  private trapTab(event: KeyboardEvent, rootSelector: string) {
    const root = document.querySelector(rootSelector);
    if (!root) return;
    const focusable = Array.from(root.querySelectorAll<HTMLElement>('button, a, input, select, textarea')).filter(
      (node) => !node.hasAttribute('disabled') && node.getClientRects().length > 0
    );
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
