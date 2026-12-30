import { TestBed } from '@angular/core/testing';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { BulkEditComponent } from './bulk-edit.component';
import { inputsWithoutHelp } from './input-help.testing';
import { MenuStore } from './menu.store';
import { BulkEditDishesResult, MenuItem } from './models/menu.models';

describe('BulkEditComponent', () => {
  const dish = (id: string, changes: Partial<MenuItem> = {}) =>
    ({ id, name: id, updatedAt: `${id}-version`, basePrice: 100, variants: [], outletOverrides: [], ...changes }) as unknown as MenuItem;
  const checked: BulkEditDishesResult = {
    savedCount: 0,
    prices: [
      { dishId: 'Dal', variantId: null, name: 'Dal', oldPrice: 100, newPrice: 110 },
      { dishId: 'Biryani', variantId: null, name: 'Biryani', oldPrice: 100, newPrice: 110 },
      { dishId: 'Biryani', variantId: 'half', name: 'Biryani (Half)', oldPrice: 60, newPrice: 66 }
    ],
    problems: []
  };

  function open() {
    const api = jasmine.createSpyObj<MenuApiService>('MenuApiService', ['bulkEditDishes']);
    TestBed.configureTestingModule({ imports: [BulkEditComponent], providers: [{ provide: MenuApiService, useValue: api }] });
    const fixture = TestBed.createComponent(BulkEditComponent);
    fixture.componentRef.setInput('dishes', [dish('Dal'), dish('Biryani', { variants: [{ id: 'half' }] as MenuItem['variants'] })]);
    const saved: string[] = [];
    fixture.componentInstance.saved.subscribe((message) => saved.push(message));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const text = () => {
      fixture.detectChanges();
      return root.textContent ?? '';
    };
    return { api, page: fixture.componentInstance, root, text, saved };
  }

  it('shows the new prices first and saves only after that', async () => {
    const { api, page, text, saved } = open();
    api.bulkEditDishes.and.resolveTo(checked);
    page.edit(page.priceStep, 10);
    await page.submit();

    const request = api.bulkEditDishes.calls.mostRecent().args[0];
    expect(request.checkOnly).toBeTrue();
    expect(request.priceChange).toEqual({ kind: 'percent', value: 10, roundTo: 1 });
    expect(request.dishes[0]).toEqual({ id: 'Dal', expectedUpdatedAt: 'Dal-version' });
    // The base price of a dish with sizes is never charged, so it is left out.
    expect(page.shownPrices().map((price) => price.name)).toEqual(['Dal', 'Biryani (Half)']);
    expect(text()).toContain('Update 2 dishes');
    expect(saved).toEqual([]);

    await page.submit();
    expect(api.bulkEditDishes.calls.mostRecent().args[0].checkOnly).toBeFalse();
    expect(saved).toEqual(['2 dishes updated.']);
  });

  it('asks for a new preview when the change is edited', async () => {
    const { api, page, text } = open();
    api.bulkEditDishes.and.resolveTo(checked);
    page.edit(page.priceStep, 10);
    await page.submit();
    page.edit(page.direction, 'decrease');
    expect(text()).toContain('See new prices');
    await page.submit();
    const request = api.bulkEditDishes.calls.mostRecent().args[0];
    expect([request.checkOnly, request.priceChange?.value]).toEqual([true, -10]);
  });

  it('says what is missing and why nothing was changed', async () => {
    const { api, page, text, saved } = open();
    await page.submit();
    expect(text()).toContain('Enter how much to change prices by');
    page.edit(page.change, 'category');
    await page.submit();
    expect(text()).toContain('Choose a category.');
    expect(api.bulkEditDishes).not.toHaveBeenCalled();

    page.edit(page.change, 'soldOut');
    const problems = ['A.', 'B.', 'C.', 'D.'].map((message) => ({ dishId: message, message }));
    api.bulkEditDishes.and.resolveTo({ savedCount: 0, prices: [], problems });
    await page.submit();
    expect(text()).toContain('Nothing was changed. A. B. C. 1 more problem like this.');
    expect(saved).toEqual([]);
  });

  it('marks dishes sold out at the outlet on screen', async () => {
    const { api, page, saved } = open();
    TestBed.inject(MenuStore).selectedOutletId.set('outlet-1');
    api.bulkEditDishes.and.resolveTo({ savedCount: 2, prices: [], problems: [] });
    page.edit(page.change, 'soldOut');
    page.edit(page.reason, ' Gas finished ');
    await page.submit();
    expect(api.bulkEditDishes).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ isAvailable: false, outletId: 'outlet-1', reason: 'Gas finished', checkOnly: false }));
    expect(saved.length).toBe(1);
  });

  it('sets an HSN code or a packing charge, and refuses a wrong one', async () => {
    const { api, page } = open();
    api.bulkEditDishes.and.resolveTo({ savedCount: 2, prices: [], problems: [] });
    page.edit(page.change, 'hsn');
    page.edit(page.hsnCode, '99');
    await page.submit();
    expect(page.error()).toContain('4, 6 or 8 digits');
    page.edit(page.hsnCode, '9963 31');
    await page.submit();
    expect(api.bulkEditDishes.calls.mostRecent().args[0].hsnCode).toBe('996331');

    page.edit(page.change, 'packing');
    await page.submit();
    expect(page.error()).toBe('Enter the packing charge, or 0 for none.');
    page.edit(page.packingCharge, 0);
    await page.submit();
    expect(api.bulkEditDishes.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ packingCharge: 0, checkOnly: false }));
  });

  it('changes the takeaway or delivery price, the tax category and the diet', async () => {
    const { api, page } = open();
    api.bulkEditDishes.and.resolveTo({ savedCount: 2, prices: [], problems: [] });
    const sent = () => api.bulkEditDishes.calls.mostRecent().args[0];
    page.edit(page.priceOf, 'delivery');
    page.edit(page.priceStep, 10);
    await page.submit();
    expect(sent().priceChange).toEqual({ kind: 'percent', value: 10, roundTo: 1, orderType: 'delivery' });

    page.edit(page.change, 'tax');
    await page.submit();
    expect(page.error()).toBe('Choose a tax category.');
    page.edit(page.taxCategory, 'alcohol');
    await page.submit();
    expect(sent().taxCategory).toBe('alcohol');

    page.edit(page.change, 'diet');
    await page.submit();
    expect(page.error()).toContain('Choose Veg');
    page.edit(page.diet, 'egg');
    await page.submit();
    expect(sent()).toEqual(jasmine.objectContaining({ dietaryType: 'egg', checkOnly: false }));
  });

  it('labels and explains every input for each kind of change', () => {
    const { page, root, text } = open();
    for (const change of ['price', 'category', 'station', 'tax', 'diet', 'hsn', 'packing', 'soldOut', 'restore'] as const) {
      page.edit(page.change, change);
      text();
      expect(inputsWithoutHelp(root)).withContext(change).toEqual([]);
    }
  });
});
