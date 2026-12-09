import { addDemoLine, DEMO_MENU } from './pos-demo.data';
describe('POS demo cart',()=>{
 it('merges identical items without mutating input',()=>{const item=DEMO_MENU.find(i=>i.id==='dal')!;const first=addDemoLine([],item);const next=addDemoLine(first,item);expect(first[0].quantity).toBe(1);expect(next[0].quantity).toBe(2);expect(next[0].unit).toBe(190);});
 it('keeps variants and extras distinct and calculates sample prices',()=>{const item=DEMO_MENU[0];const a=addDemoLine([],item,0);const b=addDemoLine(a,item,1,['Extra paneer']);expect(b.length).toBe(2);expect(b[1].unit).toBe(380);expect(b[0].unit).toBe(240);});
 it('rejects unavailable and invalid selections',()=>{expect(addDemoLine([],DEMO_MENU.find(i=>i.unavailable)!)).toEqual([]);expect(addDemoLine([],DEMO_MENU[0],99)).toEqual([]);});
});
