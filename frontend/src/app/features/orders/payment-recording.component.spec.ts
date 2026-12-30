import { parseTender,validLedger } from './payment-recording.component';
describe('POS payment validation',()=>{
 it('converts decimal rupees exactly to paise',()=>{expect(parseTender('1000')).toBe(100000);expect(parseTender('871.50')).toBe(87150);expect(parseTender('0.01')).toBe(1);});
 it('rejects malformed, negative, fractional paise and out-of-range tender',()=>{for(const v of ['','-1','1e3','1.001',' 1','1000000001'])expect(parseTender(v)).toBeNull();});
 it('rejects inconsistent ledger balances',()=>{const l={billId:'a',currency:'INR',status:'issued',version:0,totalMinor:100,paidMinor:0,remainingMinor:100,payments:[]};expect(validLedger(l,'a',100)).toBeTrue();expect(validLedger({...l,remainingMinor:99},'a',100)).toBeFalse();expect(validLedger({...l,status:'paid'},'a',100)).toBeFalse();});
 it('accepts a free bill, which is paid without a payment',()=>{const l={billId:'a',currency:'INR',status:'paid',version:1,totalMinor:0,paidMinor:0,remainingMinor:0,payments:[]};expect(validLedger(l,'a',0)).toBeTrue();expect(validLedger({...l,version:2},'a',0)).toBeFalse();expect(validLedger({...l,totalMinor:100,remainingMinor:100},'a',100)).toBeFalse();});
 it('checks each balance across split payments',()=>{
  const billId=crypto.randomUUID();
  const first={id:crypto.randomUUID(),billId,operationId:crypto.randomUUID(),method:0,amountMinor:20000,
   cashTenderedMinor:25000,changeMinor:5000,remainingMinor:41950,resultingBillVersion:1,
   recordedBy:crypto.randomUUID(),recordedAt:new Date().toISOString()};
  const ledger={billId,currency:'INR',status:'partially_paid',version:1,totalMinor:61950,
   paidMinor:20000,remainingMinor:41950,payments:[first]};
  expect(validLedger(ledger,billId,61950)).toBeTrue();
  const second={...first,id:crypto.randomUUID(),operationId:crypto.randomUUID(),method:1,amountMinor:41950,
   cashTenderedMinor:null,changeMinor:0,remainingMinor:0,resultingBillVersion:2};
  const paid={...ledger,status:'paid',version:2,paidMinor:61950,remainingMinor:0,payments:[first,second]};
  expect(validLedger(paid,billId,61950)).toBeTrue();
  expect(validLedger({...paid,payments:[{...first,remainingMinor:0},second]},billId,61950)).toBeFalse();
 });
});

describe('Verified payment ledger compatibility',()=>{
  for(const method of [4,5,6,7,8,9]) {
    it('reads payment method '+method,()=>{
      const billId=crypto.randomUUID();
      const payment={id:crypto.randomUUID(),billId,operationId:crypto.randomUUID(),recordedBy:crypto.randomUUID(),
        recordedAt:new Date().toISOString(),method,amountMinor:100,cashTenderedMinor:null,changeMinor:0,
        remainingMinor:0,resultingBillVersion:1};
      const ledger={billId,currency:'INR',status:'paid',version:1,totalMinor:100,paidMinor:100,remainingMinor:0,payments:[payment]};
      expect(validLedger(ledger,billId,100)).toBeTrue();
      expect(validLedger({...ledger,payments:[{...payment,method:99}]},billId,100)).toBeFalse();
    });
  }
});
