import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MenuApiService } from '../../core/menu/menu-api.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { AreaPricesComponent } from './area-prices.component';
import { DishPickerComponent } from './dish-picker.component';
import { inputsWithoutHelp } from './input-help.testing';
import { AreaPrices, MenuItem, SharedAddonGroup, TimedMenu } from './models/menu.models';
import { SharedAddonsComponent } from './shared-addons.component';
import { clockTime, TimedMenusComponent } from './timed-menus.component';

const dish = (id: string, changes: Partial<MenuItem> = {}) =>
  ({ id, name: id, categoryName: 'Mains', basePrice: 100, archivedAt: null, variants: [], outletOverrides: [], ...changes }) as unknown as MenuItem;
const DISHES = [
  dish('Dal'),
  dish('Poha', { categoryName: 'Breakfast' }),
  dish('Biryani', { variants: [{ id: 'half', name: 'Half', price: 155 }] as MenuItem['variants'] }),
  dish('Fish', { isOpenPrice: true }),
  dish('Old', { archivedAt: '2026-01-01' })
];

async function open<T>(page: Type<T>, prepare: (api: jasmine.SpyObj<MenuApiService>) => void) {
  const api = jasmine.createSpyObj<MenuApiService>('MenuApiService', [
    'getMenuItems', 'getSharedAddonGroups', 'saveSharedAddonGroup', 'deleteSharedAddonGroup',
    'getTimedMenus', 'saveTimedMenu', 'deleteTimedMenu', 'getAreaPrices', 'saveAreaPrices'
  ]);
  const confirm = jasmine.createSpyObj<ConfirmService>('ConfirmService', ['ask']);
  confirm.ask.and.resolveTo(true);
  api.getMenuItems.and.resolveTo(DISHES);
  prepare(api);
  TestBed.configureTestingModule({
    imports: [page],
    providers: [provideRouter([]), { provide: MenuApiService, useValue: api }, { provide: ConfirmService, useValue: confirm }]
  });
  const fixture = TestBed.createComponent(page);
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const text = () => {
    fixture.detectChanges();
    return root.textContent!.replace(/\s+/g, ' ');
  };
  return { api, confirm, fixture, page: fixture.componentInstance, root, text };
}

describe('SharedAddonsComponent', () => {
  const dips: SharedAddonGroup = {
    id: 'dips', name: 'Dips', minSelections: 0, maxSelections: 1, dishIds: ['Dal', 'Poha'],
    options: [{ id: 'mint', name: 'Mint', price: 10, dietaryType: 'veg', isAvailable: true, sortOrder: 0 }]
  };
  const show = () => open(SharedAddonsComponent, (api) => api.getSharedAddonGroups.and.resolveTo([dips]));

  it('lists each group with its rule and the dishes it is on', async () => {
    const { text } = await show();
    expect(text()).toContain('Guests can choose up to 1. On Dal, Poha.');
    expect(text()).toContain('Mint +₹10');
  });

  it('saves an edit with the ids kept and says how many dishes changed', async () => {
    const { api, page, text } = await show();
    api.saveSharedAddonGroup.and.resolveTo({ ...dips, dishIds: ['Dal', 'Poha', 'Biryani'] });
    page.open(dips);
    const draft = page.draft()!;
    draft.options[0].price = 12;
    page.addOption();
    await page.save();
    expect(page.error()).toBe('Enter a name for every add-on, such as Extra cheese.');
    draft.options[1].name = 'Garlic';
    draft.dishIds = new Set(['Dal', 'Poha', 'Biryani']);
    await page.save();
    const [id, request] = api.saveSharedAddonGroup.calls.mostRecent().args;
    expect(id).toBe('dips');
    expect(request.options.map((option) => [option.id, option.name, option.price, option.sortOrder])).toEqual([['mint', 'Mint', 12, 0], [undefined, 'Garlic', 0, 1]]);
    expect(request.dishIds).toEqual(['Dal', 'Poha', 'Biryani']);
    expect(text()).toContain('Dips saved and updated on 3 dishes.');
  });

  it('asks before closing with changes, and before deleting', async () => {
    const { api, confirm, page } = await show();
    page.open(dips);
    await page.close();
    expect(confirm.ask).not.toHaveBeenCalled();
    page.open(dips);
    page.draft()!.name = 'Sauces';
    confirm.ask.and.resolveTo(false);
    await page.close();
    expect(page.draft()).not.toBeNull();
    await page.remove(dips);
    expect(confirm.ask.calls.mostRecent().args[0].message).toContain('keep these add-ons as their own');
    expect(api.deleteSharedAddonGroup).not.toHaveBeenCalled();
  });

  it('shows the reason when the page cannot load, such as a missing database update', async () => {
    const { text } = await open(SharedAddonsComponent, (api) =>
      api.getSharedAddonGroups.and.rejectWith({ error: { detail: 'This needs a database update.' } }));
    expect(text()).toContain('Unable to load shared add-ons');
  });

  it('labels and explains every input', async () => {
    const { page, root, text } = await show();
    page.open(null);
    text();
    expect(root.querySelectorAll('input, select').length).toBeGreaterThan(6);
    expect(inputsWithoutHelp(root)).toEqual([]);
  });
});

describe('TimedMenusComponent', () => {
  const late: TimedMenu = { id: 'late', name: 'Late night', days: [5, 6], startsAt: '22:00:00', endsAt: '02:00:00', isOnNow: false, dishIds: ['Dal'] };
  const show = () => open(TimedMenusComponent, (api) => api.getTimedMenus.and.resolveTo([late]));

  it('shows when a menu runs in words, past midnight too', async () => {
    const { text } = await show();
    expect(text()).toContain('10:00 PM to 2:00 AM the next day · Fri, Sat');
    expect(text()).toContain('Off now');
    expect([clockTime('00:05'), clockTime('12:30')]).toEqual(['12:05 AM', '12:30 PM']);
  });

  it('says what is missing, then saves', async () => {
    const { api, page, text } = await show();
    api.saveTimedMenu.and.resolveTo({ ...late, name: 'Breakfast', isOnNow: false });
    page.open(null);
    const draft = page.draft()!;
    const problems = [page.problem(draft)];
    draft.name = ' Breakfast ';
    problems.push(page.problem(draft));
    draft.startsAt = draft.endsAt = '07:00';
    problems.push(page.problem(draft));
    draft.endsAt = '11:00';
    page.week.forEach((entry) => page.toggleDay(draft, entry.day));
    problems.push(page.problem(draft));
    page.toggleDay(draft, 0);
    problems.push(page.problem(draft));
    expect(problems.map((problem) => problem!.split(/[,.]/)[0])).toEqual([
      'Enter a name', 'Choose when this menu starts and ends', 'The start and end time are the same', 'Tick at least one day', 'Tick at least one dish'
    ]);
    draft.dishIds = new Set(['Poha']);
    await page.save();
    expect(api.saveTimedMenu).toHaveBeenCalledOnceWith(null, { name: 'Breakfast', days: [0], startsAt: '07:00:00', endsAt: '11:00:00', dishIds: ['Poha'] });
    expect(text()).toContain('its dishes cannot be ordered until it starts');
  });

  it('labels and explains every input', async () => {
    const { page, root, text } = await show();
    page.open(late);
    text();
    expect(root.querySelectorAll('input').length).toBeGreaterThan(10);
    expect(inputsWithoutHelp(root)).toEqual([]);
  });
});

describe('AreaPricesComponent', () => {
  const hall: AreaPrices = { areaId: 'hall', areaName: 'AC Hall', outletId: 'o1', outletName: 'Main', prices: [{ menuItemId: 'Dal', variantId: null, price: 130 }] };
  const roof: AreaPrices = { ...hall, areaId: 'roof', areaName: 'Rooftop', prices: [] };
  const show = () => open(AreaPricesComponent, (api) => api.getAreaPrices.and.resolveTo([hall, roof]));

  it('fills in raised prices for the dishes listed and saves only prices that differ from blank', async () => {
    const { api, page, text } = await show();
    // An open price dish and an archived one have no row.
    expect(page.rows().map((row) => row.name)).toEqual(['Dal', 'Poha', 'Biryani (Half)']);
    expect(text()).toContain('1 price is different here.');
    page.fill();
    expect(text()).toContain('Enter how much to raise prices by');
    page.raiseBy.set(10);
    page.query.set('biryani');
    page.fill();
    expect([...page.prices()]).toEqual([['Dal/', 130], ['Biryani/half', 170]]);
    page.setPrice(page.rows()[0], null);
    api.saveAreaPrices.and.resolveTo({ ...hall, prices: [{ menuItemId: 'Biryani', variantId: 'half', price: 170 }] });
    await page.save();
    expect(api.saveAreaPrices).toHaveBeenCalledOnceWith('hall', [{ menuItemId: 'Biryani', variantId: 'half', price: 170 }]);
    expect(page.changed()).toBeFalse();
    expect(text()).toContain('Prices for AC Hall saved.');
  });

  it('uses the outlet\'s own price as the usual one', async () => {
    const { page } = await open(AreaPricesComponent, (api) => {
      api.getAreaPrices.and.resolveTo([hall]);
      api.getMenuItems.and.resolveTo([dish('Dal', { outletOverrides: [{ outletId: 'o1', priceOverride: 115 }] as MenuItem['outletOverrides'] })]);
    });
    expect(page.rows()[0].usualPrice).toBe(115);
  });

  it('asks before another area or page replaces unsaved prices', async () => {
    const { confirm, page, root, fixture } = await show();
    const select = root.querySelector<HTMLSelectElement>('[name="area"]')!;
    page.setPrice(page.rows()[1], 140);
    confirm.ask.and.resolveTo(false);
    select.value = 'roof';
    await page.chooseArea(select);
    expect([page.areaId(), select.value]).toEqual(['hall', 'hall']);
    expect(await page.mayLeave()).toBeFalse();
    confirm.ask.and.resolveTo(true);
    select.value = 'roof';
    await page.chooseArea(select);
    fixture.detectChanges();
    expect(page.areaId()).toBe('roof');
    expect(page.ownPriceCount()).toBe(0);
  });

  it('labels and explains every input', async () => {
    const { root } = await show();
    expect(root.querySelectorAll('input, select').length).toBe(7);
    expect(inputsWithoutHelp(root)).toEqual([]);
  });
});

describe('DishPickerComponent', () => {
  it('ticks only the dishes that match the search', () => {
    const fixture = TestBed.createComponent(DishPickerComponent);
    fixture.componentRef.setInput('heading', 'Dishes');
    fixture.componentRef.setInput('hint', 'Tick some.');
    fixture.componentRef.setInput('dishes', DISHES.slice(0, 3));
    fixture.componentRef.setInput('chosen', new Set(['Dal']));
    const chosen: ReadonlySet<string>[] = [];
    fixture.componentInstance.chosenChange.subscribe((ids) => chosen.push(ids));
    fixture.componentInstance.query.set('breakfast');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Tick these 1');
    fixture.componentInstance.chooseShown(true);
    expect([...chosen[0]]).toEqual(['Dal', 'Poha']);
  });
});
