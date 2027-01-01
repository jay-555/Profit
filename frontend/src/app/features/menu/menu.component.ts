import { ConfirmService } from '../../shared/ui/confirm.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { DestroyRef } from '@angular/core';
import { ModalComponent } from '../../shared/ui/modal.component';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import {
  Component,
  ElementRef,
  HostListener,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal,
  ChangeDetectionStrategy
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletEditorComponent } from '../setup/outlet-editor.component';
import { BulkEditComponent } from './bulk-edit.component';
import { orderPriceOf, requestFrom, withOrderPrice } from './dish-request';
import { shrinkPhoto } from './menu-photo';
import { MenuStore } from './menu.store';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import {
  CategoryKitchen,
  DietaryType,
  KitchenStation,
  MenuCategory,
  MenuItem,
  MenuItemVariant,
  OrderPrice,
  OrderType,
  SharedAddonGroup,
  SoldOutUntil,
  UpsertKitchenStationRequest,
  UpsertMenuCategoryRequest,
  UpsertMenuItemRequest,
  UpsertModifierGroupRequest,
  UpsertOutletMenuItemRequest
} from './models/menu.models';

/** The part of the dish form that a problem is in, which opens to show it. */
type FormPart = 'name' | 'category' | 'diet' | 'price' | 'kitchen' | 'sizes' | 'addons' | 'combo' | 'prices' | 'photo' | 'more';

export interface FormProblem {
  part: FormPart;
  message: string;
}

/** A form whose diet has not been chosen yet. A preselected Veg would put the green mark on dishes saved in a hurry. */
type DishForm = Omit<UpsertMenuItemRequest, 'dietaryType'> & { dietaryType: DietaryType | '' };

/** The usual price is the dish's own or, for a dish sold in sizes, each size's. */
interface Priced {
  orderPrices?: OrderPrice[];
}

const NEW_CATEGORY = 'new';

type ComboPart = NonNullable<UpsertMenuItemRequest['comboItems']>[number];

interface OutletOverrideDraft {
  isEnabled: boolean;
  isAvailable: boolean;
  priceOverride: number | null;
}

/** A number input that was cleared holds null, whatever its type says. */
function isAmount(value: number | null | undefined): value is number {
  return typeof value === 'number';
}

/** The most the database can hold. */
const HIGHEST_PRICE = 99_999_999.99;

/** Amounts that may be left blank are saved as 0. */
function withoutBlankAmounts(form: DishForm): UpsertMenuItemRequest {
  return {
    ...form,
    dietaryType: form.dietaryType as DietaryType,
    // Guests pay for a size, so a dish sold in sizes shows its lowest price and has no price of its own.
    basePrice: form.basePrice ?? Math.min(...form.variants.map((variant) => variant.price)),
    prepTimeMinutes: form.prepTimeMinutes ?? 15,
    ...(form.variants.length > 0 ? { orderPrices: [] } : {}),
    costPrice: form.costPrice ?? 0,
    hsnCode: form.hsnCode?.replace(/\s/g, ''),
    packingCharge: form.packingCharge ?? 0,
    variants: form.variants.map((variant) => ({ ...variant, costPrice: variant.costPrice ?? 0 })),
    modifierGroups: form.modifierGroups.map((group) => ({
      ...group,
      options: group.options.map((option) => ({ ...option, price: option.price ?? 0 }))
    }))
  };
}

@Component({
  selector: 'app-menu',
  standalone: true,
  imports: [BulkEditComponent, ModalComponent, PageStateComponent, FormsModule, DatePipe, DecimalPipe, NgTemplateOutlet, OutletEditorComponent, RouterLink],
  templateUrl: './menu.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './menu.component.css'
})
export class MenuComponent implements OnInit {
  readonly settingsView = inject(ActivatedRoute).snapshot.data['menuSettings'] === true;
  private readonly confirmDialog = inject(ConfirmService);
  readonly store = inject(MenuStore);
  private readonly api = inject(MenuApiService);
  private readonly page = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly outletContext = inject(OutletSelectionService);

  constructor() {
    const release=this.outletContext.registerBlocker(()=>!!this.editingItemForm() || this.categoryDrawerOpen() || this.outletsDrawerOpen() || !!this.stockChange() || !!this.kitchenFix() || !!this.categoryMove() || this.bulkEditing().length > 0);
    inject(DestroyRef).onDestroy(release);
  }

  readonly tenantService = inject(TenantService);
  readonly permissionService = inject(PermissionService);

  @ViewChild('dishNameInput') dishNameInput?: ElementRef<HTMLInputElement>;

  readonly orderTypes: readonly OrderType[] = ['takeaway', 'delivery'];
  readonly diets: readonly { value: DietaryType; label: string }[] = [
    { value: 'veg', label: 'Veg' }, { value: 'non_veg', label: 'Non-veg' }, { value: 'egg', label: 'Egg' }, { value: 'vegan', label: 'Vegan' }
  ];

  readonly categoryDrawerOpen = signal(false);
  readonly outletsDrawerOpen = signal(false);
  /** The dish being marked sold out or restored, with the reason typed so far. */
  readonly stockChange = signal<{ item: MenuItem; restore: boolean } | null>(null);
  stockReason = '';
  stockUntil: SoldOutUntil = null;
  /** The outlet being given a kitchen from the banner. */
  readonly kitchenFix = signal<{ outletId: string; name: string } | null>(null);
  kitchenFixStation = '';
  kitchenFixName = '';
  /** The category being deleted while it still holds dishes. */
  readonly categoryMove = signal<{ category: MenuCategory; dishes: number } | null>(null);
  categoryMoveTo = '';

  private readonly selectedIds = signal<ReadonlySet<string>>(new Set());
  /** Only dishes in the current list count, so a filter never hides a dish that is about to change. */
  readonly selectedDishes = computed(() =>
    this.store.filteredItems().filter((item) => !item.archivedAt && this.selectedIds().has(item.id))
  );
  readonly selectableCount = computed(() => this.store.filteredItems().filter((item) => !item.archivedAt).length);
  /** The dishes in the open bulk edit window; empty while it is closed. */
  readonly bulkEditing = signal<MenuItem[]>([]);

  readonly logsPanelItem = signal<MenuItem | null>(null);

  readonly editingItemId = signal<string | null>(null);
  readonly editingItemForm = signal<DishForm | null>(null);
  readonly formErrorMessage = signal<string | null>(null);
  /** What is wrong with the form since the last try to save. */
  readonly formProblems = signal<FormProblem[]>([]);
  readonly openParts = signal<ReadonlySet<FormPart>>(new Set());
  readonly newCategoryName = signal<string | null>(null);
  readonly photoBusy = signal(false);
  /** What the category last filled in, so that choosing another one never replaces what someone chose. */
  private filledIn = { stationId: null as string | null, taxCategory: 'food', prepTimeMinutes: 15 };
  readonly outletDrafts = signal<Record<string, OutletOverrideDraft>>({});
  /** The form and outlet drafts as they were when the drawer opened. */
  private openedForm = '';
  private openedDrafts: Record<string, string> = {};

  readonly editingCategoryId = signal<string | null>(null);
  categoryForm: UpsertMenuCategoryRequest = {
    name: '',
    slug: '',
    description: '',
    sortOrder: 0,
    isActive: true
  };
  categoryTax = '';
  categoryPrep: number | null = null;
  /** The kitchen chosen for each outlet, or '' for none. */
  categoryKitchens: Record<string, string> = {};

  readonly editingStationId = signal<string | null>(null);
  stationForm: UpsertKitchenStationRequest = {
    name: '',
    outletId: null,
    sortOrder: 0,
    isActive: true
  };

  @HostListener('document:keydown.escape', ['$event'])
  onEscapeKey(event?: Event): void {
    if (this.confirmDialog.request()) {
      return;
    }
    if (this.editingItemForm()) {
      // Otherwise the browser uses this same key press to dismiss the question that opens.
      event?.preventDefault();
      void this.requestCloseItemDrawer();
    } else if (this.categoryDrawerOpen()) {
      this.closeCategoryDrawer();
    } else if (this.outletsDrawerOpen()) {
      this.outletsDrawerOpen.set(false);
    } else if (this.logsPanelItem()) {
      this.logsPanelItem.set(null);
    }
  }

  async ngOnInit(): Promise<void> {
    this.store.selectedOutletId.set(this.outletContext.selected()?.id ?? null);
    await this.store.loadAll();
  }

  onBackdropClick(event: MouseEvent, target: 'item' | 'category' | 'outlets' | 'logs'): void {
    if (event.target !== event.currentTarget) {
      return;
    }
    if (target === 'item') void this.requestCloseItemDrawer();
    if (target === 'category') this.closeCategoryDrawer();
    if (target === 'outlets') this.outletsDrawerOpen.set(false);
    if (target === 'logs') this.logsPanelItem.set(null);
  }

  outletNameById(outletId: string | null): string {
    if (!outletId) {
      return 'All Outlets';
    }
    return this.store.outlets().find((o) => o.id === outletId)?.name ?? 'Outlet';
  }

  /** What one portion costs against its price. Null until a cost is entered, so nobody reads "0%" as a result. */
  foodCost(form: DishForm): { percent: number; margin: number } | null {
    const price = form.variants.length > 0 ? null : form.basePrice;
    if (!form.costPrice || !price) return null;
    return { percent: (form.costPrice / price) * 100, margin: price - form.costPrice };
  }

  openNewItemDrawer(categoryId?: string): void {
    const chosen = categoryId ?? this.store.selectedCategoryId() ?? '';
    this.startForm(null);
    this.newCategoryName.set(this.store.activeCategories().length === 0 ? '' : null);
    this.filledIn = { stationId: this.onlyStationId(), taxCategory: 'food', prepTimeMinutes: 15 };
    this.editingItemForm.set({
      ...this.filledIn,
      categoryId: '',
      name: '',
      shortCode: '',
      description: '',
      imageUrl: null,
      dietaryType: '',
      isBestseller: false,
      isAvailable: true,
      // Empty, not 0: a price of 0 would be saved without anyone noticing.
      basePrice: null as unknown as number,
      isOpenPrice: false,
      costPrice: null as unknown as number,
      hsnCode: '',
      packingCharge: 0,
      variants: [],
      modifierGroups: [],
      comboItems: [],
      orderPrices: [],
      timedMenuIds: []
    });
    if (this.store.activeCategories().some((category) => category.id === chosen)) this.chooseCategory(chosen);

    const drafts: Record<string, OutletOverrideDraft> = {};
    for (const outlet of this.store.outlets()) {
      drafts[outlet.id] = { isEnabled: true, isAvailable: true, priceOverride: null };
    }
    this.outletDrafts.set(drafts);
    this.rememberOpenedItem();
    this.focusDishName();
  }

  /** Opens the form as a new dish that starts with everything this one has, except its short code. */
  openDuplicateDrawer(item: MenuItem): void {
    const form = requestFrom(item);
    this.startForm(null);
    this.editingItemForm.set({
      ...form,
      expectedUpdatedAt: undefined,
      deleteChildIds: undefined,
      categoryId: this.store.activeCategories().some((c) => c.id === item.categoryId) ? item.categoryId : '',
      name: `${item.name} (copy)`,
      shortCode: '',
      isAvailable: true,
      variants: form.variants.map((variant) => ({ ...variant, id: undefined })),
      modifierGroups: form.modifierGroups.map((group) => ({
        ...group,
        id: undefined,
        options: group.options.map((option) => ({ ...option, id: undefined }))
      }))
    });
    const newDish = { isEnabled: true, isAvailable: true, priceOverride: null };
    const drafts = Object.fromEntries(this.store.outlets().map((outlet) => {
      const saved = item.outletOverrides.find((o) => o.outletId === outlet.id);
      return [outlet.id, saved ? { ...newDish, isEnabled: saved.isEnabled, priceOverride: saved.priceOverride } : newDish];
    }));
    this.outletDrafts.set(drafts);
    this.rememberOpenedItem();
    // Compared with an ordinary new dish, so that the copied outlet settings are saved too.
    this.openedDrafts = Object.fromEntries(Object.keys(drafts).map((outletId) => [outletId, JSON.stringify(newDish)]));
    this.focusDishName();
  }

  private startForm(itemId: string | null): void {
    this.formErrorMessage.set(null);
    this.formProblems.set([]);
    this.openParts.set(new Set());
    this.newCategoryName.set(null);
    this.editingItemId.set(itemId);
  }

  /** Chooses a category, and fills in its kitchen, tax and prep time where nobody chose something else. */
  chooseCategory(id: string): void {
    const form = this.editingItemForm();
    if (!form) return;
    if (id === NEW_CATEGORY) {
      this.newCategoryName.set('');
      return;
    }
    form.categoryId = id;
    const category = this.store.categories().find((each) => each.id === id);
    if (this.editingItemId() || !category) return;
    const next = {
      stationId: category.kitchens?.length ? null : this.onlyStationId(),
      taxCategory: category.defaultTaxCategory ?? 'food',
      prepTimeMinutes: category.defaultPrepMinutes ?? 15
    };
    if (form.stationId === this.filledIn.stationId) form.stationId = next.stationId;
    if (form.taxCategory === this.filledIn.taxCategory) form.taxCategory = next.taxCategory;
    if (form.prepTimeMinutes === this.filledIn.prepTimeMinutes) form.prepTimeMinutes = next.prepTimeMinutes;
    this.filledIn = next;
  }

  /** Adds a category without leaving the dish. */
  async addCategoryHere(): Promise<void> {
    const name = this.newCategoryName()?.trim();
    const form = this.editingItemForm();
    if (!name || !form) return;
    const existing = this.store.activeCategories().find((category) => category.name.toLowerCase() === name.toLowerCase());
    if (!existing && !(await this.store.saveCategory(null, { name, sortOrder: this.nextCategoryPosition(), isActive: true }))) {
      this.formErrorMessage.set(this.store.errorMessage());
      return;
    }
    const added = existing ?? this.store.activeCategories().find((category) => category.name.toLowerCase() === name.toLowerCase());
    if (this.editingItemForm() !== form || !added) return;
    this.chooseCategory(added.id);
    this.newCategoryName.set(null);
    this.formErrorMessage.set(null);
    this.recheck();
  }

  private nextCategoryPosition(): number {
    return Math.max(-1, ...this.store.categories().map((category) => category.sortOrder)) + 1;
  }

  isOpen(part: FormPart): boolean {
    return this.openParts().has(part);
  }

  /** Remembers which parts are open, so that a change elsewhere on the form does not close them. */
  setOpen(part: FormPart, event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    if (open === this.isOpen(part)) return;
    const parts = new Set(this.openParts());
    if (open) parts.add(part);
    else parts.delete(part);
    this.openParts.set(parts);
  }

  problemsIn(part: FormPart): string[] {
    return this.formProblems().filter((problem) => problem.part === part).map((problem) => problem.message);
  }

  /** The line under the essentials: who cooks the dish, how it is taxed and how long it takes. */
  automaticSummary(form: DishForm): string {
    const station = this.store.stations().find((each) => each.id === form.stationId)?.name;
    const kitchen = station ?? (this.categoryCooks(form.categoryId) ? "Category's kitchen" : 'No kitchen chosen');
    const look = this.stationWarning(form) || this.taxCategoryWarning(form) ? 'Needs a look: ' : '';
    return `${look}${kitchen} · ${form.taxCategory || 'food'} tax · ${form.prepTimeMinutes ?? 15} min`;
  }

  categoryCooks(categoryId: string): boolean {
    return !!this.store.categories().find((category) => category.id === categoryId)?.kitchens?.length;
  }

  timedMenuSummary(form: DishForm): string {
    const names = this.store.timedMenus().filter((menu) => form.timedMenuIds?.includes(menu.id)).map((menu) => menu.name);
    return names.length > 0 ? names.join(', ') : 'All day';
  }

  toggleTimedMenu(form: DishForm, id: string): void {
    const chosen = form.timedMenuIds ?? [];
    form.timedMenuIds = chosen.includes(id) ? chosen.filter((each) => each !== id) : [...chosen, id];
  }

  pricesSummary(form: DishForm): string {
    const lists = form.variants.length > 0 ? form.variants.map((size) => size.orderPrices) : [form.orderPrices];
    const has = (type: OrderType) => lists.some((prices) => prices?.some((price) => price.orderType === type));
    const parts = [has('takeaway') ? 'Takeaway' : '', has('delivery') ? 'Delivery' : ''].filter(Boolean);
    const drafts = Object.values(this.outletDrafts());
    if (drafts.some((draft) => !draft.isEnabled || (form.variants.length === 0 && isAmount(draft.priceOverride)))) parts.push('Some outlets differ');
    if (form.packingCharge) parts.push(`Packing ₹${form.packingCharge}`);
    return parts.length > 0 ? parts.join(' · ') : 'Same everywhere';
  }

  /** What the price table is for: the dish, or each of its sizes. */
  pricedParts(form: DishForm): { name: string; target: Priced; usual: number | null; isSize: boolean }[] {
    return form.variants.length > 0
      ? form.variants.map((size) => ({ name: size.name || 'New size', target: size, usual: size.price ?? null, isSize: true }))
      : [{ name: '', target: form, usual: form.basePrice ?? null, isSize: false }];
  }

  orderPrice(target: Priced, orderType: OrderType, outletId: string | null): number | null {
    return orderPriceOf(target.orderPrices, orderType, outletId);
  }

  setOrderPrice(target: Priced, orderType: OrderType, outletId: string | null, price: number | null): void {
    target.orderPrices = withOrderPrice(target.orderPrices, orderType, outletId, isAmount(price) ? price : null);
  }

  /** What a blank price cell charges. The order is the bill's: this outlet's price, then the order type's for every outlet, then the usual one. */
  blankPrice(part: { target: Priced; usual: number | null; isSize: boolean }, orderType: OrderType | null, outletId: string | null): string {
    // A size can have its own dine-in price at an outlet, which is kept on another page.
    if (part.isSize && outletId) return 'Usual';
    const own = outletId ? this.outletDrafts()[outletId]?.priceOverride : null;
    const charged = isAmount(own) && own !== part.usual && orderType
      ? own
      : ((orderType && outletId ? this.orderPrice(part.target, orderType, null) : null) ?? part.usual);
    return isAmount(charged) ? `₹${charged}` : 'Usual';
  }

  /** Initials of the name, with a number when they are taken. */
  suggestedCode(form: DishForm): string | null {
    const words = form.name.toUpperCase().match(/[A-Z0-9]+/g) ?? [];
    if (words.length === 0 || form.shortCode) return null;
    const base = words.length > 1 ? words.map((word) => (/^\d+$/.test(word) ? word : word[0])).join('').slice(0, 5) : (words[0] ?? '').slice(0, 3);
    const taken = new Set(this.store.items().filter((item) => item.id !== this.editingItemId()).map((item) => item.shortCode?.toUpperCase()));
    for (let n = 1; n < 100; n++) {
      const code = n === 1 ? base : `${base}${n}`;
      if (!taken.has(code)) return code;
    }
    return null;
  }

  addSizes(names: string[]): void {
    const form = this.editingItemForm();
    if (!form) return;
    for (const name of names.filter((each) => !form.variants.some((size) => size.name.toLowerCase() === each.toLowerCase()))) {
      this.addVariantRow(name);
    }
  }

  async choosePhoto(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    const form = this.editingItemForm();
    if (!file || !form || this.photoBusy()) return;
    this.photoBusy.set(true);
    this.formProblems.update((problems) => problems.filter((problem) => problem.part !== 'photo'));
    let problem = 'This photo could not be read. Choose a JPG or PNG photo.';
    try {
      const photo = await shrinkPhoto(file);
      try {
        const url = await this.api.uploadPhoto(photo);
        if (this.editingItemForm() === form) form.imageUrl = url;
        return;
      } catch (error) {
        problem = extractApiErrorMessage(error);
      }
    } catch {
      // Not a picture this browser can open; the message above says so.
    } finally {
      this.photoBusy.set(false);
    }
    this.formProblems.update((problems) => [...problems, { part: 'photo', message: problem }]);
  }

  openEditItemDrawer(item: MenuItem): void {
    this.startForm(item.id);
    this.editingItemForm.set(requestFrom(item));

    const drafts: Record<string, OutletOverrideDraft> = {};
    // With one outlet selected, only that outlet's settings were loaded.
    const selectedOutletId = this.store.selectedOutletId();
    for (const outlet of this.store.outlets().filter((o) => !selectedOutletId || o.id === selectedOutletId)) {
      const existing = item.outletOverrides.find((o) => o.outletId === outlet.id);
      drafts[outlet.id] = {
        isEnabled: existing?.isEnabled ?? true,
        isAvailable: existing?.isAvailable ?? true,
        priceOverride: existing?.priceOverride ?? null
      };
    }
    this.outletDrafts.set(drafts);
    this.rememberOpenedItem();
    this.focusDishName();
  }

  private rememberOpenedItem(): void {
    this.openedForm = JSON.stringify(this.editingItemForm());
    this.openedDrafts = Object.fromEntries(
      Object.entries(this.outletDrafts()).map(([outletId, draft]) => [outletId, JSON.stringify(draft)])
    );
  }

  private changedOutletDrafts(): [string, OutletOverrideDraft][] {
    return Object.entries(this.outletDrafts()).filter(
      ([outletId, draft]) => JSON.stringify(draft) !== this.openedDrafts[outletId]
    );
  }

  private hasUnsavedItemChanges(): boolean {
    return JSON.stringify(this.editingItemForm()) !== this.openedForm || this.changedOutletDrafts().length > 0;
  }

  async requestCloseItemDrawer(): Promise<void> {
    const form = this.editingItemForm();
    if (this.hasUnsavedItemChanges()) {
      const discard = await this.confirmDialog.ask({
        title: this.editingItemId() ? 'Discard your changes?' : 'Discard this dish?',
        message: 'What you entered has not been saved.',
        confirmLabel: 'Discard',
        cancelLabel: 'Keep editing',
        tone: 'danger'
      });
      if (!discard || this.editingItemForm() !== form) return;
    }
    this.closeItemDrawer();
  }

  /** Stations a dish can be sent to, plus the one it already has. */
  stationChoices(currentStationId: string | null | undefined): KitchenStation[] {
    return this.store.stations().filter((s) => s.isActive || s.id === currentStationId);
  }

  private onlyStationId(): string | null {
    const choices = this.stationChoices(null);
    return choices.length === 1 ? choices[0].id : null;
  }

  stationWarning(form: DishForm): string | null {
    if (this.stationChoices(form.stationId).length === 0) {
      return 'No kitchen station exists yet. Orders with this dish are refused until you add one in Menu Settings.';
    }
    const station = this.store.stations().find((s) => s.id === form.stationId);
    if (!station && !this.categoryCooks(form.categoryId)) return null;
    const refused = this.sellingOutletIds().filter((id) => !this.store.kitchenAt(form.stationId, form.categoryId, id));
    if (refused.length === 0) return null;
    if (station && !station.isActive) {
      return `${station.name} is switched off. Orders with this dish are refused until you choose another station.`;
    }
    return station
      ? `This station is only at ${this.outletNameById(station.outletId)}. Orders with this dish are refused at ${this.outletNames(refused)} until its category has a kitchen there.`
      : `The category has no kitchen at ${this.outletNames(refused)}, so orders with this dish are refused there.`;
  }

  taxCategoryChoices(current: string | null | undefined): string[] {
    const names = (this.store.taxCategories() ?? []).map((c) => c.name);
    return [...new Set([...names, 'food', ...(current ? [current] : [])])].sort();
  }

  taxCategoryWarning(form: DishForm): string | null {
    const outlets = this.store.outletsWithoutTaxRule(form.taxCategory || 'food', this.sellingOutletIds());
    return outlets.length > 0
      ? `No tax rule for this category at ${this.outletNames(outlets)}. Bills with this dish fail there until you add one in Setup, under Billing & Payments.`
      : null;
  }

  /** Active outlets that the open form keeps the dish enabled at. */
  private sellingOutletIds(): string[] {
    const drafts = this.outletDrafts();
    return this.store.outlets()
      .filter((o) => o.isActive && drafts[o.id]?.isEnabled)
      .map((o) => o.id);
  }

  private outletNames(outletIds: string[]): string {
    return outletIds.map((id) => this.outletNameById(id)).join(', ');
  }

  closeItemDrawer(): void {
    this.editingItemId.set(null);
    this.editingItemForm.set(null);
    this.formErrorMessage.set(null);
    this.formProblems.set([]);
  }

  private focusDishName(): void {
    setTimeout(() => this.dishNameInput?.nativeElement?.focus(), 0);
  }

  addVariantRow(name = ''): void {
    const form = this.editingItemForm();
    if (!form) return;
    form.variants.push({
      name,
      price: form.basePrice,
      costPrice: form.costPrice ?? 0,
      sku: '',
      sortOrder: form.variants.length,
      isAvailable: true,
      orderPrices: []
    });
  }

  async removeVariantRow(index: number): Promise<void> {
    const form=this.editingItemForm();if(!form)return;
    const row=form.variants[index];
    if(row?.id&&!(await this.confirmRemoveEntry()))return;
    // The form may have changed while the dialog was open; remove the same row object.
    const at=form.variants.indexOf(row);
    if(this.editingItemForm()!==form||at<0)return;
    if(row.id)form.deleteChildIds=[...(form.deleteChildIds??[]),row.id];
    form.variants.splice(at, 1);
  }

  addModifierGroup(): void {
    const form = this.editingItemForm();
    if (!form) return;
    form.modifierGroups.push({
      name: '',
      minSelections: 0,
      maxSelections: 1,
      sortOrder: form.modifierGroups.length,
      options: []
    });
  }

  async removeModifierGroup(index: number): Promise<void> {
    const form=this.editingItemForm();if(!form)return;
    const group=form.modifierGroups[index];
    if(group?.id&&!(await this.confirmRemoveEntry()))return;
    const at=form.modifierGroups.indexOf(group);
    if(this.editingItemForm()!==form||at<0)return;
    if(group.id)form.deleteChildIds=[...(form.deleteChildIds??[]),group.id];
    form.modifierGroups.splice(at, 1);
  }

  /** Shared groups this dish does not offer yet. */
  sharedGroupChoices(form: DishForm): SharedAddonGroup[] {
    const used = new Set(form.modifierGroups.map((group) => group.sharedGroupId));
    return this.store.sharedAddonGroups().filter((group) => !used.has(group.id));
  }

  addSharedGroup(id: string): void {
    const form = this.editingItemForm();
    const shared = this.store.sharedAddonGroups().find((group) => group.id === id);
    if (!form || !shared) return;
    form.modifierGroups.push({
      sharedGroupId: shared.id,
      name: shared.name,
      minSelections: shared.minSelections,
      maxSelections: shared.maxSelections,
      sortOrder: form.modifierGroups.length,
      options: shared.options.map(({ id: _, ...option }) => option)
    });
  }

  /** The group stops following the shared one and can be edited here. */
  makeOwnCopy(group: UpsertModifierGroupRequest): void {
    group.sharedGroupId = null;
  }

  addonSummary(form: DishForm): string {
    return form.modifierGroups.length > 0 ? form.modifierGroups.map((group) => group.name || 'New group').join(', ') : 'None';
  }

  /** Such as "2 sizes · 1 add-on group". */
  partsOf(item: MenuItem): string {
    const count = (n: number, one: string) => (n > 0 ? `${n} ${one}${n === 1 ? '' : 's'}` : '');
    return [count(item.variants.length, 'size'), count(item.modifierGroups.length, 'add-on group')].filter(Boolean).join(' · ');
  }

  optionSummary(group: UpsertModifierGroupRequest): string {
    return group.options.map((option) => (option.price > 0 ? `${option.name} +₹${option.price}` : option.name)).join(', ');
  }

  /** Dishes a combo can hold. */
  comboChoices(): MenuItem[] {
    return this.store.items()
      .filter((item) => !item.archivedAt && !item.isOpenPrice && !item.comboItems?.length && item.id !== this.editingItemId())
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  variantsOf(itemId: string): MenuItemVariant[] {
    return this.store.items().find((item) => item.id === itemId)?.variants ?? [];
  }

  addComboItem(): void {
    const form = this.editingItemForm();
    if (!form) return;
    form.comboItems = [...(form.comboItems ?? []), { menuItemId: '', variantId: null, quantity: 1 }];
  }

  chooseComboDish(part: ComboPart, itemId: string): void {
    part.menuItemId = itemId;
    part.variantId = null;
  }

  removeComboItem(index: number): void {
    const form = this.editingItemForm();
    if (form) form.comboItems = form.comboItems?.filter((_, at) => at !== index);
  }

  /** What the combo's dishes cost one by one, to help set its price. */
  comboSaving(form: DishForm): string | null {
    const parts = form.comboItems ?? [];
    if (parts.length === 0) return null;
    let total = 0;
    for (const part of parts) {
      const dish = this.store.items().find((item) => item.id === part.menuItemId);
      const price = dish?.variants.length ? dish.variants.find((variant) => variant.id === part.variantId)?.price : dish?.basePrice;
      if (price === undefined || !isAmount(part.quantity)) return null;
      total += price * part.quantity;
    }
    const saved = total - (form.basePrice ?? 0);
    const separately = `Bought one by one these cost ₹${total.toLocaleString('en-IN')}.`;
    return saved > 0 ? `${separately} Guests save ₹${saved.toLocaleString('en-IN')}.` : `${separately} The combo is not cheaper yet.`;
  }

  /** A combo that holds meat or egg but carries the veg mark. */
  comboDietWarning(form: DishForm): string | null {
    if (form.dietaryType !== 'veg' && form.dietaryType !== 'vegan') return null;
    const part = (form.comboItems ?? []).map((each) => this.store.items().find((item) => item.id === each.menuItemId))
      .find((dish) => dish?.dietaryType === 'non_veg' || dish?.dietaryType === 'egg');
    return part ? `${part.name} is ${part.dietaryType === 'egg' ? 'egg' : 'non-veg'}, but this combo is marked ${form.dietaryType}. Change the diet above.` : null;
  }

  private comboProblem(form: DishForm): string | null {
    const parts = form.comboItems ?? [];
    if (parts.length === 0) return null;
    if (form.variants.length > 0) return 'A combo cannot have sizes. Make one combo for each size.';
    if (form.isOpenPrice) return 'Staff type the price of an open price dish, so it cannot be a combo. Set its price.';
    if (parts.some((part) => !part.menuItemId)) return 'Choose each dish in the combo, or remove the empty row.';
    const unsized = parts.find((part) => !part.variantId && this.variantsOf(part.menuItemId).length > 0);
    if (unsized) return `Choose a size of ${this.store.items().find((item) => item.id === unsized.menuItemId)?.name} for the combo.`;
    if (parts.some((part) => !isAmount(part.quantity) || part.quantity < 1 || part.quantity > 20 || !Number.isInteger(part.quantity))) {
      return 'Each dish in the combo needs a quantity from 1 to 20.';
    }
    return new Set(parts.map((part) => `${part.menuItemId}/${part.variantId}`)).size === parts.length
      ? null
      : 'A dish is in the combo twice. Raise its quantity instead.';
  }

  addModifierOption(groupIndex: number): void {
    const group = this.editingItemForm()?.modifierGroups[groupIndex];
    if (!group) return;
    group.options.push({
      name: '',
      price: 0,
      dietaryType: 'veg',
      isAvailable: true,
      sortOrder: group.options.length
    });
  }

  async removeModifierOption(groupIndex: number, optionIndex: number): Promise<void> {
    const form=this.editingItemForm();if(!form)return;
    const group=form.modifierGroups[groupIndex];
    const option=group?.options[optionIndex];
    if(option?.id&&!(await this.confirmRemoveEntry()))return;
    const at=group?group.options.indexOf(option):-1;
    if(this.editingItemForm()!==form||at<0)return;
    if(option.id)form.deleteChildIds=[...(form.deleteChildIds??[]),option.id];
    group.options.splice(at, 1);
  }

  private confirmRemoveEntry(): Promise<boolean> {
    return this.confirmDialog.ask({
      title: 'Remove this entry?',
      message: 'It and its outlet price overrides are removed when you save the dish.',
      confirmLabel: 'Remove',
      tone: 'danger'
    });
  }

  /** The first problem of the form, or null when it can be saved. */
  validateItemForm(form: DishForm): string | null {
    return this.findProblems(form)[0]?.message ?? null;
  }

  /** Everything that stops the dish from being saved, in the order of the form. */
  private findProblems(form: DishForm): FormProblem[] {
    const problems: FormProblem[] = [];
    const say = (part: FormPart, message: string) => problems.push({ part, message });
    const tooLarge = (amount: number | null | undefined) => isAmount(amount) && amount > HIGHEST_PRICE;
    const checkAmount = (part: FormPart, amount: number | null | undefined) => {
      if (tooLarge(amount)) say(part, 'A price is too large. Check for extra digits.');
      else if (isAmount(amount) && amount < 0) say(part, 'Prices cannot be below 0.');
    };

    if (!form.name.trim()) say('name', 'Enter the dish name.');
    else if (form.name.trim().length > 200) say('name', 'Shorten the dish name to 200 characters or fewer.');
    if (!form.categoryId) say('category', 'Choose a category.');
    if (!form.dietaryType) say('diet', 'Choose Veg, Non-veg, Egg or Vegan.');
    if (form.isOpenPrice) {
      if (!isAmount(form.basePrice)) say('price', 'Enter a suggested price, or 0 for none.');
      if (form.variants.length > 0) say('sizes', 'An open price dish cannot have sizes. Remove the sizes or turn off Open price.');
    } else if (form.variants.length === 0 && !((form.basePrice ?? 0) > 0) && !(isAmount(form.basePrice) && form.basePrice < 0)) {
      say('price', 'Enter a price above 0, or add sizes.');
    }
    checkAmount('price', form.basePrice);
    if (!form.stationId && !this.categoryCooks(form.categoryId) && this.stationChoices(null).length > 0) {
      say('kitchen', 'Choose a kitchen station. Orders with this dish are refused without one.');
    }
    if (isAmount(form.prepTimeMinutes) && form.prepTimeMinutes <= 0) say('kitchen', 'Prep time must be greater than zero.');

    for (const variant of form.variants) {
      if (!variant.name.trim()) say('sizes', 'Every size needs a name, such as Half.');
      if (!isAmount(variant.price)) say('sizes', `Enter a price for the size '${variant.name}'.`);
      checkAmount('sizes', variant.price);
      checkAmount('sizes', variant.costPrice);
      variant.orderPrices?.forEach((price) => checkAmount('prices', price.price));
    }
    const sizeNames = form.variants.map((variant) => variant.name.trim().toLowerCase()).filter(Boolean);
    if (new Set(sizeNames).size < sizeNames.length) say('sizes', 'Two sizes have the same name.');

    for (const group of form.modifierGroups.filter((each) => !each.sharedGroupId)) {
      if (!group.name.trim()) {
        say('addons', 'Every add-on group needs a name, such as Extras.');
      } else if (!isAmount(group.minSelections) || !isAmount(group.maxSelections) || group.minSelections < 0 || group.maxSelections < 1 || group.maxSelections < group.minSelections) {
        say('addons', `Check how many options guests can choose in '${group.name}'. The highest number must be at least 1 and not below the lowest.`);
      } else if (group.options.some((option) => !option.name.trim())) {
        say('addons', `Every option in '${group.name}' needs a name, such as Extra cheese.`);
      } else if (group.minSelections > group.options.length) {
        say('addons', `Guests must choose at least ${group.minSelections} in '${group.name}', but it has ${group.options.length} ${group.options.length === 1 ? 'option' : 'options'}. Add options or lower that number.`);
      }
      group.options.forEach((option) => checkAmount('addons', option.price));
    }
    const comboProblem = this.comboProblem(form);
    if (comboProblem) say('combo', comboProblem);

    checkAmount('prices', form.packingCharge);
    if (form.variants.length === 0) {
      form.orderPrices?.forEach((price) => checkAmount('prices', price.price));
      Object.values(this.outletDrafts()).forEach((draft) => checkAmount('prices', draft.priceOverride));
    }
    if (form.hsnCode && !/^(\d{4}|\d{6}|\d{8})$/.test(form.hsnCode.replace(/\s/g, ''))) say('more', 'An HSN code has 4, 6 or 8 digits, such as 996331.');
    checkAmount('more', form.costPrice);
    // The same message for many prices would only be noise.
    return problems.filter((problem, i) => problems.findIndex((other) => other.part === problem.part && other.message === problem.message) === i);
  }

  /** Takes away the messages about what has been put right. New ones wait for the next save. */
  recheck(): void {
    const form = this.editingItemForm();
    if (!form || this.formProblems().length === 0) return;
    const left = this.findProblems(form);
    this.formProblems.update((shown) => shown.filter((problem) => left.some((other) => other.part === problem.part && other.message === problem.message)));
  }

  /** Opens the part of the form with the first problem and goes to it. */
  private showProblems(problems: FormProblem[]): void {
    this.formProblems.set(problems);
    this.openParts.set(new Set([...this.openParts(), ...problems.map((problem) => problem.part)]));
    setTimeout(() => {
      const at = this.page.nativeElement.querySelector(`[data-part="${problems[0].part}"]`);
      at?.scrollIntoView({ block: 'center' });
      at?.querySelector<HTMLElement>('input, select, button')?.focus({ preventScroll: true });
    });
  }

  async saveItem(addAnother = false): Promise<void> {
    const form = this.editingItemForm();
    if (!form || this.photoBusy()) return;

    this.formErrorMessage.set(null);
    const problems = this.findProblems(form);
    if (problems.length > 0) {
      this.showProblems(problems);
      return;
    }

    this.formProblems.set([]);
    const overrides: { outletId: string; request: UpsertOutletMenuItemRequest }[] = [];
    for (const [outletId, draft] of this.changedOutletDrafts()) {
      overrides.push({
        outletId,
        request: {
          isEnabled: draft.isEnabled,
          isAvailable: draft.isAvailable,
          priceOverride:
            draft.priceOverride === null || draft.priceOverride === undefined
              ? null
              : Number(draft.priceOverride),
          reason: null
        }
      });
    }

    const saved = await this.store.createOrUpdateItem(this.editingItemId(), withoutBlankAmounts(form), overrides);
    if (!saved) {
      this.formErrorMessage.set(this.store.errorMessage());
      return;
    }
    this.closeItemDrawer();
    if (addAnother) this.openNewItemDrawer(form.categoryId);
  }

  askStockChange(item: MenuItem): void {
    if (!this.store.canChangeStock()) {
      return;
    }
    if (this.store.isSoldOutEverywhere(item)) {
      this.store.successMessage.set(null);
      this.store.errorMessage.set(
        `${item.name} is sold out at every outlet, so it cannot be restored here. The owner can restore it from All outlets.`
      );
      return;
    }
    this.stockReason = '';
    this.stockUntil = null;
    this.stockChange.set({ item, restore: !this.store.effectiveAvailability(item) });
  }

  async saveStockChange(): Promise<void> {
    const change = this.stockChange();
    if (!change) return;
    this.stockChange.set(null);
    await this.store.toggleStock(change.item, this.stockReason.trim() || null, change.restore ? null : this.stockUntil);
  }

  /** Closes a dish's More menu once something in it is chosen. */
  closeMore(event: Event): void {
    if ((event.target as HTMLElement).closest('button')) (event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open');
  }

  startKitchenFix(outlet: { outletId: string; name: string }): void {
    this.kitchenFixStation = this.stationsAt(outlet.outletId)[0]?.id ?? '';
    this.kitchenFixName = '';
    this.kitchenFix.set({ outletId: outlet.outletId, name: outlet.name });
  }

  /** Stations that can cook at an outlet: its own and the shared ones. */
  stationsAt(outletId: string): KitchenStation[] {
    return this.store.stations().filter((station) => station.isActive && (station.outletId === null || station.outletId === outletId));
  }

  async saveKitchenFix(): Promise<void> {
    const fix = this.kitchenFix();
    const name = this.kitchenFixName.trim();
    if (!fix || (!this.kitchenFixStation && !name)) return;
    this.kitchenFix.set(null);
    await this.store.setKitchenForOutlet(fix.outletId, this.kitchenFixStation ? { id: this.kitchenFixStation } : { name });
  }

  isSelected(item: MenuItem): boolean {
    return this.selectedIds().has(item.id);
  }

  toggleSelected(item: MenuItem): void {
    const ids = new Set(this.selectedIds());
    if (!ids.delete(item.id)) ids.add(item.id);
    this.selectedIds.set(ids);
  }

  selectAll(selected: boolean): void {
    this.selectedIds.set(new Set(selected ? this.store.filteredItems().map((item) => item.id) : []));
  }

  openBulkEdit(): void {
    this.store.successMessage.set(null);
    this.bulkEditing.set(this.selectedDishes());
  }

  async finishBulkEdit(message: string): Promise<void> {
    this.bulkEditing.set([]);
    this.selectAll(false);
    await this.store.loadAll();
    this.store.successMessage.set(message);
  }

  /** A dish already on the menu with the same name in the same category. */
  sameNameWarning(form: DishForm): string | null {
    const name = form.name.trim().toLowerCase();
    const twin = this.store.items().find((item) =>
      item.id !== this.editingItemId() && !item.archivedAt && item.categoryId === form.categoryId && item.name.trim().toLowerCase() === name
    );
    return twin ? `${twin.name} is already in ${twin.categoryName}. Staff may pick the wrong one.` : null;
  }

  async openAvailabilityLogs(item: MenuItem): Promise<void> {
    this.logsPanelItem.set(item);
    await this.store.loadAvailabilityLogs(item.id);
  }

  async toggleItemArchive(item: MenuItem): Promise<void> {
    await this.store.setItemArchived(item.id, !item.archivedAt);
  }

  async deleteItem(item: MenuItem): Promise<void> {
    if (!(await this.confirmDialog.ask({ title: `Delete '${item.name}'?`, message: 'This cannot be undone. Archive the item instead to keep its history.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    await this.store.deleteItem(item.id);
  }

  openCategoryDrawer(): void {
    if (!this.store.canManageMenu()) return;
    this.resetCategoryForm();
    this.categoryDrawerOpen.set(true);
  }

  closeCategoryDrawer(): void {
    this.categoryDrawerOpen.set(false);
    this.resetCategoryForm();
  }

  editCategory(cat: MenuCategory): void {
    this.editingCategoryId.set(cat.id);
    this.categoryForm = {
      name: cat.name,
      slug: cat.slug,
      description: cat.description ?? '',
      sortOrder: cat.sortOrder,
      isActive: cat.isActive
    };
    this.categoryTax = cat.defaultTaxCategory ?? '';
    this.categoryPrep = cat.defaultPrepMinutes ?? null;
    this.categoryKitchens = Object.fromEntries((cat.kitchens ?? []).map((kitchen) => [kitchen.outletId, kitchen.stationId]));
  }

  resetCategoryForm(): void {
    this.editingCategoryId.set(null);
    this.categoryForm = { name: '', slug: '', description: '', sortOrder: 0, isActive: true };
    this.categoryTax = '';
    this.categoryPrep = null;
    this.categoryKitchens = {};
  }

  async saveCategory(): Promise<void> {
    const ok = await this.store.saveCategory(this.editingCategoryId(), {
      ...this.categoryForm,
      sortOrder: this.editingCategoryId() ? this.categoryForm.sortOrder : this.nextCategoryPosition(),
      defaults: {
        taxCategory: this.categoryTax || null,
        prepMinutes: isAmount(this.categoryPrep) ? this.categoryPrep : null,
        kitchens: Object.entries(this.categoryKitchens).filter(([, stationId]) => stationId)
          .map(([outletId, stationId]): CategoryKitchen => ({ outletId, stationId }))
      }
    });
    if (ok) {
      this.resetCategoryForm();
    }
  }

  async moveCategory(index: number, delta: -1 | 1): Promise<void> {
    const list = [...this.store.categories()];
    const target = index + delta;
    if (target < 0 || target >= list.length) {
      return;
    }
    [list[index], list[target]] = [list[target], list[index]];
    await this.store.reorderCategories(
      list.map((cat, idx) => ({ categoryId: cat.id, sortOrder: idx }))
    );
  }

  async toggleCategoryArchive(cat: MenuCategory): Promise<void> {
    await this.store.setCategoryArchived(cat.id, !cat.archivedAt);
  }

  kitchenNames(cat: MenuCategory): string {
    return (cat.kitchens ?? []).map((kitchen) => `${this.store.stations().find((station) => station.id === kitchen.stationId)?.name ?? 'Kitchen'} at ${this.outletNameById(kitchen.outletId)}`).join(', ');
  }

  async finishCategoryMove(): Promise<void> {
    const move = this.categoryMove();
    if (!move || !this.categoryMoveTo) return;
    this.categoryMove.set(null);
    await this.store.moveDishesAndDeleteCategory(move.category.id, this.categoryMoveTo);
  }

  async deleteCategory(cat: MenuCategory): Promise<void> {
    const dishes = this.store.items().filter((item) => item.categoryId === cat.id && !item.archivedAt).length;
    if (dishes > 0) {
      this.categoryMoveTo = '';
      this.categoryMove.set({ category: cat, dishes });
      return;
    }
    if (!(await this.confirmDialog.ask({ title: `Delete category '${cat.name}'?`, confirmLabel: 'Delete', tone: 'danger' }))) return;
    await this.store.deleteCategory(cat.id);
  }

  openOutletsDrawer(): void {
    if (!this.store.canManageMenu()) return;
    this.outletsDrawerOpen.set(true);
  }

  editStation(station: KitchenStation): void {
    this.editingStationId.set(station.id);
    this.stationForm = {
      name: station.name,
      outletId: station.outletId,
      sortOrder: station.sortOrder,
      isActive: station.isActive
    };
  }

  async saveStation(): Promise<void> {
    if (await this.store.saveStation(this.editingStationId(), this.stationForm)) {
      this.editingStationId.set(null);
      this.stationForm = { name: '', outletId: null, sortOrder: 0, isActive: true };
    }
  }

  async deleteStation(station: KitchenStation): Promise<void> {
    const dishes = this.store.items().filter((item) => item.stationId === station.id && !item.archivedAt);
    const confirmed = await this.confirmDialog.ask({
      title: `Delete station '${station.name}'?`,
      message: dishes.length > 0 ? this.stationInUseMessage(dishes) : undefined,
      confirmLabel: dishes.length > 0 ? 'Delete anyway' : 'Delete',
      tone: 'danger'
    });
    if (!confirmed) return;
    await this.store.deleteStation(station.id, dishes.length > 0);
  }

  private stationInUseMessage(dishes: MenuItem[]): string {
    if (dishes.length === 1) {
      return `${dishes[0].name} uses it. Orders with this dish are refused until you choose another station for it.`;
    }
    const named = dishes.slice(0, 2).map((dish) => dish.name).join(', ');
    const examples = dishes.length > 2 ? `${named} and ${dishes.length - 2} more` : named;
    return `${dishes.length} dishes use it (${examples}). Orders with them are refused until you choose another station for each.`;
  }
}
