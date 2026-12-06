import { retryDelay } from './live-tables-realtime.service';
describe('live table reconnect delay',()=>{
 it('backs off after consecutive failures',()=>{expect([0,1,2,3,4].map(retryDelay)).toEqual([2000,4000,8000,16000,30000]);});
 it('caps repeated retries at thirty seconds',()=>{expect(retryDelay(100)).toBe(30000);});
});
