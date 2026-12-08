export interface RecoveryScope {userId:string;tenantId:string;outletId:string;}
export function recoveryKey(scope:RecoveryScope,session:string):string {
  return 'hos_order_create:'+JSON.stringify([scope.userId,scope.tenantId,scope.outletId,session]);
}
export function readRecovery(storage:Storage,key:string):string|null {
  const id=storage.getItem(key);
  return id&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)?id:null;
}
