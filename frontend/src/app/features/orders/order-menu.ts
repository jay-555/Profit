import { MenuCategory, MenuItem } from '../../core/models/menu.models';
import { OrderScope } from '../../core/models/order.models';
export interface EffectiveSelectionPrice {id:string;price:number;isAvailable:boolean}
/** What one dish, or one size of it, costs in one dining area. */
export interface AreaDishPrice {areaId:string;menuItemId:string;variantId:string|null;price:number}
/** What one dish, or one size of it, costs as takeaway or delivery at this outlet. The server has already picked the price that applies. */
export interface OrderTypeDishPrice {orderType:'takeaway'|'delivery';menuItemId:string;variantId:string|null;price:number}
/** A dish that cannot be ordered now: outside its timed menu (`servedAt` says when), or a combo with a sold-out part. */
export interface DishNotOnSale {menuItemId:string;servedAt:string|null}
export interface EffectivePrices {variants:EffectiveSelectionPrice[];options:EffectiveSelectionPrice[];areaPrices?:AreaDishPrice[];orderPrices?:OrderTypeDishPrice[];notOnSale?:DishNotOnSale[]}
/** Where an order is served: the dining area of its table, or packed for takeaway or delivery. */
export interface OrderPlace {areaId:string|null;packed:boolean;orderType?:'takeaway'|'delivery'}
export function browseMenu(categories:MenuCategory[],items:MenuItem[],scope:OrderScope,effective?:EffectivePrices){
  const variants=new Map(effective?.variants.map(v=>[v.id,v]));
  const options=new Map(effective?.options.map(v=>[v.id,v]));
  const apply=<T extends EffectiveSelectionPrice>(v:T,map:Map<string,EffectiveSelectionPrice>):T=>{
    const e=map.get(v.id);
    return e?{...v,price:e.price,isAvailable:v.isAvailable&&e.isAvailable}:effective?{...v,isAvailable:false}:v;
  };
  const notOnSale=new Map((effective?.notOnSale??[]).map(d=>[d.menuItemId,d]));
  const active=categories.filter(c=>c.tenantId===scope.tenantId&&c.isActive&&!c.archivedAt).sort((a,b)=>a.sortOrder-b.sortOrder);
  const ids=new Set(active.map(c=>c.id));
  return {categories:active,items:items.filter(i=>i.tenantId===scope.tenantId&&!i.archivedAt&&ids.has(i.categoryId)).map(i=>{
    const override=i.outletOverrides.find(o=>o.tenantId===scope.tenantId&&o.outletId===scope.outletId&&o.menuItemId===i.id);
    return {id:i.id,name:i.name,shortCode:i.shortCode?.trim()||null,categoryId:i.categoryId,description:i.description,dietaryType:i.dietaryType,
      price:override?.priceOverride??i.basePrice,
      /** The price is not fixed: staff enter it when adding the dish. `price` is then only a suggestion. */
      openPrice:i.isOpenPrice===true,
      available:i.isAvailable&&(override?.isEnabled??true)&&(override?.isAvailable??true)&&!notOnSale.has(i.id),
      /** When a dish on a timed menu is served, such as "Breakfast 07:00 to 11:00". Set only while it is not on sale. */
      servedAt:notOnSale.get(i.id)?.servedAt??null,
      packingCharge:i.packingCharge??0,
      variants:i.variants.filter(v=>v.tenantId===scope.tenantId&&v.menuItemId===i.id).map(v=>apply(v,variants)).sort((a,b)=>a.sortOrder-b.sortOrder),
      groups:i.modifierGroups.filter(g=>g.tenantId===scope.tenantId&&g.menuItemId===i.id).sort((a,b)=>a.sortOrder-b.sortOrder).map(g=>({...g,options:g.options.filter(o=>o.tenantId===scope.tenantId&&o.modifierGroupId===g.id).map(o=>apply(o,options)).sort((a,b)=>a.sortOrder-b.sortOrder)})),
      requiresSelection:i.variants.length>0||i.modifierGroups.length>0};
  })};
}

/** The menu as one place pays for it: its area's own prices, or those for takeaway or delivery, and packing charges only on packed orders. */
export function menuAt<T extends {id:string;price:number;packingCharge:number;variants:{id:string;price:number}[]}>(items:T[],place:OrderPlace,areaPrices:AreaDishPrice[],orderPrices:OrderTypeDishPrice[]=[]):T[]{
  const own=place.packed?orderPrices.filter(p=>p.orderType===place.orderType):areaPrices.filter(p=>p.areaId===place.areaId);
  const prices=new Map(own.map(p=>[`${p.menuItemId}/${p.variantId??''}`,p.price]));
  return items.map(i=>({...i,price:prices.get(i.id+'/')??i.price,packingCharge:place.packed?i.packingCharge:0,
    variants:i.variants.map(v=>({...v,price:prices.get(`${i.id}/${v.id}`)??v.price}))}));
}

/** Waiter-specific fail-closed projection. Legacy POS retains its existing catalog contract. */
export function browseWaiterMenu(categories:MenuCategory[],items:MenuItem[],scope:OrderScope,effective:EffectivePrices){
  const money=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-6;
  const unique=(rows:readonly {id:string}[])=>new Set(rows.map(x=>x.id)).size===rows.length;
  if(!Array.isArray(categories)||!Array.isArray(items)||!effective||!Array.isArray(effective.variants)||!Array.isArray(effective.options)||
    ![effective.variants,effective.options].every(rows=>rows.every(x=>!!x&&typeof x.id==='string'&&money(x.price)&&typeof x.isAvailable==='boolean')&&unique(rows))||
    ![...(effective.areaPrices??[]),...(effective.orderPrices??[])].every(p=>money(p.price)))
    throw new Error('Invalid effective menu pricing.');
  const scopedCategories=categories.filter(c=>c?.tenantId===scope.tenantId);
  const scopedItems=items.filter(i=>i?.tenantId===scope.tenantId);
  if(!unique(scopedCategories)||!unique(scopedItems))throw new Error('Duplicate menu records.');
  const safe=scopedItems.filter(i=>{
    if(!Array.isArray(i.variants)||!Array.isArray(i.modifierGroups)||!Array.isArray(i.outletOverrides)||!money(i.basePrice)||
       typeof i.isAvailable!=='boolean'||typeof i.name!=='string'||!i.name.trim())return false;
    const overrides=i.outletOverrides.filter(o=>o?.tenantId===scope.tenantId&&o.outletId===scope.outletId&&o.menuItemId===i.id);
    return overrides.length<=1&&overrides.every(o=>(o.priceOverride===null||money(o.priceOverride))&&typeof o.isEnabled==='boolean'&&typeof o.isAvailable==='boolean')&&
      unique(i.variants)&&unique(i.modifierGroups)&&i.variants.every(v=>v.tenantId===scope.tenantId&&v.menuItemId===i.id&&money(v.price)&&typeof v.isAvailable==='boolean')&&
      i.modifierGroups.every(g=>g.tenantId===scope.tenantId&&g.menuItemId===i.id&&Number.isInteger(g.minSelections)&&Number.isInteger(g.maxSelections)&&g.minSelections>=0&&g.maxSelections>=g.minSelections&&Array.isArray(g.options)&&unique(g.options)&&g.options.every(o=>o.tenantId===scope.tenantId&&o.modifierGroupId===g.id&&money(o.price)&&typeof o.isAvailable==='boolean'))&&
      unique(i.modifierGroups.flatMap(g=>g.options));
  });
  const projected=browseMenu(scopedCategories,safe,scope,effective);
  return {...projected,items:projected.items.map(i=>({...i,available:i.available&&(!i.variants.length||i.variants.some(v=>v.isAvailable))&&i.groups.every(g=>g.options.filter(o=>o.isAvailable).length>=g.minSelections)}))};
}
