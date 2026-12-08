import { MenuCategory, MenuItem } from '../../core/models/menu.models';
import { OrderScope } from '../../core/models/order.models';
export interface EffectiveSelectionPrice {id:string;price:number;isAvailable:boolean}
export interface EffectivePrices {variants:EffectiveSelectionPrice[];options:EffectiveSelectionPrice[]}
export function browseMenu(categories:MenuCategory[],items:MenuItem[],scope:OrderScope,effective?:EffectivePrices){
  const variants=new Map(effective?.variants.map(v=>[v.id,v]));
  const options=new Map(effective?.options.map(v=>[v.id,v]));
  const apply=<T extends EffectiveSelectionPrice>(v:T,map:Map<string,EffectiveSelectionPrice>):T=>{
    const e=map.get(v.id);
    return e?{...v,price:e.price,isAvailable:v.isAvailable&&e.isAvailable}:effective?{...v,isAvailable:false}:v;
  };
  const active=categories.filter(c=>c.tenantId===scope.tenantId&&c.isActive&&!c.archivedAt).sort((a,b)=>a.sortOrder-b.sortOrder);
  const ids=new Set(active.map(c=>c.id));
  return {categories:active,items:items.filter(i=>i.tenantId===scope.tenantId&&!i.archivedAt&&ids.has(i.categoryId)).map(i=>{
    const override=i.outletOverrides.find(o=>o.tenantId===scope.tenantId&&o.outletId===scope.outletId&&o.menuItemId===i.id);
    return {id:i.id,name:i.name,categoryId:i.categoryId,description:i.description,dietaryType:i.dietaryType,
      price:override?.priceOverride??i.basePrice,
      available:i.isAvailable&&(override?.isEnabled??true)&&(override?.isAvailable??true),
      variants:i.variants.filter(v=>v.tenantId===scope.tenantId&&v.menuItemId===i.id).map(v=>apply(v,variants)).sort((a,b)=>a.sortOrder-b.sortOrder),
      groups:i.modifierGroups.filter(g=>g.tenantId===scope.tenantId&&g.menuItemId===i.id).sort((a,b)=>a.sortOrder-b.sortOrder).map(g=>({...g,options:g.options.filter(o=>o.tenantId===scope.tenantId&&o.modifierGroupId===g.id).map(o=>apply(o,options)).sort((a,b)=>a.sortOrder-b.sortOrder)})),
      requiresSelection:i.variants.length>0||i.modifierGroups.length>0};
  })};
}
