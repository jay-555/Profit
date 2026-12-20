export type OrderStatus = 'draft' | 'confirmed' | 'cancelled' | 'completed';
export interface OrderScope { tenantId: string; outletId: string; }
export interface OrderHeader { id: string; sessionId: string; status: OrderStatus; currency: string; version: number; }
export interface OrderModifier { id: string; groupName: string; optionName: string; unitPrice: number; modifierOptionId?: string | null; }
export interface OrderLine { id: string; menuItemId: string; variantId: string | null; itemName: string; variantName: string | null; taxCategory: string; unitPrice: number; quantity: number; notes: string | null; modifiers: OrderModifier[]; lineTotal: number; }
export interface OrderDetails { order: OrderHeader; items: OrderLine[]; subtotal: number; }
export interface OrderPage { orders: OrderHeader[]; offset: number; limit: number; hasMore: boolean; }
export interface AddOrderItem { itemId: string; menuItemId: string; version: number; quantity: number; notes: string | null; variantId?: string | null; modifierOptionIds?: string[]; expectedLineTotal?:number; }
export interface UpdateOrderItem { version: number; quantity: number; notes: string | null; }

export interface CustomizeOrderItem extends UpdateOrderItem { variantId: string | null; modifierOptionIds: string[]; expectedLineTotal?:number; }

export interface SessionOrderSummary { sessionId:string; currency:string; draftCount:number; confirmedCount:number; cancelledCount:number; completedCount:number; draftSubtotal:number; confirmedSubtotal:number; foodReadyCount?:number; billIssued?:boolean; openedAt?:string|null; }

export interface OrderAuditEvent { version:number; eventType:string; actorId:string; reason:string|null; occurredAt:string; }
export interface OrderAuditPage { events:OrderAuditEvent[]; offset:number; limit:number; hasMore:boolean; }
