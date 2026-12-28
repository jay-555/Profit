import { aggregateSummaries, uniqueSessions } from './session-summary';
describe('session summary',()=>{
 const row={sessionId:'a',currency:'INR',draftCount:1,confirmedCount:2,cancelledCount:1,completedCount:0,draftSubtotal:300,confirmedSubtotal:1200};
 it('deduplicates linked occupied tables',()=>expect(uniqueSessions([{sessionId:'a',status:'occupied'},{sessionId:'a',status:'occupied'},{sessionId:null,status:'available'}])).toEqual(['a']));
 it('counts active snapshots only',()=>expect(aggregateSummaries(['a'],[row])).toEqual({orders:3,subtotal:1500}));
 it('rejects missing, duplicate and unsupported summaries',()=>{
 expect(aggregateSummaries(['a'],[])).toBeNull();
 expect(aggregateSummaries(['a'],[row,row])).toBeNull();
 expect(aggregateSummaries(['a'],[{...row,currency:'USD'}])).toBeNull();
 });
 it('rejects malformed counts, nonfinite or negative amounts and inconsistent zero counts',()=>{
   for(const bad of [{...row,draftCount:-1},{...row,confirmedCount:1.5},{...row,cancelledCount:NaN},{...row,draftSubtotal:Infinity},{...row,confirmedSubtotal:-1},{...row,draftCount:0},{...row,confirmedSubtotal:undefined}])
     expect(aggregateSummaries(['a'],[bad as typeof row])).toBeNull();
 });
 it('adds stored subtotals in paise and excludes cancelled/completed counts',()=>{
   expect(aggregateSummaries(['a','b'],[{...row,draftSubtotal:.1,confirmedSubtotal:.2,completedCount:8},{...row,sessionId:'b',draftSubtotal:.3,confirmedSubtotal:.4}])).toEqual({orders:6,subtotal:1});
 });
 it('supports empty floors',()=>expect(aggregateSummaries([],[])).toEqual({orders:0,subtotal:0}));
});

import { kitchenProgress, tileState } from './session-summary';
describe('Floor tile state', () => {
  const row = (over: Partial<Parameters<typeof tileState>[0]> = {}) => ({ confirmedCount: 0, completedCount: 0, foodReadyCount: 0, billIssued: false, ...over });
  it('says No items yet until something is sent', () => expect(tileState(row())).toBe('empty'));
  it('says Running once something is sent', () => expect(tileState(row({ confirmedCount: 2 }))).toBe('running'));
  it('says Food ready when the kitchen has finished something', () => expect(tileState(row({ confirmedCount: 2, foodReadyCount: 1 }))).toBe('food_ready'));
  it('requires a complete set of live served tickets and keeps a new draft visible', () => {
    const served = row({confirmedCount: 2, sentCount: 2, servedCount: 2});
    expect(tileState(served)).toBe('served');
    expect(tileState({...served, missingTicket: true})).toBe('running');
    expect(tileState({...served, servedCount: 1})).toBe('running');
    expect(tileState({...served, servedCount: 1, foodReadyCount: 1})).toBe('food_ready');
    expect(tileState({...served, billIssued: true})).toBe('bill_printed');
    expect(tileState({...served, sentCount: 0, servedCount: 0})).toBe('empty');
    expect(tileState({...served, sentCount: 0, servedCount: 0, draftSubtotal: 110})).toBe('not_sent');
    expect(kitchenProgress(3, 1, 1)).toBe('1 preparing · 1 ready · 1 served');
    expect(kitchenProgress(2, 0, 2)).toBe('2 served');
  });
  it('says Bill printed over everything else', () => expect(tileState(row({ confirmedCount: 2, foodReadyCount: 1, billIssued: true }))).toBe('bill_printed'));
  it('treats completed rounds as a printed bill for older servers that send no bill flag', () => expect(tileState({ confirmedCount: 0, completedCount: 1 })).toBe('bill_printed'));
});

describe('Floor tile label', () => {
  it('says Partially paid when the bill has a part payment', () => {
    const label = (row: { partiallyPaid?: boolean; confirmedCount: number; completedCount: number; foodReadyCount: number; billIssued: boolean }) =>
      row.partiallyPaid ? 'Partially paid' : (row.billIssued || row.completedCount > 0 ? 'Bill printed' : 'Running');
    expect(label({ confirmedCount: 1, completedCount: 0, foodReadyCount: 0, billIssued: true, partiallyPaid: true })).toBe('Partially paid');
    expect(label({ confirmedCount: 1, completedCount: 0, foodReadyCount: 0, billIssued: true })).toBe('Bill printed');
  });
});

import { elapsedLabel } from './session-summary';
describe('Live table extras', () => {
  it('says Not sent when items were added on an older screen but nothing is in the kitchen', () =>
    expect(tileState({ confirmedCount: 0, completedCount: 0, draftSubtotal: 250 })).toBe('not_sent'));
  it('prefers Running once something is sent', () =>
    expect(tileState({ confirmedCount: 1, completedCount: 0, draftSubtotal: 250 })).toBe('running'));
  it('shows how long a table has been open', () => {
    const now = Date.parse('2026-12-20T12:00:00Z');
    expect(elapsedLabel('2026-12-20T11:55:00Z', now)).toBe('5 min');
    expect(elapsedLabel('2026-12-20T10:40:00Z', now)).toBe('1 h 20 min');
    expect(elapsedLabel('2026-12-20T12:05:00Z', now)).toBe('0 min');
    expect(elapsedLabel('2026-12-19T12:00:00Z', now)).toBe('1 d');
    expect(elapsedLabel('2026-12-17T03:45:00Z', now)).toBe('3 d 8 h');
    expect(elapsedLabel(null, now)).toBe('');
    expect(elapsedLabel('nonsense', now)).toBe('');
  });
});
