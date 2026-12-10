import { recoveryKey, readRecovery, waiterDraftChoice } from './order-recovery';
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
describe('Waiter draft selection',()=>{
  const row={id:'draft',sessionId:'s',status:'draft'};
  const page={orders:[row],offset:0,hasMore:false};
  it('resumes only an unambiguous complete session page',()=>{
    expect(waiterDraftChoice(page,'s')).toEqual({kind:'resume',id:'draft'});
    expect(waiterDraftChoice({...page,orders:[]},'s')).toEqual({kind:'create'});
    expect(waiterDraftChoice({...page,orders:[row,{...row,id:'other'}]},'s').kind).toBe('choose');
    expect(waiterDraftChoice({...page,hasMore:true},'s').kind).toBe('choose');
    expect(waiterDraftChoice({...page,offset:50},'s').kind).toBe('choose');
    expect(waiterDraftChoice(page,'foreign').kind).toBe('choose');
    expect(waiterDraftChoice({...page,orders:[row,row]},'s').kind).toBe('choose');
  });
});
