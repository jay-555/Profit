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
 it('supports empty floors',()=>expect(aggregateSummaries([],[])).toEqual({orders:0,subtotal:0}));
});
