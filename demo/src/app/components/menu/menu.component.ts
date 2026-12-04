import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HospitalityService } from '../../services/hospitality.service';
import { RoleService } from '../../services/role.service';
import { KITCHEN_STATIONS, KitchenStation, MenuCategory, MenuItem, MenuItemVariant, MenuModifierGroup } from '../../models/hospitality.model';
import { IconComponent } from '../shared/icon.component';
import { BookStateComponent } from '../shared/book-state.component';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-menu',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent, BookStateComponent],
  styles: [`
    :host { display: block; min-width: 0; max-width: 100%; }
    .book-page, .book-filters { min-width: 0; max-width: 100%; }
    .book-search { min-width: min(100%, 220px); }
    .cat-pills { display: flex; flex-wrap: wrap; gap: 6px; max-width: 100%; }
    .cat-pills button, .book-filters > button { min-height: 40px; }
    .cat-pills button.is-active, .book-filters > button.is-active { background: var(--ink-primary); color: var(--bg-surface); border-color: var(--ink-primary); }
    .cat-dish { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .cat-name { font-weight: 650; }
    .cat-status {
      display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 10px;
      border-radius: 999px; border: 1px solid var(--border-hairline); background: var(--bg-surface);
      color: var(--ink-primary); font: inherit; font-size: 13px; cursor: pointer;
    }
    .cat-status:disabled { cursor: default; }
    .cat-status[data-state="on"] { background: #E7F6EE; color: #14532D; border-color: #BBF7D0; }
    .cat-status[data-state="off"] { background: #F8E8E8; color: #7F1D1D; border-color: #E7C1C1; }
    .book-drawer label, .book-drawer fieldset { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--ink-secondary); }
    .book-drawer input, .book-drawer select, .book-drawer textarea {
      min-height: 40px; padding: 8px 10px; border-radius: var(--radius-sm); border: 1px solid var(--border-hairline);
      background: var(--bg-surface); color: var(--ink-primary); color-scheme: light; font: inherit;
    }
    .book-drawer textarea { min-height: 72px; }
    .book-drawer select option { background: #FCFBF8; color: #191714; }
    .cat-set { margin: 0; padding: 10px; border: 1px solid var(--border-hairline); border-radius: 8px; }
    .cat-set legend { padding: 0 4px; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-muted); }
    .cat-group { display: flex; flex-direction: column; gap: 8px; padding-bottom: 8px; border-bottom: 1px solid var(--border-hairline); }
    .cat-line { display: grid; grid-template-columns: minmax(0, 1fr) 88px auto; gap: 8px; align-items: center; }
    @media (max-width: 480px) {
      .cat-line { grid-template-columns: minmax(0, 1fr); }
      .cat-line button { justify-self: start; }
    }
    .cat-check { flex-direction: row; align-items: center; }
    .cat-check input { width: 18px; min-height: 18px; }
    .book-drawer .book-row-actions button { min-height: 44px; }
  `],
  template: `
    <div class="book-page">
      <header class="book-bar">
        <div>
          <p class="book-kicker">{{ filteredItems().length | number:'1.0-0' }} of {{ hospitality.menuItems().length | number:'1.0-0' }} dishes · {{ soldOutCount() | number:'1.0-0' }} on the 86 list</p>
          <h1 class="book-title">Menu</h1>
        </div>
        <div class="book-actions">
          <button type="button" class="book-primary" (click)="openAddItemModal($event)">Add dish</button>
        </div>
      </header>

      <div class="book-filters" role="group" aria-label="Menu filters">
        <div class="cat-pills" role="group" aria-label="Category">
          @for (category of categories; track category.id) {
            <button type="button" [class.is-active]="activeCategory() === category.id" [attr.aria-pressed]="activeCategory() === category.id" (click)="activeCategory.set(category.id)">
              {{ category.name }}
            </button>
          }
        </div>
        <div class="cat-pills" role="group" aria-label="Diet">
          <button type="button" [class.is-active]="dietFilter() === 'all'" [attr.aria-pressed]="dietFilter() === 'all'" (click)="dietFilter.set('all')">All diets</button>
          <button type="button" [class.is-active]="dietFilter() === 'veg'" [attr.aria-pressed]="dietFilter() === 'veg'" (click)="dietFilter.set('veg')">Veg</button>
          <button type="button" [class.is-active]="dietFilter() === 'nonveg'" [attr.aria-pressed]="dietFilter() === 'nonveg'" (click)="dietFilter.set('nonveg')">Non-veg</button>
        </div>
        <button type="button" [class.is-active]="filterOnly86()" [attr.aria-pressed]="filterOnly86()" (click)="filterOnly86.set(!filterOnly86())">86 list</button>
        <label class="book-search">
          <span>Search</span>
          <input [ngModel]="searchQuery()" (ngModelChange)="searchQuery.set($event)" placeholder="Dish, station, category" />
        </label>
      </div>

      @if (phase() === 'loading') {
        <app-book-state icon="clock" line="Reading the menu." actionLabel="Show the book" (action)="phase.set('ready')"></app-book-state>
      } @else if (phase() === 'error') {
        <app-book-state icon="alert-circle" line="The menu did not load." actionLabel="Try again" (action)="phase.set('ready')"></app-book-state>
      } @else if (filteredItems().length === 0) {
        <app-book-state icon="menu" line="No dishes match. Clear the category, diet, or 86 filter." actionLabel="Clear filters" (action)="clearMenuFilters()"></app-book-state>
      } @else {
        <div class="book-table-wrap">
          <table class="book-table">
            <thead>
              <tr>
                <th>Dish</th>
                <th>Category</th>
                <th>Station</th>
                <th class="is-num">Price</th>
                <th>Pass</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              @for (item of filteredItems(); track item.id) {
                <tr>
                  <td>
                    <div class="cat-dish">
                      <span class="ops-diet" role="img" [class.is-veg]="item.isVeg" [class.is-nonveg]="!item.isVeg" [attr.aria-label]="item.isVeg ? 'Vegetarian' : 'Non-vegetarian'"></span>
                      <div>
                        <div class="cat-name">{{ item.name }}</div>
                        <div class="book-muted">{{ item.preparationTime }}m · {{ variantCount(item) }}</div>
                      </div>
                    </div>
                  </td>
                  <td>{{ categoryName(item.category) }}</td>
                  <td>{{ item.station }}</td>
                  <td class="is-num tabular">₹{{ item.price | number:'1.0-0' }}</td>
                  <td>
                    <button type="button" class="cat-status" [attr.data-state]="item.isAvailable ? 'on' : 'off'" [disabled]="!canToggle86()" [attr.aria-pressed]="!item.isAvailable" (click)="toggle86(item)">
                      <app-icon [name]="item.isAvailable ? 'check' : 'alert-circle'" [size]="14"></app-icon>
                      <span>{{ item.isAvailable ? 'Live' : '86' }}</span>
                    </button>
                  </td>
                  <td class="book-row-actions">
                    <button type="button" (click)="openEditModal(item, $event)">Edit</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        <div class="book-cards">
          @for (item of filteredItems(); track item.id) {
            <article class="book-card">
              <div class="book-card-top">
                <div class="cat-dish">
                  <span class="ops-diet" role="img" [class.is-veg]="item.isVeg" [class.is-nonveg]="!item.isVeg" [attr.aria-label]="item.isVeg ? 'Vegetarian' : 'Non-vegetarian'"></span>
                  <strong>{{ item.name }}</strong>
                </div>
                <span class="tabular">₹{{ item.price | number:'1.0-0' }}</span>
              </div>
              <p class="book-muted">{{ categoryName(item.category) }} · {{ item.station }} · {{ item.preparationTime }}m</p>
              <div class="book-row-actions">
                <button type="button" class="cat-status" [attr.data-state]="item.isAvailable ? 'on' : 'off'" [disabled]="!canToggle86()" [attr.aria-pressed]="!item.isAvailable" (click)="toggle86(item)">
                  <app-icon [name]="item.isAvailable ? 'check' : 'alert-circle'" [size]="14"></app-icon>
                  <span>{{ item.isAvailable ? 'Live' : '86' }}</span>
                </button>
                <button type="button" (click)="openEditModal(item, $event)">Edit</button>
              </div>
            </article>
          }
        </div>
      }

      @if (showItemModal()) {
        <div class="book-scrim" (click)="closeEditor(true)">
          <form id="menu-editor" class="book-drawer" role="dialog" aria-modal="true" aria-labelledby="menu-editor-title" (click)="$event.stopPropagation()" (submit)="$event.preventDefault(); saveMenuItem()">
            <div class="book-card-top">
              <h2 id="menu-editor-title">{{ editingItem() ? 'Edit dish' : 'New dish' }}</h2>
              <button type="button" (click)="closeEditor(true)" aria-label="Close dish editor">
                <app-icon name="x" [size]="16"></app-icon>
              </button>
            </div>

            <label>
              Dish name
              <input [(ngModel)]="formName" name="dishName" required />
            </label>
            <div class="floor-pair">
              <label>
                Category
                <select [(ngModel)]="formCategory" name="category">
                  @for (category of categories; track category.id) {
                    @if (category.id !== 'all') {
                      <option [value]="category.id">{{ category.name }}</option>
                    }
                  }
                </select>
              </label>
              <label>
                Station
                <select [(ngModel)]="formStation" name="station">
                  @for (station of stations; track station) {
                    <option [value]="station">{{ station }}</option>
                  }
                </select>
              </label>
            </div>
            <div class="floor-pair">
              <label>
                Diet
                <select [(ngModel)]="formIsVeg" name="diet">
                  <option [ngValue]="true">Vegetarian</option>
                  <option [ngValue]="false">Non-vegetarian</option>
                </select>
              </label>
              <label>
                Menu price
                <input type="number" min="0" [(ngModel)]="formPrice" name="price" class="tabular" />
              </label>
            </div>
            <div class="floor-pair">
              <label>
                Food cost
                <input type="number" min="0" [(ngModel)]="formCost" name="cost" class="tabular" />
              </label>
              <label>
                Prep minutes
                <input type="number" min="1" [(ngModel)]="formPrepTime" name="prep" />
              </label>
            </div>
            <label>
              Description
              <textarea rows="2" [(ngModel)]="formDescription" name="description"></textarea>
            </label>

            <fieldset class="cat-set">
              <legend>Variants</legend>
              @for (variant of formVariants; track $index) {
                <div class="cat-line">
                  <input [(ngModel)]="variant.name" [name]="'variant-name-' + $index" placeholder="Portion name" aria-label="Variant name" />
                  <input type="number" min="0" [(ngModel)]="variant.price" [name]="'variant-price-' + $index" class="tabular" aria-label="Variant price" />
                  <button type="button" (click)="removeVariant($index)" [attr.aria-label]="'Remove ' + (variant.name || 'variant')">Remove</button>
                </div>
              }
              <button type="button" (click)="addVariant()">Add variant</button>
            </fieldset>

            <fieldset class="cat-set">
              <legend>Modifiers</legend>
              @for (group of formModifiers; track $index; let groupIndex = $index) {
                <div class="cat-group">
                  <div class="cat-line">
                    <input [(ngModel)]="group.name" [name]="'group-' + groupIndex" placeholder="Group, e.g. Spice" aria-label="Modifier group" />
                    <button type="button" (click)="removeGroup(groupIndex)" [attr.aria-label]="'Remove ' + (group.name || 'modifier group')">Remove</button>
                  </div>
                  @for (option of group.options; track $index; let optionIndex = $index) {
                    <div class="cat-line">
                      <input [(ngModel)]="option.name" [name]="'opt-name-' + groupIndex + '-' + optionIndex" placeholder="Option" aria-label="Modifier option" />
                      <input type="number" min="0" [(ngModel)]="option.price" [name]="'opt-price-' + groupIndex + '-' + optionIndex" class="tabular" aria-label="Option price" />
                      <button type="button" (click)="removeOption(group, optionIndex)" aria-label="Remove option">Remove</button>
                    </div>
                  }
                  <button type="button" (click)="addOption(group)">Add option</button>
                </div>
              }
              <button type="button" (click)="addGroup()">Add modifier group</button>
            </fieldset>

            <label class="cat-check">
              <input type="checkbox" [(ngModel)]="formAvailable" name="available" />
              On the menu (clear this to 86 the dish)
            </label>
            <label class="cat-check">
              <input type="checkbox" [(ngModel)]="formBestseller" name="bestseller" />
              Bestseller
            </label>

            <div class="book-row-actions">
              @if (editingItem()) {
                <button type="button" (click)="deleteItem(editingItem()!)">Remove dish</button>
              }
              <button type="button" (click)="closeEditor(true)">Cancel</button>
              <button type="submit" class="book-primary">Save dish</button>
            </div>
          </form>
        </div>
      }
    </div>
  `,
})
export class MenuComponent {
  public hospitality = inject(HospitalityService);
  public roleService = inject(RoleService);
  private toast = inject(ToastService);

  readonly stations = KITCHEN_STATIONS;
  readonly categories: { id: MenuCategory; name: string }[] = [
    { id: 'all', name: 'All' },
    { id: 'starters', name: 'Starters' },
    { id: 'main-course', name: 'Main course' },
    { id: 'pizza', name: 'Pizza' },
    { id: 'burgers', name: 'Burgers' },
    { id: 'beverages', name: 'Beverages' },
    { id: 'desserts', name: 'Desserts' },
  ];

  phase = signal<'ready' | 'loading' | 'error'>('ready');
  activeCategory = signal<MenuCategory>('all');
  dietFilter = signal<'all' | 'veg' | 'nonveg'>('all');
  searchQuery = signal('');
  filterOnly86 = signal(false);

  clearMenuFilters() {
    this.activeCategory.set('all');
    this.dietFilter.set('all');
    this.searchQuery.set('');
    this.filterOnly86.set(false);
  }
  showItemModal = signal(false);
  editingItem = signal<MenuItem | null>(null);

  formName = '';
  formCategory: MenuCategory = 'main-course';
  formStation: KitchenStation = 'Curry';
  formPrice = 0;
  formCost = 0;
  formPrepTime = 15;
  formDescription = '';
  formIsVeg = true;
  formBestseller = false;
  formAvailable = true;
  formVariants: MenuItemVariant[] = [];
  formModifiers: MenuModifierGroup[] = [];
  private editorTrigger: HTMLElement | null = null;

  readonly soldOutCount = computed(() => this.hospitality.menuItems().filter((item) => !item.isAvailable).length);

  readonly filteredItems = computed(() => {
    const category = this.activeCategory();
    const diet = this.dietFilter();
    const query = this.searchQuery().toLowerCase().trim();
    const only86 = this.filterOnly86();
    return this.hospitality.menuItems().filter((item) => {
      if (only86 && item.isAvailable) return false;
      if (category !== 'all' && item.category !== category) return false;
      if (diet === 'veg' && !item.isVeg) return false;
      if (diet === 'nonveg' && item.isVeg) return false;
      if (!query) return true;
      return item.name.toLowerCase().includes(query) || item.station.toLowerCase().includes(query) || item.category.includes(query);
    });
  });

  categoryName(category: MenuCategory): string {
    return this.categories.find((entry) => entry.id === category)?.name || category;
  }

  variantCount(item: MenuItem): string {
    const count = item.variants?.length || 0;
    return count ? `${count} sizes` : 'One price';
  }

  canToggle86(): boolean {
    return this.roleService.hasPermission('canToggle86Menu');
  }

  toggle86(item: MenuItem) {
    if (!this.canToggle86()) return;
    this.hospitality.toggleItemAvailability(item.id);
  }

  openAddItemModal(event: Event) {
    this.editorTrigger = event.currentTarget as HTMLElement;
    if (this.roleService.isManager()) this.doOpenAddItemModal();
    else this.roleService.requestManagerPin('Create New Menu Item', () => this.doOpenAddItemModal());
  }

  private doOpenAddItemModal() {
    this.editingItem.set(null);
    this.formName = '';
    this.formCategory = 'main-course';
    this.formStation = 'Curry';
    this.formPrice = 240;
    this.formCost = 80;
    this.formPrepTime = 15;
    this.formDescription = '';
    this.formIsVeg = true;
    this.formBestseller = false;
    this.formAvailable = true;
    this.formVariants = [];
    this.formModifiers = [];
    this.showItemModal.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('#menu-editor input')?.focus(), 50);
  }

  openEditModal(item: MenuItem, event: Event) {
    this.editorTrigger = event.currentTarget as HTMLElement;
    if (this.roleService.isManager()) this.doOpenEditModal(item);
    else this.roleService.requestManagerPin(`Edit Price/Recipe [${item.name}]`, () => this.doOpenEditModal(item));
  }

  private doOpenEditModal(item: MenuItem) {
    this.editingItem.set(item);
    this.formName = item.name;
    this.formCategory = item.category;
    this.formStation = item.station || 'Curry';
    this.formPrice = item.price;
    this.formCost = item.costPrice;
    this.formPrepTime = item.preparationTime;
    this.formDescription = item.description;
    this.formIsVeg = item.isVeg;
    this.formBestseller = !!item.isBestseller;
    this.formAvailable = item.isAvailable;
    this.formVariants = (item.variants || []).map((variant) => ({ ...variant }));
    this.formModifiers = (item.modifiers || []).map((group) => ({ name: group.name, options: group.options.map((option) => ({ ...option })) }));
    this.showItemModal.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('#menu-editor input')?.focus(), 50);
  }

  closeEditor(restore: boolean) {
    this.showItemModal.set(false);
    const trigger = this.editorTrigger;
    if (restore) setTimeout(() => trigger?.focus(), 0);
  }

  addVariant() {
    this.formVariants = [...this.formVariants, { name: '', price: this.formPrice }];
  }

  removeVariant(index: number) {
    this.formVariants = this.formVariants.filter((_, itemIndex) => itemIndex !== index);
  }

  addGroup() {
    this.formModifiers = [...this.formModifiers, { name: '', options: [{ name: '', price: 0 }] }];
  }

  removeGroup(index: number) {
    this.formModifiers = this.formModifiers.filter((_, itemIndex) => itemIndex !== index);
  }

  addOption(group: MenuModifierGroup) {
    group.options = [...group.options, { name: '', price: 0 }];
  }

  removeOption(group: MenuModifierGroup, index: number) {
    group.options = group.options.filter((_, itemIndex) => itemIndex !== index);
  }

  saveMenuItem() {
    const name = this.formName.trim();
    if (!name) {
      this.toast.error('Validation Error', 'Dish name is required');
      return;
    }
    const variants = this.formVariants.filter((variant) => variant.name.trim()).map((variant) => ({ name: variant.name.trim(), price: Number(variant.price) || 0 }));
    const modifiers = this.formModifiers
      .map((group) => ({
        name: group.name.trim(),
        options: group.options.filter((option) => option.name.trim()).map((option) => ({ name: option.name.trim(), price: Number(option.price) || 0 })),
      }))
      .filter((group) => group.name && group.options.length);
    const current = this.editingItem();
    const payload = {
      name,
      category: this.formCategory,
      station: this.formStation,
      price: Number(this.formPrice) || 0,
      costPrice: Number(this.formCost) || 0,
      preparationTime: Number(this.formPrepTime) || 1,
      description: this.formDescription.trim(),
      isVeg: this.formIsVeg,
      isBestseller: this.formBestseller,
      isAvailable: this.formAvailable,
      variants: variants.length ? variants : undefined,
      modifiers: modifiers.length ? modifiers : undefined,
    };
    if (current) {
      this.hospitality.updateMenuItem({ ...current, ...payload });
    } else {
      this.hospitality.addMenuItem({
        ...payload,
        image: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?w=500&auto=format&fit=crop&q=80',
        outletsAvailable: ['jaipur-central', 'malviya-nagar', 'vaishali-nagar'],
      });
    }
    this.closeEditor(true);
  }

  deleteItem(item: MenuItem) {
    const remove = () => {
      this.hospitality.deleteMenuItem(item.id);
      this.closeEditor(true);
    };
    if (this.roleService.isManager()) {
      if (confirm(`Remove ${item.name} from the menu?`)) remove();
    } else {
      this.roleService.requestManagerPin(`Delete Item [${item.name}]`, remove);
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent) {
    if (!this.showItemModal()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeEditor(true);
      return;
    }
    if (event.key !== 'Tab') return;
    const root = document.getElementById('menu-editor');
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
