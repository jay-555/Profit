import { cancellationReason } from './order-cancellation';
describe('cancellation reason',()=>{
  it('requires a known preset and explanation for Other',()=>{
    expect(cancellationReason('','note')).toBeNull();
    expect(cancellationReason('Other','  ')).toBeNull();
    expect(cancellationReason('Other','  Custom reason  ')).toBe('Custom reason');
  });
  it('combines preset and details within the server limit',()=>{
    expect(cancellationReason('Duplicate order','  entered twice ')).toBe('Duplicate order: entered twice');
    expect(cancellationReason('Other','a'.repeat(500))).toBe('a'.repeat(500));
    expect(cancellationReason('Duplicate order','a'.repeat(500))).toBeNull();
    expect(cancellationReason('Other','bad\nreason')).toBeNull();
  });
});
