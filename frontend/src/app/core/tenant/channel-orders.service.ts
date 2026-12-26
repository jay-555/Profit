import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { OrderScope } from '../models/order.models';

export interface ChannelOrderItem {
  id: string;
  externalName: string;
  externalCode: string | null;
  quantity: number;
  unitPrice: number;
  menuItemId: string | null;
  menuItemName: string | null;
  mapped: boolean;
}

export interface ChannelOrder {
  id: string;
  channel: 'swiggy' | 'zomato';
  externalOrderId: string;
  status: 'received' | 'accepted' | 'rejected' | 'ready_for_pickup';
  adapter: string;
  sessionId: string | null;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  receivedAt: string;
  unmappedCount: number;
  items: ChannelOrderItem[];
}

export interface ChannelOrderList {
  orders: ChannelOrder[];
  simulatedFeed: boolean;
}

@Injectable({ providedIn: 'root' })
export class ChannelOrdersService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiBaseUrl + '/tenants/current/channel-orders';
  private options(scope: OrderScope) {
    return { headers: { 'X-Tenant-Id': scope.tenantId, 'X-Outlet-Id': scope.outletId } };
  }
  list(scope: OrderScope) {
    return this.http.get<ChannelOrderList>(this.url, this.options(scope));
  }
  menuItems(scope: OrderScope) {
    return this.http.get<{ id: string; name: string; archivedAt?: string | null; isAvailable?: boolean }[]>(
      environment.apiBaseUrl + '/tenants/current/menu/items', this.options(scope));
  }
  simulate(scope: OrderScope, channel: 'swiggy' | 'zomato', includeUnmapped = true) {
    return this.http.post<ChannelOrder>(this.url + '/simulate', { channel, includeUnmapped }, this.options(scope));
  }
  mapItem(scope: OrderScope, orderId: string, itemId: string, menuItemId: string) {
    return this.http.post<ChannelOrder>(this.url + '/' + encodeURIComponent(orderId) + '/map', { itemId, menuItemId }, this.options(scope));
  }
  accept(scope: OrderScope, orderId: string) {
    return this.http.post<ChannelOrder>(this.url + '/' + encodeURIComponent(orderId) + '/accept', {}, this.options(scope));
  }
  reject(scope: OrderScope, orderId: string, reason = 'Rejected by staff') {
    return this.http.post<ChannelOrder>(this.url + '/' + encodeURIComponent(orderId) + '/reject', { reason }, this.options(scope));
  }
  ready(scope: OrderScope, orderId: string) {
    return this.http.post<ChannelOrder>(this.url + '/' + encodeURIComponent(orderId) + '/ready', {}, this.options(scope));
  }
}
