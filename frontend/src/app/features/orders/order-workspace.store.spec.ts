import { HttpErrorResponse } from '@angular/common/http';
import { orderError, validOrderItem } from './order-workspace.store';
describe('Order workspace rules',()=>{
  it('validates integer quantities and notes',()=>{
    expect(validOrderItem(1,null)).toBeTrue();expect(validOrderItem(99,'a'.repeat(500))).toBeTrue();
    for(const q of [0,100,1.5,NaN])expect(validOrderItem(q,null)).toBeFalse();
    expect(validOrderItem(1,'a'.repeat(501))).toBeFalse();
  });
  it('requires refresh after conflict or ambiguous network failure',()=>{
    expect(orderError(new HttpErrorResponse({status:409}))).toContain('Refresh');
    expect(orderError(new HttpErrorResponse({status:0}))).toContain('Refresh');
  });
});
