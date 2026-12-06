import { recoveryKey, readRecovery } from './order-recovery';
describe('Draft recovery',()=>{
  it('isolates keys by user, tenant, outlet and session',()=>{
    const s={userId:'u',tenantId:'t',outletId:'o'};
    const key=recoveryKey(s,'s');
    expect(recoveryKey({...s,userId:'v'},'s')).not.toBe(key);
    expect(recoveryKey({...s,tenantId:'v'},'s')).not.toBe(key);
    expect(recoveryKey({...s,outletId:'v'},'s')).not.toBe(key);
    expect(recoveryKey(s,'v')).not.toBe(key);
  });
  it('accepts only UUID recovery records',()=>{
    const storage={getItem:()=> 'invalid'} as unknown as Storage;
    expect(readRecovery(storage,'k')).toBeNull();
    const id='12345678-1234-1234-1234-123456789abc';
    expect(readRecovery({getItem:()=>id} as unknown as Storage,'k')).toBe(id);
  });
});