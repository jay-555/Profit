export type OrderStatus = 'draft' | 'confirmed' | 'cancelled' | 'completed';
export interface OrderScope { tenantId: string; outletId: string; }
export interface ActiveBill {
  id: string;
  sessionId: string;
  orderId: string;
  orderNumber: string;
  invoiceNumber: string | null;
  tables: string | null;
  customerName: string | null;
  type: 'dine-in' | 'takeaway' | 'delivery';
  status: string;
  amount: number | null;
  amountKind: 'estimate' | 'due' | null;
  updatedAt: string;
  consolidated: boolean;
  readyCount?: number;
  servedCount?: number;
  missingTicket?: boolean;
  paymentPending?: boolean;
  sentCount?: number;
  pickupToken?: string | null;
  channel?: 'swiggy' | 'zomato' | null;
  externalOrderId?: string | null;
  channelStatus?: string | null;
  channelOrderId?: string | null;
  unmappedCount?: number;
  /** How many KOTs of an older table this row adds up. Each is still billed on its own. */
  separateKots?: number;
}
/** What the running order owes with tax. Asking saves nothing. */
export interface OrderQuote { subtotalMinor: number; taxMinor: number; roundingMinor: number; totalMinor: number; }
export interface ActiveBillPage { rows: ActiveBill[]; nextCursor: string | null; }
export interface OpenBillMatch {
  sessionId: string; orderId: string; orderNumber: string;
  type: 'dine-in' | 'takeaway' | 'delivery'; tables: string | null; customerName: string | null;
}
export interface VisitTable { areaName: string; label: string; guestCount: number; }
export interface VisitContext {
  sessionId: string; kind: 'dine-in' | 'takeaway' | 'delivery'; pickupToken: string | null;
  guestCount: number; tables: VisitTable[];
}
export interface TakeawayOpenReceipt { operationId: string; sessionId: string; pickupToken: string; }
export interface CouponOffer { code: string; kind: 'fixed' | 'percentage'; value: number; minSubtotalMinor: number; }
export interface OrderHeader { id: string; sessionId: string; status: OrderStatus; currency: string; version: number; }
export interface OrderModifier { id: string; groupName: string; optionName: string; unitPrice: number; modifierOptionId?: string | null; }
export interface OrderLine { id: string; menuItemId: string; variantId: string | null; itemName: string; variantName: string | null; taxCategory: string; unitPrice: number; quantity: number; notes: string | null; modifiers: OrderModifier[]; lineTotal: number; }
export interface OrderDetails { order: OrderHeader; items: OrderLine[]; subtotal: number; }
export interface OrderPage { orders: OrderHeader[]; offset: number; limit: number; hasMore: boolean; billingMode?: string | null; unifiedDispatch?: boolean; consolidated?: boolean; }
export interface FirstOrderItem {
  operationId: string;
  itemId: string;
  menuItemId: string;
  quantity: number;
  notes: string | null;
  variantId: string | null;
  modifierOptionIds: string[];
  expectedLineTotal: number;
}
export interface FirstOrderItemReceipt { orderId: string; itemId: string; version: number; }
export interface SendOrderRound {
  operationId: string;
  version: number;
  expectedSubtotal: number;
  customerAcknowledged: boolean;
}
export interface OrderRoundReceipt { orderId: string; version: number; ticketIds: string[]; }
export interface AddOrderItem { itemId: string; menuItemId: string; version: number; quantity: number; notes: string | null; variantId?: string | null; modifierOptionIds?: string[]; expectedLineTotal?:number; }
export interface UpdateOrderItem { version: number; quantity: number; notes: string | null; }

export interface CustomizeOrderItem extends UpdateOrderItem { variantId: string | null; modifierOptionIds: string[]; expectedLineTotal?:number; }

export interface SessionOrderSummary { sessionId:string; currency:string; draftCount:number; confirmedCount:number; cancelledCount:number; completedCount:number; draftSubtotal:number; confirmedSubtotal:number; foodReadyCount?:number; sentCount?:number; servedCount?:number; missingTicket?:boolean; balanceDue?:number|null; paymentPending?:boolean; billIssued?:boolean; openedAt?:string|null; partiallyPaid?:boolean; }

export interface OrderAuditEvent { version:number; eventType:string; actorId:string; reason:string|null; occurredAt:string; }
export interface OrderAuditPage { events:OrderAuditEvent[]; offset:number; limit:number; hasMore:boolean; }
