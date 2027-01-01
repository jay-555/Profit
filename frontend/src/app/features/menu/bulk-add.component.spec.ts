import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { BulkAddComponent } from './bulk-add.component';
import { inputsWithoutHelp } from './input-help.testing';
import { writeWorkbook } from './menu-workbook';
import { KitchenStation, MenuCategory, MenuItem, Outlet } from './models/menu.models';

describe('BulkAddComponent', () => {
  const stamp = { tenantId: 't1', isActive: true, createdAt: '', updatedAt: '' };
  const outlet: Outlet = { ...stamp, id: 'o1', name: 'Main', code: null };
  const tandoor: KitchenStation = { ...stamp, id: 's1', outletId: null, name: 'Tandoor', sortOrder: 0 };
  const bar: KitchenStation = { ...tandoor, id: 's2', name: 'Bar' };
  const breads = { ...stamp, id: 'c1', name: 'Breads', slug: 'breads', description: null, sortOrder: 0, archivedAt: null } as MenuCategory;
  const roti = {
    ...stamp, id: 'i1', categoryId: 'c1', categoryName: 'Breads', name: 'Roti', shortCode: null, description: null, imageUrl: null, dietaryType: 'veg',
    isBestseller: false, isAvailable: true, basePrice: 20, costPrice: 0, prepTimeMinutes: 15, taxCategory: 'food', stationId: 's1', stationName: 'Tandoor',
    archivedAt: null, updatedAt: 'v1', variants: [], modifierGroups: [], outletOverrides: []
  } as unknown as MenuItem;
  const ROWS = 'Category,Name,Type,Price,Station,Tax category\nBreads,Naan,veg,50,tandoor,\nDrinks,Beer,veg,300,,alcohol';

  async function open(items: MenuItem[] = [], categories: MenuCategory[] = []) {
    const api = jasmine.createSpyObj<MenuApiService>('MenuApiService', [
      'getOutlets', 'getKitchenStations', 'getCategories', 'getMenuItems', 'getTaxCategories', 'getSharedAddonGroups', 'getTimedMenus', 'bulkAddDishes', 'undoBulk'
    ]);
    api.getOutlets.and.resolveTo([outlet]);
    api.getKitchenStations.and.resolveTo([tandoor, bar]);
    api.getCategories.and.resolveTo(categories);
    api.getMenuItems.and.resolveTo(items);
    api.getTaxCategories.and.resolveTo([{ name: 'food', outletsWithoutRule: [] }]);
    api.getSharedAddonGroups.and.resolveTo([]);
    api.getTimedMenus.and.resolveTo([]);
    api.bulkAddDishes.and.callFake(async (dishes, checkOnly) =>
      ({ savedCount: checkOnly ? 0 : dishes.length, newCategories: ['Drinks'], newCategoryIds: checkOnly ? [] : ['c9'], problems: [] }));
    TestBed.configureTestingModule({
      imports: [BulkAddComponent],
      providers: [provideRouter([]), { provide: MenuApiService, useValue: api }, { provide: TenantService, useValue: { activeTenant: () => null } }]
    });
    const fixture = TestBed.createComponent(BulkAddComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const text = () => { fixture.detectChanges(); return root.textContent!.replace(/\s+/g, ' '); };
    const button = (label: RegExp) => { fixture.detectChanges(); return [...root.querySelectorAll('button')].find((each) => label.test(each.textContent!)); };
    return { api, page: fixture.componentInstance, root, text, button };
  }

  it('checks the rows, asks for one kitchen, then adds every dish', async () => {
    const { api, page, text, button } = await open();
    page.editText(ROWS);
    await page.check();
    expect(text()).toContain('1 dish has no kitchen. Which one cooks them?');
    expect(button(/^\s*Save/)!.textContent).toContain('Save 1 ready dish');
    await page.chooseStation('s2');
    expect(api.bulkAddDishes.calls.mostRecent().args[1]).toBeTrue();
    expect(text()).toContain('Ready (2)');
    expect(text()).toContain('New categories: Drinks');
    expect(text()).toContain("No tax rule for 'alcohol' at Main");

    await page.save();
    const [dishes, checkOnly] = api.bulkAddDishes.calls.mostRecent().args;
    expect(checkOnly).toBeFalse();
    expect(dishes.map((d) => [d.row, d.categoryName, d.dish.stationId])).toEqual([[2, 'Breads', 's1'], [3, 'Drinks', 's2']]);
    expect(text()).toContain('2 dishes added.');
    expect(page.text()).toBe('');
  });

  it('labels and explains every input', async () => {
    const { page, root, text } = await open([roti], [breads]);
    page.editText(ROWS + '\nBreads,Roti,veg,25,,\nBreads,Kulcha,,,,');
    await page.check();
    text();
    // The file, the pasted rows, the kitchen question, two answers about dishes that exist, and the two cells to put right.
    expect(root.querySelectorAll('input, select, textarea').length).toBeGreaterThanOrEqual(7);
    expect(inputsWithoutHelp(root.querySelector('section')!)).toEqual([]);
    expect([...root.querySelectorAll('.bulk-cells input, .bulk-cells select, .bulk-question select, .bulk-question input')].every((input) => input.closest('label')?.textContent?.trim())).toBeTrue();
  });

  it('shows the problems found here and by the server together, and saves the good dishes meanwhile', async () => {
    const { api, page, text } = await open();
    api.bulkAddDishes.and.callFake(async (dishes, checkOnly) =>
      ({ savedCount: checkOnly ? 0 : dishes.length, newCategories: [], problems: dishes.filter((d) => d.dish.name === 'Naan').map((d) => ({ row: d.row, message: 'The name is taken.' })) }));
    page.editText('Category,Name,Type,Price,Station\nBreads,Naan,veg,,tandoor\nBreads,Roti,veg,20,tandoor\nBreads,Kulcha,veg,60,Grill');
    await page.check();
    expect(text()).toContain('To fix (2)');
    expect(text()).toContain('Price is missing or 0.');
    expect(text()).toContain('The name is taken.');
    expect(text()).toContain("no active kitchen station named 'Grill'");
    await page.save();
    expect(api.bulkAddDishes.calls.allArgs().filter(([, checkOnly]) => !checkOnly).map(([dishes]) => dishes.map((d) => d.dish.name))).toEqual([['Roti']]);
    expect(page.savedMessage()).toBe('1 dish added. 2 dishes still to fix.');
    expect(page.text()).not.toContain('Roti');
    expect(page.groups().fix.length).toBe(2);
  });

  it('puts a wrong cell right in the list and checks again', async () => {
    const { page } = await open([], [breads]);
    page.editText('Category,Name,Type,Price,Station\nBread,Naan,veg,abc,tandoor');
    await page.check();
    const entry = page.groups().fix[0];
    expect(page.cellsToFix(entry).map((cell) => [cell.column, cell.value])).toEqual([['price', 'abc']]);
    await page.fixCell(entry, 'price', 'Price', ' 55 ');
    expect(page.groups().ready[0].dish.basePrice).toBe(55);
    expect(page.categorySuggestion(page.groups().ready[0])).toBe('Breads');
    await page.useCategory('Bread', 'Breads');
    expect(page.groups().ready[0].categoryName).toBe('Breads');
  });

  it('asks which outlet is meant when two have a kitchen with the same name', async () => {
    const { api, page } = await open();
    const other = { ...outlet, id: 'o2', name: 'Airport' };
    api.getOutlets.and.resolveTo([outlet, other]);
    api.getKitchenStations.and.resolveTo([{ ...tandoor, id: 'k1', outletId: 'o1' }, { ...tandoor, id: 'k2', outletId: 'o2' }]);
    await page.store.loadAll();
    page.editText('Category,Name,Type,Price,Station\nBreads,Naan,veg,50,Tandoor\nBreads,Roti,veg,20,Tandoor (Airport)');
    await page.check();
    expect(page.checked()!.dishes.map((d) => [d.needsStation, d.problems, d.dish.stationId])).toEqual([[true, [], null], [false, [], 'k2']]);
    await page.chooseStation('k1');
    expect(page.groups().ready.map((d) => d.dish.stationId)).toEqual(['k1', 'k2']);
  });

  it('leaves dishes that exist alone until told to update them, then can take the import back', async () => {
    const { api, page, text } = await open([roti], [breads]);
    page.editText('Category,Name,Type,Price\nBreads,Roti,veg,25\nBreads,Naan,veg,50');
    await page.chooseStation('s1');
    await page.check();
    expect([page.groups().ready.length, page.groups().existing.length]).toEqual([1, 1]);
    page.chooseExisting('update');
    await page.save();
    const sent = api.bulkAddDishes.calls.mostRecent().args[0];
    expect(sent.map((d) => [d.dish.name, d.dish.expectedUpdatedAt])).toEqual([['Roti', 'v1'], ['Naan', undefined]]);
    expect(text()).toContain('1 dish added and 1 dish updated.');

    const naan = { ...roti, id: sent[1].id!, name: 'Naan', updatedAt: 'n1' };
    api.getMenuItems.and.resolveTo([{ ...roti, basePrice: 25, updatedAt: 'v2' }, naan]);
    await page.loadMenu();
    api.undoBulk.and.resolveTo();
    await page.undo();
    const request = api.undoBulk.calls.mostRecent().args[0];
    expect(request.added).toEqual([{ id: naan.id, expectedUpdatedAt: 'n1' }]);
    expect(request.categoryIds).toEqual(['c9']);
    expect(request.changed.map((d) => [d.id, d.dish.basePrice, d.dish.expectedUpdatedAt])).toEqual([['i1', 20, 'v2']]);
    expect(page.savedMessage()).toBe('Taken back: 1 dish added and 1 dish updated.');
  });

  it('forgets the check when the rows change', async () => {
    const { page } = await open();
    page.editText(ROWS);
    await page.check();
    page.editText(ROWS + '\n');
    expect(page.checked()).toBeNull();
  });

  it('keeps the rows when the menu changed or the request failed', async () => {
    const { api, page, text } = await open();
    await page.chooseStation('s2');
    page.editText(ROWS);
    await page.check();
    const checked = page.checked();
    api.bulkAddDishes.and.resolveTo({ savedCount: 0, newCategories: [], problems: [{ row: 2, message: 'taken' }] });
    await page.save();
    expect(text()).toContain('nothing was saved');

    page.checked.set(checked);
    api.bulkAddDishes.and.rejectWith(new Error('offline'));
    await page.save();
    expect(page.error()).toBeTruthy();
    expect(page.text()).toBe(ROWS);
  });

  it('reads Excel and CSV files at once, and explains a file it cannot read', async () => {
    const { page } = await open();
    const input = (file: File) => ({ files: [file], value: '' }) as unknown as HTMLInputElement;
    await page.chooseFile(input(new File(['x'], 'menu.xls')));
    expect(page.error()).toContain('Save it as an Excel workbook');
    await page.chooseFile(input(new File(['x'], 'menu.xlsx')));
    expect(page.error()).toContain('could not be read');
    await page.chooseStation('s1');
    await page.chooseFile(input(new File([ROWS], 'menu.csv')));
    expect(page.checked()!.dishes.length).toBe(2);

    const workbook = writeWorkbook([
      { name: 'Menu', rows: [['Category', 'Name', 'Type', 'Price'], ['Breads', 'Naan', 'veg', 50.5]] },
      { name: 'Outlet prices', rows: [['Name', 'Outlet', 'Dine-in price'], ['Naan', 'Main', 60]] }
    ]);
    await page.chooseFile(input(new File([workbook], 'menu.xlsx')));
    expect(page.checked()!.dishes.map((d) => [d.dish.basePrice, d.outlets])).toEqual([[50.5, [{ outletId: 'o1', isEnabled: true, priceOverride: 60 }]]]);
  });
});
