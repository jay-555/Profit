import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AdjustInventoryRequest,
  InventoryItem,
  InventoryMovement,
  InventorySupplier,
  MenuItemRecipeLine,
  OutletStockItem,
  RecipeIngredientInput,
  RestockInventoryRequest,
  UpdateOutletParRequest,
  UpsertInventoryItemRequest,
  UpsertInventorySupplierRequest
} from '../../features/inventory/models/inventory.models';

@Injectable({ providedIn: 'root' })
export class InventoryApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/tenants/current/inventory`;

  private outletHeaders(outletId: string): { headers: Record<string, string> } {
    return { headers: { 'X-Outlet-Id': outletId } };
  }

  getSuppliers(): Promise<InventorySupplier[]> {
    return firstValueFrom(this.http.get<InventorySupplier[]>(`${this.baseUrl}/suppliers`));
  }

  createSupplier(request: UpsertInventorySupplierRequest): Promise<InventorySupplier> {
    return firstValueFrom(this.http.post<InventorySupplier>(`${this.baseUrl}/suppliers`, request));
  }

  updateSupplier(supplierId: string, request: UpsertInventorySupplierRequest): Promise<InventorySupplier> {
    return firstValueFrom(
      this.http.put<InventorySupplier>(`${this.baseUrl}/suppliers/${supplierId}`, request)
    );
  }

  getItems(): Promise<InventoryItem[]> {
    return firstValueFrom(this.http.get<InventoryItem[]>(`${this.baseUrl}/items`));
  }

  createItem(request: UpsertInventoryItemRequest, outletId?: string | null): Promise<InventoryItem> {
    const options = outletId ? this.outletHeaders(outletId) : {};
    return firstValueFrom(this.http.post<InventoryItem>(`${this.baseUrl}/items`, request, options));
  }

  updateItem(itemId: string, request: UpsertInventoryItemRequest): Promise<InventoryItem> {
    return firstValueFrom(this.http.put<InventoryItem>(`${this.baseUrl}/items/${itemId}`, request));
  }

  getStock(
    outletId: string,
    filters?: { storeCategory?: string | null; level?: string | null; search?: string | null }
  ): Promise<OutletStockItem[]> {
    let params = new HttpParams();
    if (filters?.storeCategory && filters.storeCategory !== 'all') {
      params = params.set('storeCategory', filters.storeCategory);
    }
    if (filters?.level && filters.level !== 'all') {
      params = params.set('level', filters.level);
    }
    if (filters?.search?.trim()) {
      params = params.set('search', filters.search.trim());
    }

    return firstValueFrom(
      this.http.get<OutletStockItem[]>(`${this.baseUrl}/stock`, {
        params,
        ...this.outletHeaders(outletId)
      })
    );
  }

  updatePar(outletId: string, itemId: string, request: UpdateOutletParRequest): Promise<OutletStockItem> {
    return firstValueFrom(
      this.http.put<OutletStockItem>(
        `${this.baseUrl}/stock/${itemId}/par`,
        request,
        this.outletHeaders(outletId)
      )
    );
  }

  restock(outletId: string, itemId: string, request: RestockInventoryRequest): Promise<OutletStockItem> {
    const headers: Record<string, string> = { 'X-Outlet-Id': outletId };
    if (request.idempotencyKey) {
      headers['Idempotency-Key'] = request.idempotencyKey;
    }
    return firstValueFrom(
      this.http.post<OutletStockItem>(
        `${this.baseUrl}/stock/${itemId}/restock`,
        request,
        { headers }
      )
    );
  }

  adjustStock(outletId: string, itemId: string, request: AdjustInventoryRequest): Promise<OutletStockItem> {
    return firstValueFrom(
      this.http.post<OutletStockItem>(
        `${this.baseUrl}/stock/${itemId}/adjust`,
        request,
        this.outletHeaders(outletId)
      )
    );
  }

  getMovements(outletId: string, itemId?: string | null, limit = 100): Promise<InventoryMovement[]> {
    let params = new HttpParams().set('limit', limit);
    if (itemId) {
      params = params.set('itemId', itemId);
    }
    return firstValueFrom(
      this.http.get<InventoryMovement[]>(`${this.baseUrl}/movements`, {
        params,
        ...this.outletHeaders(outletId)
      })
    );
  }

  getRecipes(menuItemId?: string | null): Promise<MenuItemRecipeLine[]> {
    let params = new HttpParams();
    if (menuItemId) {
      params = params.set('menuItemId', menuItemId);
    }
    return firstValueFrom(this.http.get<MenuItemRecipeLine[]>(`${this.baseUrl}/recipes`, { params }));
  }

  saveRecipe(menuItemId: string, ingredients: RecipeIngredientInput[]): Promise<MenuItemRecipeLine[]> {
    return firstValueFrom(
      this.http.put<MenuItemRecipeLine[]>(`${this.baseUrl}/recipes/${menuItemId}`, { ingredients })
    );
  }
}
