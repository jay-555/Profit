import { retryDelay, ORDER_COALESCE_MS } from './live-tables-realtime.service';
describe('Realtime retry configuration',()=>{
  it('bounds exponential retry delay',()=>{
    expect([0,1,2,3,4,20].map(retryDelay)).toEqual([2000,4000,8000,16000,30000,30000]);
  });
  it('uses a short fixed invalidation window',()=>expect(ORDER_COALESCE_MS).toBe(250));
});
