import { OpeningIdentityStore, matchesOpeningReceipt } from './waiter-opening-identity';
describe('Opening operation identity',()=>{
  const table='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222';
  it('retains UUID for same scope and blocks different unresolved table/version',()=>{
    const store=new OpeningIdentityStore(),first=store.acquire('a','tenant','outlet',table,0)!;
    expect(first.operationId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(store.acquire('a','tenant','outlet',table,0)).toBe(first);
    expect(store.acquire('a','tenant','outlet',table,1)).toBeNull();
    expect(store.acquire('a','tenant','other',table,0)).toBeNull();
    store.discardOutside('b');
    expect(store.acquire('b','tenant','outlet',table,0)?.operationId).not.toBe(first.operationId);
  });
  it('validates all receipt identity fields and resulting version',()=>{
    const op=new OpeningIdentityStore().acquire('a','t','o',table,0)!.operationId;
    const r={operationId:op,tableId:table,sessionId:session,version:1};
    expect(matchesOpeningReceipt(r,op,table,0)).toBeTrue();
    for(const bad of [null,{...r,operationId:session},{...r,tableId:session},{...r,sessionId:''},{...r,version:2}])
      expect(matchesOpeningReceipt(bad,op,table,0)).toBeFalse();
  });
});
