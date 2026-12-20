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
export interface TicketRound {
  orderId: string;
  kotNumber: number;
  status: string;
  sentBy: string;
  sentAt: string | null;
  lines: TicketLine[];
  kitchenTickets: TicketKitchenTicket[];
}
export interface DiningTicket {
  sessionId: string;
  sessionOpen: boolean;
  billIssued: boolean;
  ticketVersion: number;
  subtotal: number;
  unsentDraftCount: number;
  rounds: TicketRound[];
}
export interface SendRoundResponse { replayed: boolean; ticket: DiningTicket; }

export interface SendRoundLineBody {
  lineId: string;
  menuItemId: string;
  variantId: string | null;
  modifierOptionIds: string[];
  quantity: number;
  notes: string | null;
}
export interface SendRoundBody {
  roundId: string;
  lines: SendRoundLineBody[];
  expectedSubtotal: number;
  print: boolean;
}

/** Refusal codes the server sends with a 4xx on a send. */
export type SendRefusal =
  | 'invalid_round' | 'round_conflict' | 'price_changed' | 'item_unavailable'
  | 'no_station' | 'session_closed' | 'bill_issued';
