import { browseMenu } from './order-menu';
export type CustomDish=ReturnType<typeof browseMenu>['items'][number];
export function validCustomization(item:CustomDish,variant:string|null,ids:string[],quantity:number,notes:string){
  if(!item.available||!Number.isInteger(quantity)||quantity<1||quantity>99||notes.length>500||ids.length>100||new Set(ids).size!==ids.length)return false;
  if(item.variants.length?!item.variants.some(v=>v.id===variant&&v.isAvailable):variant!==null)return false;
  const selected=item.groups.flatMap(g=>g.options.filter(o=>ids.includes(o.id)&&o.isAvailable));
  return selected.length===ids.length&&item.groups.every(g=>{
    const n=selected.filter(o=>o.modifierGroupId===g.id).length;
    return n>=g.minSelections&&n<=g.maxSelections;
  });
}
export function estimatedTotal(item:CustomDish,variant:string|null,ids:string[],quantity:number){
  const price=item.variants.find(v=>v.id===variant)?.price??item.price;
  return (Math.round(price*100)+Math.round((item.packingCharge??0)*100)+item.groups.flatMap(g=>g.options).filter(o=>ids.includes(o.id)).reduce((sum,o)=>sum+Math.round(o.price*100),0))*quantity/100;
}
