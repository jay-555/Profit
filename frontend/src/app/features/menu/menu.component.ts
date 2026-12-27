import { ConfirmService } from '../../shared/ui/confirm.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { DestroyRef } from '@angular/core';
import { PageStateComponent } from '../../shared/ui/page-state.component';
import { DatePipe, DecimalPipe } from '@angular/common';
import {
  Component,
  ElementRef,
  HostListener,
  OnInit,
  ViewChild,
  inject,
  signal,
  ChangeDetectionStrategy
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletEditorComponent } from '../setup/outlet-editor.component';
import { MenuStore } from './menu.store';
import {
  KitchenStation,
  MenuCategory,
  MenuItem,
  UpsertKitchenStationRequest,
  UpsertMenuCategoryRequest,
  UpsertMenuItemRequest,
  UpsertOutletMenuItemRequest
} from './models/menu.models';

interface OutletOverrideDraft {
  isEnabled: boolean;
  isAvailable: boolean;
  priceOverride: number | null;
}

/** A number input that was cleared holds null, whatever its type says. */
function isAmount(value: number | null | undefined): value is number {
  return typeof value === 'number';
}

/** Amounts that may be left blank are saved as 0. */
function withoutBlankAmounts(form: UpsertMenuItemRequest): UpsertMenuItemRequest {
  return {
    ...form,
    costPrice: form.costPrice ?? 0,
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
  imports: [PageStateComponent, FormsModule, DatePipe, DecimalPipe, OutletEditorComponent, RouterLink],
  templateUrl: './menu.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './menu.component.css'
})
export class MenuComponent implements OnInit {
  readonly settingsView = inject(ActivatedRoute).snapshot.data['menuSettings'] === true;
  private readonly confirmDialog = inject(ConfirmService);
  readonly store = inject(MenuStore);
  readonly outletContext = inject(OutletSelectionService);

  constructor() {
    const release=this.outletContext.registerBlocker(()=>!!this.editingItemForm() || this.categoryDrawerOpen() || this.outletsDrawerOpen());
    inject(DestroyRef).onDestroy(release);
  }

  switchMenu(id:string|null) {
    if (!id || id===this.outletContext.selected()?.id) void this.store.setOutlet(id);
    else void this.outletContext.choose(id);
  }
  readonly tenantService = inject(TenantService);
  readonly permissionService = inject(PermissionService);

  @ViewChild('dishNameInput') dishNameInput?: ElementRef<HTMLInputElement>;

  readonly categoryDrawerOpen = signal(false);
  readonly outletsDrawerOpen = signal(false);
  readonly logsPanelItem = signal<MenuItem | null>(null);

  readonly editingItemId = signal<string | null>(null);
  readonly editingItemForm = signal<UpsertMenuItemRequest | null>(null);
  readonly formErrorMessage = signal<string | null>(null);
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

  foodCostPercent(): number {
    const form = this.editingItemForm();
    if (!form || form.basePrice <= 0) {
      return 0;
    }
    return Math.max(0, (Number(form.costPrice || 0) / Number(form.basePrice)) * 100);
  }

  grossMarginAmount(): number {
    const form = this.editingItemForm();
    if (!form) {
      return 0;
    }
    return Number(form.basePrice || 0) - Number(form.costPrice || 0);
  }

  grossMarginPercent(): number {
    const form = this.editingItemForm();
    if (!form || form.basePrice <= 0) {
      return 0;
    }
    return (this.grossMarginAmount() / Number(form.basePrice)) * 100;
  }

  openNewItemDrawer(): void {
    const defaultCategoryId = this.store.activeCategories()[0]?.id ?? '';
    if (!defaultCategoryId) {
      this.store.errorMessage.set('Create at least one active category before adding dishes.');
      this.openCategoryDrawer();
      return;
    }

    this.formErrorMessage.set(null);
    this.editingItemId.set(null);
    this.editingItemForm.set({
      categoryId: defaultCategoryId,
      stationId: this.onlyStationId(),
      name: '',
      shortCode: '',
      description: '',
      imageUrl: null,
      dietaryType: 'veg',
      isBestseller: false,
      isAvailable: true,
      basePrice: 0,
      isOpenPrice: false,
      costPrice: 0,
      prepTimeMinutes: 15,
      taxCategory: 'food',
      variants: [],
      modifierGroups: []
    });

    const drafts: Record<string, OutletOverrideDraft> = {};
    for (const outlet of this.store.outlets()) {
      drafts[outlet.id] = { isEnabled: true, isAvailable: true, priceOverride: null };
    }
    this.outletDrafts.set(drafts);
    this.rememberOpenedItem();
    this.focusDishName();
  }

  openEditItemDrawer(item: MenuItem): void {
    this.formErrorMessage.set(null);
    this.editingItemId.set(item.id);
    this.editingItemForm.set({
      expectedUpdatedAt: item.updatedAt,
      deleteChildIds: [],
      categoryId: item.categoryId,
      stationId: item.stationId,
      name: item.name,
      shortCode: item.shortCode ?? '',
      description: item.description ?? '',
      imageUrl: item.imageUrl,
      dietaryType: item.dietaryType,
      isBestseller: item.isBestseller,
      isAvailable: item.isAvailable,
      basePrice: item.basePrice,
      isOpenPrice: item.isOpenPrice === true,
      costPrice: item.costPrice,
      prepTimeMinutes: item.prepTimeMinutes,
      taxCategory: item.taxCategory,
      variants: item.variants.map((v) => ({
        id: v.id,
        name: v.name,
        price: v.price,
        costPrice: v.costPrice,
        sku: v.sku ?? '',
        sortOrder: v.sortOrder,
        isAvailable: v.isAvailable
      })),
      modifierGroups: item.modifierGroups.map((g) => ({
        id: g.id,
        name: g.name,
        minSelections: g.minSelections,
        maxSelections: g.maxSelections,
        sortOrder: g.sortOrder,
        options: g.options.map((o) => ({
        id: o.id,
          name: o.name,
          price: o.price,
          dietaryType: o.dietaryType,
          isAvailable: o.isAvailable,
          sortOrder: o.sortOrder
        }))
      }))
    });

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

  stationWarning(form: UpsertMenuItemRequest): string | null {
    if (this.stationChoices(form.stationId).length === 0) {
      return 'No kitchen station exists yet. Orders with this dish are refused until you add one in Menu Settings.';
    }
    const station = this.store.stations().find((s) => s.id === form.stationId);
    if (!station) return null;
    if (!station.isActive) {
      return `${station.name} is switched off. Orders with this dish are refused until you choose another station.`;
    }
    const elsewhere = station.outletId ? this.sellingOutletIds().filter((id) => id !== station.outletId) : [];
    return elsewhere.length > 0
      ? `This station is only at ${this.outletNameById(station.outletId)}. Orders with this dish are refused at ${this.outletNames(elsewhere)}.`
      : null;
  }

  taxCategoryChoices(current: string | null | undefined): string[] {
    const names = (this.store.taxCategories() ?? []).map((c) => c.name);
    return [...new Set([...names, 'food', ...(current ? [current] : [])])].sort();
  }

  taxCategoryWarning(form: UpsertMenuItemRequest): string | null {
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
  }

  private focusDishName(): void {
    setTimeout(() => this.dishNameInput?.nativeElement?.focus(), 0);
  }

  addVariantRow(): void {
    const form = this.editingItemForm();
    if (!form) return;
    form.variants.push({
      name: '',
      price: form.basePrice,
      costPrice: form.costPrice,
      sku: '',
      sortOrder: form.variants.length,
      isAvailable: true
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

  validateItemForm(form: UpsertMenuItemRequest): string | null {
    if (!form.name.trim()) {
      return 'Dish name is required.';
    }
    if (!form.categoryId) {
      return 'Category is required.';
    }
    if (!form.stationId && this.stationChoices(null).length > 0) {
      return 'Choose a kitchen station. Orders with this dish are refused without one.';
    }
    if (!isAmount(form.basePrice)) {
      return form.isOpenPrice ? 'Enter a suggested price, or 0 for none.' : 'Enter a base price, such as 320.';
    }
    if (form.basePrice < 0 || form.costPrice < 0) {
      return 'Base price and cost price must be non-negative.';
    }
    if (form.isOpenPrice && form.variants.length > 0) {
      return 'An open price dish cannot have variants. Remove the variants or turn off Open price.';
    }
    if (!isAmount(form.prepTimeMinutes) || form.prepTimeMinutes <= 0) {
      return 'Prep time must be greater than zero.';
    }
    for (const variant of form.variants) {
      if (!variant.name.trim()) {
        return 'Every variant needs a name, such as Half.';
      }
      if (!isAmount(variant.price)) {
        return `Enter a price for the variant '${variant.name}'.`;
      }
    }
    for (const group of form.modifierGroups) {
      if (!group.name.trim()) {
        return 'Every add-on group needs a name, such as Extras.';
      }
      if (!isAmount(group.minSelections) || !isAmount(group.maxSelections) || group.minSelections < 0 || group.maxSelections < 1 || group.maxSelections < group.minSelections) {
        return `Check how many options guests can choose in '${group.name}'. The highest number must be at least 1 and not below the lowest.`;
      }
      if (group.options.some((option) => !option.name.trim())) {
        return `Every option in '${group.name}' needs a name, such as Extra cheese.`;
      }
    }
    return null;
  }

  async saveItem(): Promise<void> {
    const form = this.editingItemForm();
    if (!form) return;

    const validationError = this.validateItemForm(form);
    if (validationError) {
      this.formErrorMessage.set(validationError);
      return;
    }

    this.formErrorMessage.set(null);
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
    if (saved) {
      this.closeItemDrawer();
    } else {
      this.formErrorMessage.set(this.store.errorMessage());
    }
  }

  async quickToggle86(item: MenuItem): Promise<void> {
    if (!this.store.canToggle86()) {
      return;
    }
    if (this.store.isSoldOutEverywhere(item)) {
      this.store.successMessage.set(null);
      this.store.errorMessage.set(
        `${item.name} is 86'd for all outlets, so it cannot be restored here. The owner can restore it from All Outlets.`
      );
      return;
    }
    const nextAvailable = !this.store.effectiveAvailability(item);
    const reason = window.prompt(
      nextAvailable
        ? `Reason to restore '${item.name}' in stock (optional):`
        : `Reason to 86 '${item.name}' (optional):`,
      nextAvailable ? 'Restocked' : 'Out of stock'
    );
    if (reason === null) {
      return;
    }
    await this.store.toggleItem86(item, reason.trim() || null);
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
  }

  resetCategoryForm(): void {
    this.editingCategoryId.set(null);
    this.categoryForm = { name: '', slug: '', description: '', sortOrder: 0, isActive: true };
  }

  async saveCategory(): Promise<void> {
    const ok = await this.store.saveCategory(this.editingCategoryId(), {
      ...this.categoryForm,
      sortOrder: this.categoryForm.sortOrder ?? 0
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

  async deleteCategory(cat: MenuCategory): Promise<void> {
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
