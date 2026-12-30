import { HistoricalBill,billLabel,claimHistoryLoad, historyParams, releaseHistoryLoad, validHistoryPage } from './invoice-history.component';
describe('Invoice history validation',()=>{
 it('uses Indian calendar day boundaries and exact number',()=>{const p=historyParams({number:' TEST/1 ',from:'2026-12-09',to:'2026-12-09',status:'paid'},0,25)!;expect(p.get('number')).toBe('TEST/1');expect(p.get('from')).toBe('2026-12-08T18:30:00.000Z');expect(p.get('to')).toBe('2026-12-09T18:30:00.000Z');});
 it('searches by the customer mobile number in the server format and rejects a bad one',()=>{const f={number:'',from:'',to:'',status:''};expect(historyParams({...f,phone:'98765 43210'},0,25)!.get('phone')).toBe('+919876543210');expect(historyParams({...f,phone:''},0,25)!.has('phone')).toBeFalse();expect(historyParams({...f,phone:'12'},0,25)).toBeNull();});
 it('rejects invalid dates, status and page size',()=>{const f={number:'',from:'2026-02-30',to:'',status:''};expect(historyParams(f,0,25)).toBeNull();expect(historyParams({...f,from:'',status:'unknown'},0,25)).toBeNull();expect(historyParams({...f,from:''},0,101)).toBeNull();});
 it('names free bills and the bills they replaced',()=>{const b={status:'paid'} as HistoricalBill;expect(billLabel(b)).toBe('Paid');expect(billLabel({...b,complimentary:true})).toBe('Complimentary');expect(billLabel({...b,status:'issued',replaced:true})).toBe('Replaced');});
 it('rejects malformed page responses',()=>{expect(validHistoryPage({bills:[],offset:0,limit:25,hasMore:true},0,25)).toBeFalse();expect(validHistoryPage({bills:[],offset:0,limit:25,hasMore:false},0,25)).toBeTrue();});
 it('keeps one invoice request when a live refresh arrives early',()=>{
  const started=claimHistoryLoad({busy:false,queued:false});
  expect(started).toEqual({gate:{busy:true,queued:false},start:true});
  const waiting=claimHistoryLoad({busy:true,queued:false});
  expect(waiting).toEqual({gate:{busy:true,queued:true},start:false});
  expect(releaseHistoryLoad(waiting.gate)).toEqual({gate:{busy:false,queued:false},again:true});
  expect(releaseHistoryLoad({busy:true,queued:false})).toEqual({gate:{busy:false,queued:false},again:false});
 });
});
