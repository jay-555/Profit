import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { TenantSummary } from '../../core/models/tenant.models';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { MenuComponent } from './menu.component';
import { MenuItem, Outlet } from './models/menu.models';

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
      'getAvailabilityLogs'
    ]);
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

  it('shows read-only UI and hides edit/category/86 controls for staff', async () => {
    const { fixture } = setup('staff');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Read-Only View');
    expect(text).not.toContain('+ New Dish');
    expect(text).not.toContain('Manage Categories');
    expect(text).not.toContain('Mark 86');
  });

  it('filters by dietary type, 86 List, category, search, and outlet override price/86', async () => {
    const { fixture, component } = setup('admin');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.store.totalItemCount()).toBe(2);
    expect(component.store.soldOutCount()).toBe(1);

    component.store.dietaryFilter.set('veg');
    expect(component.store.filteredItems().map((x) => x.id)).toEqual(['item-1']);

    component.store.dietaryFilter.set('all');
    component.store.only86.set(true);
    expect(component.store.filteredItems().map((x) => x.id)).toEqual(['item-2']);

    component.store.only86.set(false);
    component.store.searchQuery.set('bch');
    expect(component.store.filteredItems().map((x) => x.id)).toEqual(['item-2']);

    component.store.searchQuery.set('');
    await component.store.setOutlet('outlet-1');
    expect(component.store.effectivePrice(vegDish)).toBe(390);
    expect(component.store.effectiveAvailability(vegDish)).toBeFalse();
    expect(component.store.soldOutCount()).toBe(2);
  });

  it('validates Item Editor drawer inputs, computes food cost %, and closes on Escape', async () => {
    const { fixture, component } = setup('admin');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    component.openEditItemDrawer(vegDish);
    expect(component.foodCostPercent()).toBeCloseTo(25, 1);
    expect(component.grossMarginAmount()).toBe(240);

    const form = component.editingItemForm()!;
    form.name = ' ';
    await component.saveItem();
    expect(component.formErrorMessage()).toContain('Dish name is required');

    form.name = 'Paneer Tikka';
    form.prepTimeMinutes = 0;
    await component.saveItem();
    expect(component.formErrorMessage()).toContain('Prep time');

    component.onEscapeKey();
    expect(component.editingItemForm()).toBeNull();
  });
  it('shows configuration actions instead of the dish catalog in settings', async () => {
    const { fixture, component } = setup('admin', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Menu Settings');
    expect(fixture.nativeElement.textContent).toContain('Manage Categories');
    expect(fixture.nativeElement.textContent).not.toContain('Paneer Tikka');
    component.openCategoryDrawer();
    expect(component.categoryDrawerOpen()).toBeTrue();
  });

  it('does not expose configuration actions to staff', async () => {
    const { fixture, component } = setup('staff', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Manage Categories');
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

  it('starts a new dish with a fixed price, reads the open price setting on edit and refuses it with variants', async () => {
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
    expect(component.validateItemForm(form)).toContain('cannot have variants');
  });
});
