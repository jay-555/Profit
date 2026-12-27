import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { BulkAddComponent } from './bulk-add.component';
import { inputsWithoutHelp } from './input-help.testing';
import { KitchenStation, Outlet } from './models/menu.models';

describe('BulkAddComponent', () => {
  const stamp = { tenantId: 't1', isActive: true, createdAt: '', updatedAt: '' };
  const outlet: Outlet = { ...stamp, id: 'o1', name: 'Main', code: null };
  const tandoor: KitchenStation = { ...stamp, id: 's1', outletId: null, name: 'Tandoor', sortOrder: 0 };
  const bar: KitchenStation = { ...tandoor, id: 's2', name: 'Bar' };
  const ROWS = 'Category,Name,Type,Price,Station,Tax category\nBreads,Naan,veg,50,tandoor,\nDrinks,Beer,veg,300,,alcohol';

  async function open() {
    const api = jasmine.createSpyObj<MenuApiService>('MenuApiService', [
      'getOutlets', 'getKitchenStations', 'getCategories', 'getMenuItems', 'getTaxCategories', 'getSharedAddonGroups', 'bulkAddDishes'
    ]);
    api.getOutlets.and.resolveTo([outlet]);
    api.getKitchenStations.and.resolveTo([tandoor, bar]);
    api.getCategories.and.resolveTo([]);
    api.getMenuItems.and.resolveTo([]);
    api.getTaxCategories.and.resolveTo([{ name: 'food', outletsWithoutRule: [] }]);
    api.getSharedAddonGroups.and.resolveTo([]);
    api.bulkAddDishes.and.callFake(async (dishes, checkOnly) =>
      ({ savedCount: checkOnly ? 0 : dishes.length, newCategories: ['Breads'], problems: [] }));
    TestBed.configureTestingModule({
      imports: [BulkAddComponent],
      providers: [
        provideRouter([]),
        { provide: MenuApiService, useValue: api },
        { provide: TenantService, useValue: { activeTenant: () => null } }
      ]
    });
    const fixture = TestBed.createComponent(BulkAddComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    const text = () => { fixture.detectChanges(); return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' '); };
    const addButton = () => {
      fixture.detectChanges();
      return [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => /^\s*Add \d/.test(b.textContent!));
    };
    return { api, page: fixture.componentInstance, root: fixture.nativeElement as HTMLElement, text, addButton };
  }

  it('checks the rows, warns about a missing tax rule, then adds every dish', async () => {
    const { api, page, text, addButton } = await open();
    page.chooseStation('s2');
    page.editText(ROWS);
    await page.check();
    expect(api.bulkAddDishes.calls.mostRecent().args[1]).toBeTrue();
    expect(text()).toContain('2 dishes ready to add');
    expect(text()).toContain('New categories: Breads');
    expect(text()).toContain("No tax rule for 'alcohol' at Main");

    addButton()!.click();
    await Promise.resolve();
    const [dishes, checkOnly] = api.bulkAddDishes.calls.mostRecent().args;
    expect(checkOnly).toBeFalse();
    expect(dishes.map((d) => [d.row, d.categoryName, d.dish.stationId])).toEqual([[2, 'Breads', 's1'], [3, 'Drinks', 's2']]);
    await Promise.resolve();
    expect(text()).toContain('2 dishes added to the menu.');
    expect(page.text()).toBe('');
  });

  it('labels and explains every input', async () => {
    const { page, root, text } = await open();
    page.chooseStation('s2');
    page.editText(ROWS);
    await page.check();
    text();
    expect(root.querySelectorAll('input, select, textarea').length).toBe(4);
    expect(inputsWithoutHelp(root)).toEqual([]);
  });

  it('refuses to add while a row has a problem of ours or of the server', async () => {
    const { api, page, text, addButton } = await open();
    api.bulkAddDishes.and.resolveTo({ savedCount: 0, newCategories: [], problems: [{ row: 2, message: "'Naan' is already in Breads" }] });
    page.editText(ROWS);
    await page.check();
    expect(text()).toContain('2 of 2 dishes need fixing');
    expect(text()).toContain('already in Breads');
    expect(text()).toContain('No kitchen station');
    expect(addButton()!.disabled).toBeTrue();
    await page.save();
    expect(api.bulkAddDishes).toHaveBeenCalledTimes(1);
  });

  it('names an unknown station and forgets the check when the rows change', async () => {
    const { page, text } = await open();
    page.editText(ROWS.replace('tandoor', 'Grill'));
    await page.check();
    expect(text()).toContain("no active kitchen station named 'Grill'");
    page.editText(ROWS);
    expect(page.checked()).toBeNull();
  });

  it('keeps the rows when the menu changed or the request failed', async () => {
    const { api, page, text } = await open();
    page.chooseStation('s2');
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

  it('asks for CSV when given an Excel workbook and reads a CSV file at once', async () => {
    const { page } = await open();
    const input = (file: File) => ({ files: [file], value: '' }) as unknown as HTMLInputElement;
    await page.chooseFile(input(new File(['x'], 'menu.xlsx')));
    expect(page.error()).toContain('Save it as CSV');
    page.chooseStation('s1');
    await page.chooseFile(input(new File([ROWS], 'menu.csv')));
    expect(page.checked()!.dishes.length).toBe(2);
  });
});
