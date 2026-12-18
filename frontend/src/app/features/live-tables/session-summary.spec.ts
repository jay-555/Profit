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
