import type { LiveTable } from '../../core/tenant/live-tables.service';
import type { SessionOrderSummary } from '../../core/models/order.models';
import { tileState } from './session-summary';

/** What one card says about its table. An occupied table with nothing on it yet counts as running. */
export type CardState = 'available' | 'running' | 'not_sent' | 'food_ready' | 'served' | 'bill_printed';
export type FloorView = 'all' | 'occupied' | CardState;

export const STATE_LABEL: Record<CardState, string> = {
  available: 'Available', running: 'Running', not_sent: 'Not sent', food_ready: 'Food ready', served: 'Served', bill_printed: 'Bill printed'
};

export function cardState(table: LiveTable, summary: SessionOrderSummary | undefined): CardState {
  if (table.status === 'available') return 'available';
  const state = summary ? tileState(summary) : 'running';
  return state === 'empty' ? 'running' : state;
}

export function matchesView(view: FloorView, table: LiveTable, summary: SessionOrderSummary | undefined): boolean {
  if (view === 'all') return true;
  return view === 'occupied' ? table.status === 'occupied' : cardState(table, summary) === view;
}

export function matchesTable(table: LiveTable, query: string): boolean {
  const value = query.trim().toLowerCase();
  return table.label.toLowerCase().includes(value) || table.areaName.toLowerCase().includes(value);
}
