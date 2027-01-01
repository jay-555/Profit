import { CustomDish, validCustomization, estimatedTotal } from './order-customization';
describe('Order customization',()=>{
  const item={available:true,price:100,variants:[{id:'v',price:200,isAvailable:true}],groups:[{id:'g',minSelections:1,maxSelections:1,options:[{id:'a',modifierGroupId:'g',price:25,isAvailable:true},{id:'b',modifierGroupId:'g',price:30,isAvailable:false}]}]} as CustomDish;
  it('requires available variant and group selection',()=>{
    expect(validCustomization(item,null,['a'],1,'')).toBeFalse();
    expect(validCustomization(item,'v',[],1,'')).toBeFalse();
    expect(validCustomization(item,'v',['b'],1,'')).toBeFalse();
    expect(validCustomization(item,'v',['a','a'],1,'')).toBeFalse();
    expect(validCustomization(item,'v',['a'],2,'')).toBeTrue();
    expect(estimatedTotal(item,'v',['a'],2)).toBe(450);
    expect(estimatedTotal({...item,packingCharge:10},'v',['a'],2)).toBe(470);
  });
  it('rejects unavailable dishes, oversized notes and wrong variants',()=>{
    expect(validCustomization({...item,available:false},'v',['a'],1,'')).toBeFalse();
    expect(validCustomization(item,'v',['a'],1,'x'.repeat(501))).toBeFalse();
    expect(validCustomization(item,'wrong',['a'],1,'')).toBeFalse();
    expect(validCustomization(item,'v',['a'],99,'x'.repeat(500))).toBeTrue();
    expect(validCustomization(item,'v',['a'],100,'')).toBeFalse();
  });
  it('rejects unknown options and invalid quantities',()=>{
    expect(validCustomization(item,'v',['a','unknown'],1,'')).toBeFalse();
    expect(validCustomization(item,'v',['a'],0,'')).toBeFalse();
    expect(validCustomization(item,'v',['a'],1.5,'')).toBeFalse();
  });
});
