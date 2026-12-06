import { validAuditPage } from './order-audit';
import { OrderAuditPage } from '../../core/models/order.models';
describe('Malformed audit responses',()=>{
  it('rejects null entries without throwing',()=>{
    const page={offset:0,limit:50,hasMore:false,events:[null]} as unknown as OrderAuditPage;
    expect(validAuditPage(page,0,50)).toBeFalse();
  });
});
