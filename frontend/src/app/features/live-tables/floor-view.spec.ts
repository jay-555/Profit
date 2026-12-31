import { TestBed } from '@angular/core/testing';
import { LiveTable } from '../../core/tenant/live-tables.service';
import { SessionOrderSummary } from '../../core/models/order.models';
import { cardState, matchesTable, matchesView } from './floor-view';
import { TableCardComponent } from './table-card.component';

describe('floor view', () => {
  const free: LiveTable = { tableId: 't1', areaId: 'a', areaName: 'Ground Floor', label: 'T01', seats: 4, status: 'available', version: 1, sessionId: null, guestCount: null };
  const busy: LiveTable = { ...free, tableId: 't2', label: 'T02', status: 'occupied', sessionId: 's', guestCount: 2 };
  const summary = (over: Partial<SessionOrderSummary> = {}) => ({ sessionId: 's', confirmedCount: 1, completedCount: 0, draftSubtotal: 0, ...over }) as SessionOrderSummary;

  it('names what a card shows, treating an unknown or empty visit as running', () => {
    expect(cardState(free, undefined)).toBe('available');
    expect(cardState(busy, undefined)).toBe('running');
    expect(cardState(busy, summary({ confirmedCount: 0 }))).toBe('running');
    expect(cardState(busy, summary({ billIssued: true }))).toBe('bill_printed');
    expect(cardState(busy, summary({ foodReadyCount: 1 }))).toBe('food_ready');
  });

  it('filters by occupancy or by progress', () => {
    expect(matchesView('all', free, undefined)).toBeTrue();
    expect(matchesView('occupied', free, undefined)).toBeFalse();
    expect(matchesView('occupied', busy, summary({ billIssued: true }))).toBeTrue();
    expect(matchesView('bill_printed', busy, summary({ billIssued: true }))).toBeTrue();
    expect(matchesView('running', busy, summary({ billIssued: true }))).toBeFalse();
    expect(matchesTable(free, ' t01 ')).toBeTrue();
    expect(matchesTable(free, 'ground')).toBeTrue();
  });

  it('shows only the money it is given', () => {
    const fixture = TestBed.createComponent(TableCardComponent);
    fixture.componentRef.setInput('label', 'T02');
    fixture.componentRef.setInput('seats', 4);
    fixture.componentRef.setInput('state', 'running');
    fixture.componentRef.setInput('stateLabel', 'Running');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('T02');
    expect(root.textContent).toContain('4 seats');
    expect(root.querySelector('.tile-amount')).toBeNull();
    fixture.componentRef.setInput('amount', '₹420');
    fixture.detectChanges();
    expect(root.querySelector('.tile-amount')?.textContent).toBe('₹420');
  });
});
