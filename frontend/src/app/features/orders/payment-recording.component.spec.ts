import { parseTender,validLedger } from './payment-recording.component';
describe('POS payment validation',()=>{
 it('converts decimal rupees exactly to paise',()=>{expect(parseTender('1000')).toBe(100000);expect(parseTender('871.50')).toBe(87150);expect(parseTender('0.01')).toBe(1);});
 it('rejects malformed, negative, fractional paise and out-of-range tender',()=>{for(const v of ['','-1','1e3','1.001',' 1','1000000001'])expect(parseTender(v)).toBeNull();});
 it('rejects inconsistent ledger balances',()=>{const l={billId:'a',currency:'INR',status:'issued',version:0,totalMinor:100,paidMinor:0,remainingMinor:100,payments:[]};expect(validLedger(l,'a',100)).toBeTrue();expect(validLedger({...l,remainingMinor:99},'a',100)).toBeFalse();expect(validLedger({...l,status:'paid'},'a',100)).toBeFalse();});
});
