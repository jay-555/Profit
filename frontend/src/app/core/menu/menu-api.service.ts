import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AreaPrice,
  AreaPrices,
  BulkAddDish,
  BulkAddDishesResult,
  BulkEditDishesRequest,
  BulkEditDishesResult,
  KitchenStation,
  MenuAvailabilityLog,
  MenuCategory,
  MenuItem,
  MenuItemFilter,
  MenuTaxCategory,
  Outlet,
  OutletMenuItemOverride,
  ReorderMenuCategoriesRequest,
  SaveSharedAddonGroupRequest,
  SaveTimedMenuRequest,
  SharedAddonGroup,
  TimedMenu,
  ToggleMenuAvailabilityRequest,
  ToggleOutletAvailabilityRequest,
  UndoBulkRequest,
  UpsertKitchenStationRequest,
  UpsertMenuCategoryRequest,
  UpsertMenuItemRequest,
  UpsertOutletMenuItemRequest,
  UpsertOutletRequest
} from '../../features/menu/models/menu.models';

@Injectable({ providedIn: 'root' })
export class MenuApiService {
  private readonly http = inject(HttpClient);
  private readonly tenantBaseUrl = `${environment.apiBaseUrl}/tenants/current`;
  private readonly menuBaseUrl = `${this.tenantBaseUrl}/menu`;

  getOutlets(): Promise<Outlet[]> {
    return firstValueFrom(this.http.get<Outlet[]>(`${this.tenantBaseUrl}/outlets`));
  }

  createOutlet(request: UpsertOutletRequest): Promise<Outlet> {
    return firstValueFrom(this.http.post<Outlet>(`${this.tenantBaseUrl}/outlets`, request));
  }

  updateOutlet(outletId: string, request: UpsertOutletRequest): Promise<Outlet> {
    return firstValueFrom(this.http.put<Outlet>(`${this.tenantBaseUrl}/outlets/${outletId}`, request));
  }

  getKitchenStations(outletId?: string | null): Promise<KitchenStation[]> {
    let params = new HttpParams();
    if (outletId) {
      params = params.set('outletId', outletId);
    }
    return firstValueFrom(
      this.http.get<KitchenStation[]>(`${this.tenantBaseUrl}/kitchen-stations`, { params })
    );
  }

  createKitchenStation(request: UpsertKitchenStationRequest): Promise<KitchenStation> {
    return firstValueFrom(
      this.http.post<KitchenStation>(`${this.tenantBaseUrl}/kitchen-stations`, request)
    );
  }

  updateKitchenStation(
    stationId: string,
    request: UpsertKitchenStationRequest
  ): Promise<KitchenStation> {
    return firstValueFrom(
      this.http.put<KitchenStation>(`${this.tenantBaseUrl}/kitchen-stations/${stationId}`, request)
    );
  }

  /** The server refuses to delete a station that dishes use unless leaveDishesWithoutStation is true. */
  deleteKitchenStation(stationId: string, leaveDishesWithoutStation = false): Promise<void> {
    const params = new HttpParams().set('leaveDishesWithoutStation', leaveDishesWithoutStation);
    return firstValueFrom(
      this.http.delete<void>(`${this.tenantBaseUrl}/kitchen-stations/${stationId}`, { params })
    );
  }

  /** Saves every dish or none. With checkOnly nothing is saved. */
  bulkAddDishes(dishes: BulkAddDish[], checkOnly: boolean): Promise<BulkAddDishesResult> {
    return firstValueFrom(
      this.http.post<BulkAddDishesResult>(`${this.tenantBaseUrl}/menu/items/bulk`, { dishes, checkOnly })
    );
  }

  undoBulk(request: UndoBulkRequest): Promise<boolean> {
    return firstValueFrom(this.http.post<boolean>(`${this.menuBaseUrl}/items/bulk/undo`, request));
  }

  /** Stores a photo and returns the address to save on the dish. */
  async uploadPhoto(photo: Blob): Promise<string> {
    const saved = await firstValueFrom(
      this.http.post<{ url: string }>(`${this.menuBaseUrl}/photos`, photo, { headers: { 'Content-Type': photo.type } })
    );
    return saved.url;
  }

  /** Changes every dish or none. With checkOnly nothing is saved. */
  bulkEditDishes(request: BulkEditDishesRequest): Promise<BulkEditDishesResult> {
    return firstValueFrom(this.http.patch<BulkEditDishesResult>(`${this.menuBaseUrl}/items/bulk`, request));
  }

  getTaxCategories(): Promise<MenuTaxCategory[]> {
    return firstValueFrom(
      this.http.get<MenuTaxCategory[]>(`${this.tenantBaseUrl}/menu/tax-categories`)
    );
  }

  getCategories(includeArchived = false): Promise<MenuCategory[]> {
    const params = new HttpParams().set('includeArchived', includeArchived);
    return firstValueFrom(
      this.http.get<MenuCategory[]>(`${this.menuBaseUrl}/categories`, { params })
    );
  }

  createCategory(request: UpsertMenuCategoryRequest): Promise<MenuCategory> {
    return firstValueFrom(
      this.http.post<MenuCategory>(`${this.menuBaseUrl}/categories`, request)
    );
  }

  updateCategory(categoryId: string, request: UpsertMenuCategoryRequest): Promise<MenuCategory> {
    return firstValueFrom(
      this.http.put<MenuCategory>(`${this.menuBaseUrl}/categories/${categoryId}`, request)
    );
  }

  reorderCategories(request: ReorderMenuCategoriesRequest): Promise<MenuCategory[]> {
    return firstValueFrom(
      this.http.patch<MenuCategory[]>(`${this.menuBaseUrl}/categories/reorder`, request)
    );
  }

  setCategoryArchived(categoryId: string, archived: boolean): Promise<MenuCategory> {
    const params = new HttpParams().set('archived', archived);
    return firstValueFrom(
      this.http.post<MenuCategory>(`${this.menuBaseUrl}/categories/${categoryId}/archive`, {}, { params })
    );
  }

  deleteCategory(categoryId: string): Promise<void> {
    return firstValueFrom(
      this.http.delete<void>(`${this.menuBaseUrl}/categories/${categoryId}`)
    );
  }

  getMenuItems(options?: MenuItemFilter): Promise<MenuItem[]> {
    let params = new HttpParams();
    if (options?.categoryId) {
      params = params.set('categoryId', options.categoryId);
    }
    if (options?.outletId) {
      params = params.set('outletId', options.outletId);
    }
    if (options?.dietaryType && options.dietaryType !== 'all') {
      params = params.set('dietaryType', options.dietaryType);
    }
    if (options?.only86) {
      params = params.set('only86', true);
    }
    if (options?.search?.trim()) {
      params = params.set('search', options.search.trim());
    }
    if (options?.includeArchived) {
      params = params.set('includeArchived', true);
    }
    return firstValueFrom(this.http.get<MenuItem[]>(`${this.menuBaseUrl}/items`, { params }));
  }

  createMenuItem(request: UpsertMenuItemRequest): Promise<MenuItem> {
    return firstValueFrom(this.http.post<MenuItem>(`${this.menuBaseUrl}/items`, request));
  }

  updateMenuItem(itemId: string, request: UpsertMenuItemRequest): Promise<MenuItem> {
    return firstValueFrom(this.http.put<MenuItem>(`${this.menuBaseUrl}/items/${itemId}`, request));
  }

  setMenuItemArchived(itemId: string, archived: boolean): Promise<MenuItem> {
    const params = new HttpParams().set('archived', archived);
    return firstValueFrom(
      this.http.post<MenuItem>(`${this.menuBaseUrl}/items/${itemId}/archive`, {}, { params })
    );
  }

  upsertOutletOverride(
    itemId: string,
    outletId: string,
    request: UpsertOutletMenuItemRequest
  ): Promise<OutletMenuItemOverride> {
    return firstValueFrom(
      this.http.put<OutletMenuItemOverride>(
        `${this.menuBaseUrl}/items/${itemId}/outlets/${outletId}`,
        request
      )
    );
  }

  toggleOutletAvailability(
    itemId: string,
    outletId: string,
    request: ToggleOutletAvailabilityRequest
  ): Promise<MenuItem> {
    return firstValueFrom(
      this.http.put<MenuItem>(
        `${this.menuBaseUrl}/items/${itemId}/outlets/${outletId}/availability`,
        request
      )
    );
  }

  toggleAvailability(
    itemId: string,
    request: ToggleMenuAvailabilityRequest
  ): Promise<MenuItem> {
    return firstValueFrom(
      this.http.patch<MenuItem>(`${this.menuBaseUrl}/items/${itemId}/availability`, request)
    );
  }

  getAvailabilityLogs(itemId: string): Promise<MenuAvailabilityLog[]> {
    return firstValueFrom(
      this.http.get<MenuAvailabilityLog[]>(
        `${this.menuBaseUrl}/items/${itemId}/availability-logs`
      )
    );
  }

  deleteMenuItem(itemId: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.menuBaseUrl}/items/${itemId}`));
  }

  getSharedAddonGroups(): Promise<SharedAddonGroup[]> {
    return firstValueFrom(this.http.get<SharedAddonGroup[]>(`${this.menuBaseUrl}/addon-groups`));
  }

  saveSharedAddonGroup(id: string | null, request: SaveSharedAddonGroupRequest): Promise<SharedAddonGroup> {
    const url = `${this.menuBaseUrl}/addon-groups`;
    return firstValueFrom(id
      ? this.http.put<SharedAddonGroup>(`${url}/${id}`, request)
      : this.http.post<SharedAddonGroup>(url, request));
  }

  deleteSharedAddonGroup(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.menuBaseUrl}/addon-groups/${id}`));
  }

  getTimedMenus(): Promise<TimedMenu[]> {
    return firstValueFrom(this.http.get<TimedMenu[]>(`${this.menuBaseUrl}/timed-menus`));
  }

  saveTimedMenu(id: string | null, request: SaveTimedMenuRequest): Promise<TimedMenu> {
    const url = `${this.menuBaseUrl}/timed-menus`;
    return firstValueFrom(id
      ? this.http.put<TimedMenu>(`${url}/${id}`, request)
      : this.http.post<TimedMenu>(url, request));
  }

  deleteTimedMenu(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.menuBaseUrl}/timed-menus/${id}`));
  }

  getAreaPrices(): Promise<AreaPrices[]> {
    return firstValueFrom(this.http.get<AreaPrices[]>(`${this.menuBaseUrl}/area-prices`));
  }

  /** Saves every price of the area. A dish left out goes back to its usual price. */
  saveAreaPrices(areaId: string, prices: AreaPrice[]): Promise<AreaPrices> {
    return firstValueFrom(this.http.put<AreaPrices>(`${this.menuBaseUrl}/area-prices/${areaId}`, { prices }));
  }
}
