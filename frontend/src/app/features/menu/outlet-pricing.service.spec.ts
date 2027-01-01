import { parseOverride } from './outlet-pricing.service';
describe('outlet pricing input',()=>{
  it('inherits blank and preserves zero',()=>{expect(parseOverride('')).toBeNull();expect(parseOverride('0')).toBe(0);});
  it('rejects invalid precision and range',()=>{for(const v of ['-1','1.001','100000000','NaN','1e2'])expect(parseOverride(v)).toBeUndefined();});
  it('accepts paise and maximum',()=>{expect(parseOverride('49.50')).toBe(49.5);expect(parseOverride('99999999.99')).toBe(99999999.99);});
});
