import { historyParams, validHistoryPage } from './invoice-history.component';
describe('Invoice history validation',()=>{
 it('uses Indian calendar day boundaries and exact number',()=>{const p=historyParams({number:' TEST/1 ',from:'2026-12-09',to:'2026-12-09',status:'paid'},0,25)!;expect(p.get('number')).toBe('TEST/1');expect(p.get('from')).toBe('2026-12-08T18:30:00.000Z');expect(p.get('to')).toBe('2026-12-09T18:30:00.000Z');});
 it('rejects invalid dates, status and page size',()=>{const f={number:'',from:'2026-02-30',to:'',status:''};expect(historyParams(f,0,25)).toBeNull();expect(historyParams({...f,from:'',status:'unknown'},0,25)).toBeNull();expect(historyParams({...f,from:''},0,101)).toBeNull();});
 it('rejects malformed page responses',()=>{expect(validHistoryPage({bills:[],offset:0,limit:25,hasMore:true},0,25)).toBeFalse();expect(validHistoryPage({bills:[],offset:0,limit:25,hasMore:false},0,25)).toBeTrue();});
});
