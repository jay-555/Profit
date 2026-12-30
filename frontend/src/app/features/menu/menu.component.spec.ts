import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { TenantSummary } from '../../core/models/tenant.models';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { inputsWithoutHelp } from './input-help.testing';
import { MenuComponent } from './menu.component';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { KitchenStation, MenuItem, MenuTaxCategory, Outlet } from './models/menu.models';

describe('MenuComponent & MenuStore & RBAC', () => {
  const outletA: Outlet = {
    id: 'outlet-1',
    tenantId: 'tenant-1',
    name: 'Indiranagar',
    code: 'IND',
    isActive: true,
    createdAt: '2026-12-05T00:00:00Z',
    updatedAt: '2026-12-05T00:00:00Z'
  };

  const outletB: Outlet = { ...outletA, id: 'outlet-2', name: 'Airport', code: 'AIR' };

  const tandoor: KitchenStation = {
    id: 'station-1',
    tenantId: 'tenant-1',
    outletId: null,
    name: 'Tandoor',
    sortOrder: 0,
    isActive: true,
    createdAt: '2026-12-05T00:00:00Z',
    updatedAt: '2026-12-05T00:00:00Z'
  };

  const vegDish: MenuItem = {
    id: 'item-1',
    tenantId: 'tenant-1',
    categoryId: 'cat-1',
    categoryName: 'Starters',
    stationId: null,
    stationName: null,
    name: 'Paneer Tikka',
    shortCode: 'PTK',
    description: null,
    imageUrl: null,
    dietaryType: 'veg',
    isBestseller: true,
    isAvailable: true,
    basePrice: 320,
    costPrice: 80,
    prepTimeMinutes: 15,
    taxCategory: 'food',
    archivedAt: null,
    createdAt: '2026-12-05T00:00:00Z',
    updatedAt: '2026-12-05T00:00:00Z',
    variants: [],
    modifierGroups: [],
    outletOverrides: [
      {
        id: 'ov-1',
        tenantId: 'tenant-1',
        outletId: 'outlet-1',
        menuItemId: 'item-1',
        isEnabled: true,
        isAvailable: false,
        priceOverride: 390,
        updatedBy: null,
        updatedAt: '2026-12-05T00:00:00Z'
      }
    ]
  };

  const nonVegDish: MenuItem = {
    ...vegDish,
    id: 'item-2',
    categoryId: 'cat-2',
    categoryName: 'Mains',
    name: 'Butter Chicken',
    shortCode: 'BCH',
    dietaryType: 'non_veg',
    basePrice: 450,
    costPrice: 150,
    isAvailable: false,
    outletOverrides: []
  };

  function setup(role: 'owner' | 'admin' | 'staff' | 'viewer', settings = false): {
    fixture: ComponentFixture<MenuComponent>;
    component: MenuComponent;
    api: jasmine.SpyObj<MenuApiService>;
  } {
    const api = jasmine.createSpyObj<MenuApiService>('MenuApiService', [
      'getOutlets',
      'getKitchenStations',
      'getCategories',
      'getMenuItems',
      'reorderCategories',
      'setCategoryArchived',
      'toggleAvailability',
      'toggleOutletAvailability',
      'getAvailabilityLogs',
      'getTaxCategories',
      'getSharedAddonGroups',
      'createMenuItem',
      'updateMenuItem',
      'upsertOutletOverride',
      'deleteKitchenStation',
      'getTimedMenus',
      'uploadPhoto',
      'createCategory',
      'updateCategory'
    ]);
    api.getTaxCategories.and.resolveTo([{ name: 'food', outletsWithoutRule: [] }]);
    api.getSharedAddonGroups.and.resolveTo([]);
    api.getTimedMenus.and.resolveTo([]);
    api.getOutlets.and.resolveTo([outletA]);
    api.getKitchenStations.and.resolveTo([]);
    api.getCategories.and.resolveTo([
      {
        id: 'cat-1',
        tenantId: 'tenant-1',
        name: 'Starters',
        slug: 'starters',
        description: null,
        sortOrder: 0,
        isActive: true,
        archivedAt: null,
        createdAt: '2026-12-05T00:00:00Z',
        updatedAt: '2026-12-05T00:00:00Z'
      },
      {
        id: 'cat-2',
        tenantId: 'tenant-1',
        name: 'Mains',
        slug: 'mains',
        description: null,
        sortOrder: 1,
        isActive: true,
        archivedAt: null,
        createdAt: '2026-12-05T00:00:00Z',
        updatedAt: '2026-12-05T00:00:00Z'
      }
    ]);
    api.getMenuItems.and.resolveTo([vegDish, nonVegDish]);
    api.getAvailabilityLogs.and.resolveTo([]);

    const activeTenant = signal<TenantSummary | null>({
      tenantId: 'tenant-1',
      name: 'Bistro 99',
      slug: 'bistro-99',
      role,
      permissions: [...ROLE_PERMISSIONS[role]]
    });

    TestBed.configureTestingModule({
      imports: [MenuComponent],
      providers: [
        provideRouter([]),
        { provide: OutletSelectionService, useValue: {
          choices: () => [outletA], selected: () => null, loading: () => false,
          blocked: () => false, registerBlocker: () => () => {}, choose: jasmine.createSpy('choose')
        } },
        { provide: MenuApiService, useValue: api },
        {
          provide: TenantService,
          useValue: {
            activeTenant: activeTenant.asReadonly()
          }
        }
      ]
    });

    const fixture = TestBed.createComponent(MenuComponent);
    Object.defineProperty(fixture.componentInstance, 'settingsView', { value: settings });
    return { fixture, component: fixture.componentInstance, api };
  }

  it('grants menu:manage and menu:toggle_availability only to owner and admin', () => {
    expect(ROLE_PERMISSIONS.owner).toContain('menu:manage');
    expect(ROLE_PERMISSIONS.owner).toContain('menu:toggle_availability');
    expect(ROLE_PERMISSIONS.admin).toContain('menu:manage');
    expect(ROLE_PERMISSIONS.admin).toContain('menu:toggle_availability');
    expect(ROLE_PERMISSIONS.staff).toContain('menu:read');
    expect(ROLE_PERMISSIONS.staff).not.toContain('menu:manage');
    expect(ROLE_PERMISSIONS.staff).not.toContain('menu:toggle_availability');
    expect(ROLE_PERMISSIONS.viewer).toContain('menu:read');
    expect(ROLE_PERMISSIONS.viewer).not.toContain('menu:manage');
    expect(ROLE_PERMISSIONS.viewer).not.toContain('menu:toggle_availability');
  });

  it('shows read-only UI and hides edit, category and stock controls for staff', async () => {
    const { fixture } = setup('staff');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Read-Only View');
    expect(text).not.toContain('Add dish');
    expect(text).not.toContain('Open categories');
    expect((fixture.nativeElement as HTMLElement).querySelector('.status-toggle')).toBeNull();
  });

  it('filters by dietary type, sold out, category, search, and outlet price and stock', async () => {
    const { fixture, component } = setup('admin');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.store.totalItemCount()).toBe(2);
    expect(component.store.soldOutCount()).toBe(1);

    component.store.dietaryFilter.set('veg');
    expect(component.store.filteredItems().map((x) => x.id)).toEqual(['item-1']);

    component.store.dietaryFilter.set('all');
    component.store.onlySoldOut.set(true);
    expect(component.store.filteredItems().map((x) => x.id)).toEqual(['item-2']);

    component.store.onlySoldOut.set(false);
    component.store.searchQuery.set('bch');
    expect(component.store.filteredItems().map((x) => x.id)).toEqual(['item-2']);

    component.store.searchQuery.set('');
    await component.store.setOutlet('outlet-1');
    expect(component.store.effectivePrice(vegDish)).toBe(390);
    expect(component.store.effectiveAvailability(vegDish)).toBeFalse();
    expect(component.store.soldOutCount()).toBe(2);
  });

  async function open(options: { stations?: KitchenStation[]; outlets?: Outlet[]; items?: MenuItem[]; tax?: MenuTaxCategory[] } = {}) {
    const context = setup('owner');
    if (options.stations) context.api.getKitchenStations.and.resolveTo(options.stations);
    if (options.outlets) context.api.getOutlets.and.resolveTo(options.outlets);
    if (options.items) context.api.getMenuItems.and.resolveTo(options.items);
    if (options.tax) context.api.getTaxCategories.and.resolveTo(options.tax);
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.resolveTo(false);
    context.fixture.detectChanges();
    await context.fixture.whenStable();
    context.fixture.detectChanges();
    const text = () => (context.fixture.nativeElement as HTMLElement).textContent ?? '';
    return { ...context, ask, text };
  }

  it('shows a dish sold out for all outlets as sold out at an outlet and does not offer to restore it there', async () => {
    const soldOut: MenuItem = {
      ...vegDish,
      isAvailable: false,
      outletOverrides: [{ ...vegDish.outletOverrides[0], isAvailable: true }]
    };
    const { component, api } = await open({ items: [soldOut] });
    await component.store.setOutlet('outlet-1');
    expect(component.store.effectiveAvailability(soldOut)).toBeFalse();

    component.askStockChange(soldOut);
    expect(component.store.errorMessage()).toContain('sold out at every outlet');
    expect(component.stockChange()).toBeNull();
    expect(api.toggleOutletAvailability).not.toHaveBeenCalled();
  });

  it('asks before closing a dish form with changes and keeps the form when the answer is no', async () => {
    const { component, ask } = await open();
    component.openNewItemDrawer();
    component.editingItemForm()!.name = 'Masala Dosa';

    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    component.onEscapeKey(escape);
    await Promise.resolve();
    expect(escape.defaultPrevented).toBeTrue();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(component.editingItemForm()!.name).toBe('Masala Dosa');

    ask.and.resolveTo(true);
    await component.requestCloseItemDrawer();
    expect(component.editingItemForm()).toBeNull();
  });

  it('asks before closing when only an outlet price changed, and closes an untouched form at once', async () => {
    const { component, ask } = await open();
    component.openEditItemDrawer(vegDish);
    await component.requestCloseItemDrawer();
    expect(ask).not.toHaveBeenCalled();
    expect(component.editingItemForm()).toBeNull();

    component.openEditItemDrawer(vegDish);
    component.outletDrafts()['outlet-1'].priceOverride = 400;
    await component.requestCloseItemDrawer();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(component.editingItemForm()).not.toBeNull();
  });

  it('leaves the open question alone when Escape is pressed again', async () => {
    const { component, ask } = await open();
    component.openNewItemDrawer();
    component.editingItemForm()!.name = 'Masala Dosa';
    ask.and.callThrough();
    component.onEscapeKey();
    component.onEscapeKey();
    expect(ask).toHaveBeenCalledTimes(1);
    TestBed.inject(ConfirmService).settle(false);
  });

  it('requires a kitchen station and picks the only one for a new dish', async () => {
    const bar: KitchenStation = { ...tandoor, id: 'station-2', name: 'Bar' };
    const { component, api } = await open({ stations: [tandoor, bar] });
    component.openNewItemDrawer();
    const form = component.editingItemForm()!;
    expect(form.stationId).toBeNull();
    form.name = 'Masala Dosa';
    await component.saveItem();
    expect(component.problemsIn('kitchen')[0]).toContain('Choose a kitchen station');
    expect(api.createMenuItem).not.toHaveBeenCalled();

    component.closeItemDrawer();
    component.store.stations.set([tandoor, { ...bar, isActive: false }]);
    component.openNewItemDrawer();
    expect(component.editingItemForm()!.stationId).toBe('station-1');
  });

  it('warns about a missing station or one at another outlet', async () => {
    const { component, text } = await open({ outlets: [outletA, outletB] });
    expect(text()).toContain('No kitchen at Indiranagar, Airport');
    component.openNewItemDrawer();
    const form = component.editingItemForm()!;
    expect(component.validateItemForm({ ...form, name: 'Tea', categoryId: 'cat-1', dietaryType: 'veg', basePrice: 20 })).toBeNull();
    expect(component.stationWarning(form)).toContain('No kitchen station exists yet');

    component.store.stations.set([{ ...tandoor, outletId: 'outlet-1' }]);
    form.stationId = 'station-1';
    expect(component.stationWarning(form)).toContain('refused at Airport');
    component.outletDrafts()['outlet-2'].isEnabled = false;
    expect(component.stationWarning(form)).toBeNull();
  });

  it('names the dishes that use a station before deleting it', async () => {
    const atTandoor = (id: string, name: string): MenuItem => ({ ...vegDish, id, name, stationId: 'station-1' });
    const { component, api, ask } = await open({
      stations: [tandoor],
      items: [atTandoor('1', 'Naan'), atTandoor('2', 'Roti'), atTandoor('3', 'Kebab')]
    });
    api.deleteKitchenStation.and.resolveTo();
    await component.deleteStation(tandoor);
    expect(ask.calls.mostRecent().args[0].message).toContain('3 dishes use it (Naan, Roti and 1 more)');
    expect(api.deleteKitchenStation).not.toHaveBeenCalled();

    ask.and.resolveTo(true);
    await component.deleteStation(tandoor);
    expect(api.deleteKitchenStation).toHaveBeenCalledOnceWith('station-1', true);
  });

  it('offers known tax categories and names the outlets that cannot bill the chosen one', async () => {
    const { component, fixture, text } = await open({
      outlets: [outletA, outletB],
      items: [{ ...vegDish, taxCategory: 'alcohol' }],
      tax: [{ name: 'alcohol', outletsWithoutRule: ['outlet-1', 'outlet-2'] }, { name: 'food', outletsWithoutRule: ['outlet-2'] }]
    });
    expect(text()).toContain('No tax rule');
    component.openNewItemDrawer();
    fixture.detectChanges();
    const options = [...(fixture.nativeElement as HTMLElement).querySelectorAll('select[name="itemTax"] option')];
    expect(options.map((o) => o.textContent)).toEqual(['alcohol', 'food']);

    const form = component.editingItemForm()!;
    expect(component.taxCategoryWarning(form)).toContain('at Airport.');
    component.outletDrafts()['outlet-2'].isEnabled = false;
    expect(component.taxCategoryWarning(form)).toBeNull();
    form.taxCategory = 'alcohol';
    expect(component.taxCategoryWarning(form)).toContain('at Indiranagar.');
  });

  it('keeps the menu usable without tax warnings when the tax categories cannot be loaded', async () => {
    const { api, component, text } = await open();
    api.getTaxCategories.and.rejectWith(new Error('offline'));
    await component.store.loadAll();
    expect(component.store.loadError()).toBeNull();
    expect(text()).not.toContain('No tax rule');
    expect(component.taxCategoryChoices('food')).toEqual(['food']);
  });

  it('saves only the outlet settings that were changed', async () => {
    const { component, api } = await open({ outlets: [outletA, outletB], stations: [tandoor] });
    api.updateMenuItem.and.resolveTo(vegDish);
    api.upsertOutletOverride.and.resolveTo(vegDish.outletOverrides[0]);
    component.openEditItemDrawer({ ...vegDish, stationId: 'station-1' });
    component.outletDrafts()['outlet-2'].priceOverride = 410;
    await component.saveItem();
    expect(api.upsertOutletOverride).toHaveBeenCalledOnceWith('item-1', 'outlet-2', {
      isEnabled: true, isAvailable: true, priceOverride: 410, reason: null
    });

    // One outlet's view does not load the others' settings, so it must not show or save them.
    await component.store.setOutlet('outlet-1');
    component.openEditItemDrawer(vegDish);
    expect(Object.keys(component.outletDrafts())).toEqual(['outlet-1']);
  });

  it('labels and explains every input on the menu, dish form and settings', async () => {
    const { component, fixture } = await open({ stations: [tandoor], outlets: [outletA, outletB] });
    const root = fixture.nativeElement as HTMLElement;
    component.openNewItemDrawer();
    component.addVariantRow();
    component.addModifierGroup();
    component.addModifierOption(0);
    component.addComboItem();
    component.openCategoryDrawer();
    component.openOutletsDrawer();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    for (const name of ['itemName', 'catName', 'stationName', 'outletName']) {
      expect(root.querySelector(`[name="${name}"]`)).withContext(name).not.toBeNull();
    }
    expect(root.querySelectorAll('input, select').length).toBeGreaterThan(30);
    expect(inputsWithoutHelp(root)).toEqual([]);
  });

  it('says in plain words which amount or name is missing', async () => {
    const { component } = await open();
    component.openEditItemDrawer(vegDish);
    const form = component.editingItemForm()!;
    const cleared = null as unknown as number;
    const variant = { name: 'Half', price: 100, costPrice: 0, sortOrder: 0, isAvailable: true };
    const option = { name: 'Butter', price: 10, dietaryType: 'veg' as const, isAvailable: true, sortOrder: 0 };
    const group = { name: 'Extras', minSelections: 0, maxSelections: 1, sortOrder: 0, options: [option] };
    expect(component.validateItemForm(form)).toBeNull();
    expect(component.validateItemForm({ ...form, basePrice: cleared })).toBe('Enter a price above 0, or add sizes.');
    expect(component.validateItemForm({ ...form, variants: [{ ...variant, name: ' ' }] })).toContain('size needs a name');
    expect(component.validateItemForm({ ...form, variants: [{ ...variant, price: cleared }] })).toContain("price for the size 'Half'");
    expect(component.validateItemForm({ ...form, modifierGroups: [{ ...group, name: '' }] })).toContain('add-on group needs a name');
    expect(component.validateItemForm({ ...form, modifierGroups: [{ ...group, maxSelections: cleared }] })).toContain("choose in 'Extras'");
    expect(component.validateItemForm({ ...form, modifierGroups: [{ ...group, options: [{ ...option, name: '' }] }] })).toContain("option in 'Extras'");
  });

  it('saves a combo and says what its dishes cost one by one', async () => {
    const curry: MenuItem = { ...vegDish, id: 'curry', name: 'Curry', variants: [
      { id: 'half', tenantId: 'tenant-1', menuItemId: 'curry', name: 'Half', price: 120, costPrice: 0, sku: null, sortOrder: 0, isAvailable: true }
    ] };
    const { component, api, fixture, text } = await open({ items: [nonVegDish, curry, vegDish] });
    api.updateMenuItem.and.resolveTo(vegDish);
    component.openEditItemDrawer({ ...vegDish, basePrice: 500 });
    const form = component.editingItemForm()!;
    component.addComboItem();
    expect(component.validateItemForm(form)).toContain('Choose each dish in the combo');
    // The dish itself is not offered as one of its own parts.
    expect(component.comboChoices().map((dish) => dish.name)).toEqual(['Butter Chicken', 'Curry']);
    component.chooseComboDish(form.comboItems![0], 'curry');
    expect(component.validateItemForm(form)).toBe('Choose a size of Curry for the combo.');
    form.comboItems![0].variantId = 'half';
    component.addComboItem();
    component.chooseComboDish(form.comboItems![1], 'item-2');
    expect(component.comboSaving(form)).toBe('Bought one by one these cost ₹570. Guests save ₹70.');
    expect(component.validateItemForm({ ...form, isOpenPrice: true })).toContain('Set its price.');
    expect(component.validateItemForm({ ...form, comboItems: [form.comboItems![1], form.comboItems![1]] })).toContain('twice');
    await component.saveItem();
    expect(api.updateMenuItem.calls.mostRecent().args[1].comboItems).toEqual([
      { menuItemId: 'curry', variantId: 'half', quantity: 1 }, { menuItemId: 'item-2', variantId: null, quantity: 1 }
    ]);

    // Butter Chicken is sold out, so a combo with it says so in the list.
    component.store.items.set([nonVegDish, { ...vegDish, comboItems: [{ menuItemId: 'item-2', itemName: 'Butter Chicken', variantId: null, variantName: null, quantity: 1 }] }]);
    fixture.detectChanges();
    expect(text()).toContain('Butter Chicken sold out');
  });

  it('adds a shared add-on group to a dish and can turn it into the dish\'s own', async () => {
    const { component, api, fixture, text } = await open();
    api.getSharedAddonGroups.and.resolveTo([{
      id: 'shared-1', name: 'Dips', minSelections: 0, maxSelections: 1, dishIds: [],
      options: [{ id: 'mint', name: 'Mint', price: 10, dietaryType: 'veg', isAvailable: true, sortOrder: 0 }]
    }]);
    await component.store.loadAll();
    api.updateMenuItem.and.resolveTo(vegDish);
    component.openEditItemDrawer(vegDish);
    const form = component.editingItemForm()!;
    component.addSharedGroup('shared-1');
    fixture.detectChanges();
    expect(text()).toContain('Mint +₹10');
    expect(component.sharedGroupChoices(form)).toEqual([]);
    expect(component.validateItemForm(form)).toBeNull();
    await component.saveItem();
    expect(api.updateMenuItem.calls.mostRecent().args[1].modifierGroups[0].sharedGroupId).toBe('shared-1');

    component.openEditItemDrawer(vegDish);
    component.addSharedGroup('shared-1');
    const group = component.editingItemForm()!.modifierGroups[0];
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    [...root.querySelectorAll('button')].find((button) => button.textContent!.includes('Change for this dish only'))!.click();
    fixture.detectChanges();
    expect(group.sharedGroupId).toBeNull();
    expect(root.querySelector('input[placeholder="e.g. Extras"]')).not.toBeNull();
  });

  it('checks the HSN code and sends blank packing as none', async () => {
    const { component, api } = await open();
    api.updateMenuItem.and.resolveTo(vegDish);
    component.openEditItemDrawer(vegDish);
    const form = component.editingItemForm()!;
    form.hsnCode = '99633';
    expect(component.validateItemForm(form)).toBe('An HSN code has 4, 6 or 8 digits, such as 996331.');
    form.hsnCode = '9963 31';
    form.packingCharge = null as unknown as number;
    await component.saveItem();
    expect(api.updateMenuItem.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ hsnCode: '996331', packingCharge: 0, comboItems: [] }));
  });

  it('asks for a reason in the app before marking a dish sold out', async () => {
    const { component, api, fixture, text } = await open({ items: [vegDish] });
    api.toggleAvailability.and.resolveTo(vegDish);
    component.askStockChange(vegDish);
    fixture.detectChanges();
    expect(text()).toContain('Mark Paneer Tikka as sold out?');
    expect(text()).toContain('every outlet');
    expect(inputsWithoutHelp(fixture.nativeElement)).toEqual([]);
    expect(api.toggleAvailability).not.toHaveBeenCalled();

    component.stockReason = ' Paneer finished ';
    await component.saveStockChange();
    expect(api.toggleAvailability).toHaveBeenCalledOnceWith('item-1', { isAvailable: false, outletId: null, reason: 'Paneer finished' });
    expect(component.stockChange()).toBeNull();
  });

  const halfAndFull = [
    { id: 'v1', tenantId: 'tenant-1', menuItemId: 'item-1', name: 'Half', price: 150, costPrice: 40, sku: null, sortOrder: 0, isAvailable: true },
    { id: 'v2', tenantId: 'tenant-1', menuItemId: 'item-1', name: 'Full', price: 280, costPrice: 80, sku: null, sortOrder: 1, isAvailable: true }
  ];

  it('shows the lowest variant price and hides the outlet price that would be ignored', async () => {
    const sized: MenuItem = { ...vegDish, variants: halfAndFull };
    const { component, fixture, text } = await open({ items: [sized], outlets: [outletA, outletB] });
    expect(text()).toContain('from 150.00');
    await component.store.setOutlet('outlet-1');
    expect(component.store.effectivePrice(sized)).toBe(150);
    expect(component.store.hasPriceOverride(sized)).toBeFalse();

    component.openEditItemDrawer(sized);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[aria-label="Dine-in price at Indiranagar"]')).toBeNull();
    expect(text()).toContain('Menu Settings, under Prices');
  });

  it('refuses an add-on group that asks for more choices than it has, and prices that are too large', async () => {
    const { component } = await open();
    component.openEditItemDrawer(vegDish);
    const form = component.editingItemForm()!;
    const option = { name: 'Mint', price: 0, dietaryType: 'veg' as const, isAvailable: true, sortOrder: 0 };
    const group = { name: 'Dips', minSelections: 2, maxSelections: 2, sortOrder: 0, options: [option] };
    expect(component.validateItemForm({ ...form, modifierGroups: [group] })).toContain("at least 2 in 'Dips', but it has 1 option");
    expect(component.validateItemForm({ ...form, modifierGroups: [{ ...group, options: [option, option] }] })).toBeNull();
    expect(component.validateItemForm({ ...form, basePrice: 1e12 })).toContain('too large');
    expect(component.validateItemForm({ ...form, name: 'x'.repeat(201) })).toContain('200 characters');
    component.outletDrafts()['outlet-1'].priceOverride = 1e12;
    expect(component.validateItemForm(form)).toContain('too large');
  });

  it('warns about a dish with the same name in the same category', async () => {
    const { component } = await open({ items: [vegDish] });
    component.openNewItemDrawer();
    const form = component.editingItemForm()!;
    form.categoryId = 'cat-1';
    expect(component.sameNameWarning({ ...form, name: ' paneer tikka ' })).toContain('already in Starters');
    expect(component.sameNameWarning({ ...form, name: 'Paneer Tikka', categoryId: 'cat-2' })).toBeNull();
    component.openEditItemDrawer(vegDish);
    expect(component.sameNameWarning(component.editingItemForm()!)).toBeNull();
  });

  it('duplicates a dish as a new one with its variants, add-ons and outlet prices', async () => {
    const option = { id: 'o1', tenantId: 'tenant-1', modifierGroupId: 'g1', name: 'Butter', price: 20, dietaryType: 'veg' as const, isAvailable: true, sortOrder: 0 };
    const original: MenuItem = {
      ...vegDish,
      variants: halfAndFull,
      modifierGroups: [{ id: 'g1', tenantId: 'tenant-1', menuItemId: 'item-1', name: 'Extras', minSelections: 0, maxSelections: 1, sortOrder: 0, options: [option] }]
    };
    const { component, api } = await open({ items: [original], outlets: [outletA, outletB] });
    api.createMenuItem.and.resolveTo({ ...original, id: 'item-9' });
    api.upsertOutletOverride.and.resolveTo(original.outletOverrides[0]);
    component.openDuplicateDrawer(original);
    component.editingItemForm()!.stationId = 'station-1';
    await component.saveItem();

    const request = api.createMenuItem.calls.mostRecent().args[0];
    expect(request.name).toBe('Paneer Tikka (copy)');
    expect(request.shortCode).toBe('');
    expect(request.variants.map((v) => [v.id, v.name, v.price])).toEqual([[undefined, 'Half', 150], [undefined, 'Full', 280]]);
    expect(request.modifierGroups[0].id).toBeUndefined();
    expect(request.modifierGroups[0].options[0]).toEqual(jasmine.objectContaining({ id: undefined, name: 'Butter', price: 20 }));
    expect(api.updateMenuItem).not.toHaveBeenCalled();
    // The copy starts in stock, and only the outlet that differs from a new dish is saved.
    expect(api.upsertOutletOverride).toHaveBeenCalledOnceWith('item-9', 'outlet-1',
      { isEnabled: true, isAvailable: true, priceOverride: 390, reason: null });
  });

  it('selects only the dishes on screen for a bulk edit', async () => {
    const archived: MenuItem = { ...vegDish, id: 'item-3', name: 'Old Dish', archivedAt: '2026-12-06T00:00:00Z' };
    const { component, fixture, text } = await open({ items: [vegDish, nonVegDish, archived] });
    component.selectAll(true);
    expect(component.selectedDishes().map((dish) => dish.id)).toEqual(['item-1', 'item-2']);
    component.store.searchQuery.set('butter');
    expect(component.selectedDishes().map((dish) => dish.id)).toEqual(['item-2']);
    fixture.detectChanges();
    expect(text()).toContain('1 selected');
    component.store.searchQuery.set('');
    await component.finishBulkEdit('2 dishes updated.');
    expect(component.selectedDishes()).toEqual([]);
    expect(component.store.successMessage()).toBe('2 dishes updated.');
  });

  it('saves optional amounts left blank as 0', async () => {
    const { component, api } = await open();
    api.updateMenuItem.and.resolveTo(vegDish);
    component.openEditItemDrawer(vegDish);
    component.editingItemForm()!.costPrice = null as unknown as number;
    await component.saveItem();
    expect(api.updateMenuItem.calls.mostRecent().args[1].costPrice).toBe(0);
  });

  it('validates Item Editor drawer inputs, computes food cost %, and closes on Escape', async () => {
    const { fixture, component } = setup('admin');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    component.openEditItemDrawer(vegDish);
    expect(component.foodCost(component.editingItemForm()!)!.percent).toBeCloseTo(25, 1);
    expect(component.foodCost(component.editingItemForm()!)!.margin).toBe(240);

    const form = component.editingItemForm()!;
    form.name = ' ';
    await component.saveItem();
    expect(component.problemsIn('name')).toEqual(['Enter the dish name.']);

    form.name = 'Paneer Tikka';
    form.prepTimeMinutes = 0;
    await component.saveItem();
    expect(component.problemsIn('kitchen')[0]).toContain('Prep time');

    form.prepTimeMinutes = vegDish.prepTimeMinutes;
    component.onEscapeKey();
    expect(component.editingItemForm()).toBeNull();
  });
  it('shows configuration actions instead of the dish catalog in settings', async () => {
    const { fixture, component } = setup('admin', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Menu Settings');
    expect(fixture.nativeElement.textContent).toContain('Open categories');
    expect(fixture.nativeElement.textContent).not.toContain('Paneer Tikka');
    component.openCategoryDrawer();
    expect(component.categoryDrawerOpen()).toBeTrue();
  });

  it('does not expose configuration actions to staff', async () => {
    const { fixture, component } = setup('staff', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Open categories');
    component.openCategoryDrawer();
    component.openOutletsDrawer();
    expect(component.categoryDrawerOpen()).toBeFalse();
    expect(component.outletsDrawerOpen()).toBeFalse();
  });

  it('links the catalog to settings for administrators', async () => {
    const { fixture } = setup('admin');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a[href="/menu/settings"]')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Paneer Tikka');
  });

  it('shows every problem beside its field at once and saves nothing', async () => {
    const { component, api, fixture, text } = await open({ stations: [tandoor] });
    component.openNewItemDrawer();
    component.addSizes(['Half', 'Full']);
    await component.saveItem();
    fixture.detectChanges();
    // Neither a category nor a diet is chosen for the person.
    expect(component.formProblems().map((problem) => problem.part)).toEqual(['name', 'category', 'diet', 'sizes', 'sizes']);
    expect(text()).toContain('5 things to fix');
    expect(text()).toContain('Choose Veg, Non-veg, Egg or Vegan.');
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLDetailsElement>('[data-part="sizes"]')!.open).toBeTrue();
    expect(api.createMenuItem).not.toHaveBeenCalled();

    // A message goes as soon as its field is right; the others stay.
    component.editingItemForm()!.name = 'Biryani';
    component.recheck();
    expect(component.formProblems().map((problem) => problem.part)).toEqual(['category', 'diet', 'sizes', 'sizes']);
  });

  it('adds a category from the dish form and saves several dishes in a row', async () => {
    const { component, api } = await open({ stations: [tandoor] });
    const soups = { ...component.store.categories()[0], id: 'cat-9', name: 'Soups', slug: 'soups' };
    api.createCategory.and.callFake(async () => {
      api.getCategories.and.resolveTo([...component.store.categories(), soups]);
      return soups;
    });
    api.createMenuItem.and.resolveTo(vegDish);
    component.openNewItemDrawer();
    component.chooseCategory('new');
    component.newCategoryName.set(' Soups ');
    await component.addCategoryHere();
    const form = component.editingItemForm()!;
    expect(form.categoryId).toBe('cat-9');
    Object.assign(form, { name: 'Tomato Soup', dietaryType: 'veg', basePrice: 120 });
    await component.saveItem(true);
    expect(api.createMenuItem.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ name: 'Tomato Soup', categoryId: 'cat-9', basePrice: 120 }));
    expect(component.editingItemForm()).toEqual(jasmine.objectContaining({ name: '', categoryId: 'cat-9', dietaryType: '' }));
  });

  it('starts a new dish with what its category sets, and needs no station when the category has a kitchen', async () => {
    const bar: KitchenStation = { ...tandoor, id: 'station-2', name: 'Bar' };
    const { component } = await open({ stations: [tandoor, bar] });
    component.store.categories.update((all) => all.map((category) => category.id === 'cat-1'
      ? { ...category, defaultTaxCategory: 'alcohol', defaultPrepMinutes: 3, kitchens: [{ outletId: 'outlet-1', stationId: 'station-2' }] } : category));
    component.openNewItemDrawer();
    component.chooseCategory('cat-1');
    const form = component.editingItemForm()!;
    expect([form.taxCategory, form.prepTimeMinutes, form.stationId]).toEqual(['alcohol', 3, null]);
    Object.assign(form, { name: 'Beer', dietaryType: 'veg', basePrice: 300 });
    expect(component.validateItemForm(form)).toBeNull();
  });

  it('saves takeaway and delivery prices for the dish and for one outlet', async () => {
    const { component, api, fixture } = await open({ stations: [tandoor], outlets: [outletA, outletB] });
    api.updateMenuItem.and.resolveTo(vegDish);
    component.openEditItemDrawer({ ...vegDish, stationId: 'station-1' });
    fixture.detectChanges();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const type = (name: string, value: string) => {
      const input = root.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    type('takeaway price', '330');
    type('delivery price at Airport', '360');
    await component.saveItem();
    expect(api.updateMenuItem.calls.mostRecent().args[1].orderPrices).toEqual([
      { orderType: 'takeaway', outletId: null, price: 330 }, { orderType: 'delivery', outletId: 'outlet-2', price: 360 }
    ]);
  });

  it('sends when a sold out dish comes back', async () => {
    const { component, api } = await open({ items: [vegDish] });
    api.toggleAvailability.and.resolveTo(vegDish);
    component.askStockChange(vegDish);
    component.stockUntil = 'hour';
    await component.saveStockChange();
    expect(api.toggleAvailability).toHaveBeenCalledOnceWith('item-1', { isAvailable: false, outletId: null, reason: null, until: 'hour' });
  });

  it('warns when a veg combo holds a non-veg dish', async () => {
    const { component } = await open({ items: [vegDish, nonVegDish] });
    component.openEditItemDrawer(vegDish);
    component.addComboItem();
    const form = component.editingItemForm()!;
    component.chooseComboDish(form.comboItems![0], 'item-2');
    expect(component.comboDietWarning(form)).toContain('Butter Chicken');
    form.dietaryType = 'non_veg';
    expect(component.comboDietWarning(form)).toBeNull();
  });

  it('says what is left before an outlet can sell, and settles the kitchen for every category at once', async () => {
    const { component, api, fixture, text } = await open({ stations: [tandoor], tax: [{ name: 'food', outletsWithoutRule: ['outlet-1'] }] });
    expect(text()).toContain('2 things left before Indiranagar can sell');
    expect(text()).toContain('No GST rate for food');
    component.startKitchenFix(component.store.setupLeft()[0]);
    fixture.detectChanges();
    expect(text()).toContain('Kitchen at Indiranagar');
    api.updateCategory.and.callFake(async (id: string) => component.store.categories().find((category) => category.id === id)!);
    await component.saveKitchenFix();
    expect(api.updateCategory.calls.allArgs().map(([id, request]) => [id, request.defaults!.kitchens])).toEqual([
      ['cat-1', [{ outletId: 'outlet-1', stationId: 'station-1' }]], ['cat-2', [{ outletId: 'outlet-1', stationId: 'station-1' }]]
    ]);
  });

  it('starts a new dish with a fixed price, reads the open price setting on edit and refuses it with sizes', async () => {
    const { component, fixture } = setup('owner');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    component.openNewItemDrawer();
    expect(component.editingItemForm()!.isOpenPrice).toBeFalse();
    component.openEditItemDrawer({ ...vegDish, isOpenPrice: true, variants: [] });
    const form = component.editingItemForm()!;
    expect(form.isOpenPrice).toBeTrue();
    expect(component.validateItemForm(form)).toBeNull();
    form.variants.push({ name: 'Half', price: 10, costPrice: 0, sortOrder: 0, isAvailable: true });
    expect(component.validateItemForm(form)).toContain('cannot have sizes');
  });
});
