/** What the server returns for a table's ticket. Mirrors DiningTicket in the backend. */
export interface TicketLine {
  itemId: string;
  menuItemId: string;
  variantId: string | null;
  itemName: string;
  variantName: string | null;
  quantity: number;
  notes: string | null;
  modifiers: string[];
  modifierOptionIds: string[];
  lineTotal: number;
  /** not_sent, queued, preparing, ready or served. */
  kitchenStatus: string;
}
export interface TicketKitchenTicket { id: string; stationId: string; stationName: string; status: string; version: number; }
/** A dish cancelled after it was sent. outcome is no_charge or charge. */
export interface TicketCancellation {
  itemId: string;
  itemName: string;
  quantity: number;
  reasonCode: string;
  note: string | null;
  outcome: string;
  kitchenStatus: string;
  at: string;
  requestedBy: string;
}
/** Print history of one kitchen ticket. More than one job means it was reprinted. */
export interface TicketPrint { ticketId: string; jobs: number; lastStatus: string; lastAt: string; }
export interface TicketRound {
  orderId: string;
  kotNumber: number;
  status: string;
  sentBy: string;
  sentAt: string | null;
  lines: TicketLine[];
  kitchenTickets: TicketKitchenTicket[];
  cancellations: TicketCancellation[];
  prints: TicketPrint[];
}
export interface DiningTicket {
  sessionId: string;
  sessionOpen: boolean;
  billIssued: boolean;
  billingMode?: 'legacy' | 'session' | null;
  ticketVersion: number;
  subtotal: number;
  unsentDraftCount: number;
  rounds: TicketRound[];
  waiterMemberId?: string | null;
  waiterName?: string | null;
  /** The dining area whose prices this visit pays. Null for takeaway and delivery. */
  areaId?: string | null;
  /** What the printed bill (or its split bills) comes to, with tax and discounts. Null until a bill is made. */
  billTotalMinor?: number | null;
}
export interface SendRoundResponse { replayed: boolean; ticket: DiningTicket; }

export interface SendRoundLineBody {
  lineId: string;
  menuItemId: string;
  variantId: string | null;
  modifierOptionIds: string[];
  quantity: number;
  notes: string | null;
  /** Only for an open price dish: the price staff typed, before add-ons. */
  unitPrice?: number;
  /** Custom name of an open item that is not on the menu. */
  openItemName?: string;
  /** Kitchen station for an open item. */
  stationId?: string;
}
export interface SendRoundBody {
  roundId: string;
  lines: SendRoundLineBody[];
  expectedSubtotal: number;
  print: boolean;
}

/** Refusal codes the server sends with a 4xx on a send. */
export type SendRefusal =
  | 'invalid_round' | 'round_conflict' | 'price_changed' | 'price_required' | 'item_unavailable' | 'not_on_sale'
  | 'no_station' | 'session_closed' | 'bill_issued';

export const CANCEL_REASONS = [
  { code: 'changed_mind', label: 'Guest changed mind' },
  { code: 'wrong_item', label: 'Wrong item' },
  { code: 'out_of_stock', label: 'Out of stock' },
  { code: 'long_wait', label: 'Long wait' },
  { code: 'quality_issue', label: 'Quality issue' },
  { code: 'other', label: 'Other' },
] as const;
export type CancelReason = typeof CANCEL_REASONS[number]['code'];

export interface CancelItemBody {
  operationId: string;
  quantity: number;
  reasonCode: CancelReason;
  note: string | null;
  outcome: 'no_charge' | 'charge';
  approverEmployeeId?: string;
  approverPin?: string;
}
/** Refusal codes the server sends with a 4xx on a cancel. */
export type CancelRefusal =
  | 'invalid_cancel' | 'approval_required' | 'approval_invalid' | 'already_cancelled' | 'not_cancellable'
  | 'operation_conflict' | 'session_closed' | 'bill_issued' | 'not_found';

/** Fills in lists an older API build leaves out, so the screen never fails while drawing a ticket. */
export function normaliseTicket(t: DiningTicket): DiningTicket {
  return { ...t, rounds: (t.rounds ?? []).map(r => ({
    ...r, lines: r.lines ?? [], kitchenTickets: r.kitchenTickets ?? [], cancellations: r.cancellations ?? [], prints: r.prints ?? [],
  })) };
}
