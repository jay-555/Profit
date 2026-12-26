import { normalizeWaiterCustomer } from './waiter-customer-rules';
describe('Waiter customer normalization',()=>{
  it('normalizes Indian formats and optional names',()=>{
    for(const number of ['9876543210','98765 43210','91 9876543210','+91 (98765) 43210'])
      expect(normalizeWaiterCustomer(number,'  Rahul  ')).toEqual({phone:'+919876543210',name:'Rahul'});
    expect(normalizeWaiterCustomer('+44 7700 900123',' ')).toEqual({phone:'+447700900123',name:null});
  });
  it('rejects malformed input',()=>{
    for(const number of ['','123','+0123456789','abc9876543210','++919876543210','12345678901234567890'])
      expect(normalizeWaiterCustomer(number,'')).toBeNull();
    expect(normalizeWaiterCustomer('9876543210','x'.repeat(121))).toBeNull();
    expect(normalizeWaiterCustomer('9876543210','a\nb')).toBeNull();
  });
});
