import { auditLabel, validAuditPage } from './order-audit';
describe('order audit',()=>{
 const event={version:0,eventType:'created',actorId:'actor',reason:null,occurredAt:'2026-12-06T10:00:00Z'};
 it('validates pagination and ordered versions',()=>{
  const page={offset:0,limit:50,hasMore:false,events:[event]};
  expect(validAuditPage(page,0,50)).toBeTrue();
  expect(validAuditPage(page,50,50)).toBeFalse();
  expect(validAuditPage({...page,events:[event,event]},0,50)).toBeFalse();
  expect(validAuditPage({...page,hasMore:true},0,50)).toBeFalse();
 });
 it('labels known and unknown events without inventing details',()=>{
  expect(auditLabel('cancelled')).toBe('Order cancelled');
  expect(auditLabel('unknown')).toBe('Order event');
 });
});
