import { MenuCategory, MenuItem } from '../../core/models/menu.models';
import { OrderScope } from '../../core/models/order.models';
export function browseMenu(categories:MenuCategory[],items:MenuItem[],scope:OrderScope){
  const active=categories.filter(c=>c.tenantId===scope.tenantId&&c.isActive&&!c.archivedAt).sort((a,b)=>a.sortOrder-b.sortOrder);
  const ids=new Set(active.map(c=>c.id));
  return {categories:active,items:items.filter(i=>i.tenantId===scope.tenantId&&!i.archivedAt&&ids.has(i.categoryId)).map(i=>{
    const override=i.outletOverrides.find(o=>o.tenantId===scope.tenantId&&o.outletId===scope.outletId&&o.menuItemId===i.id);
    return {id:i.id,name:i.name,categoryId:i.categoryId,description:i.description,dietaryType:i.dietaryType,
      price:override?.priceOverride??i.basePrice,
      available:i.isAvailable&&(override?.isEnabled??true)&&(override?.isAvailable??true),
      variants:i.variants.filter(v=>v.tenantId===scope.tenantId&&v.menuItemId===i.id).sort((a,b)=>a.sortOrder-b.sortOrder),
      groups:i.modifierGroups.filter(g=>g.tenantId===scope.tenantId&&g.menuItemId===i.id).sort((a,b)=>a.sortOrder-b.sortOrder).map(g=>({...g,options:g.options.filter(o=>o.tenantId===scope.tenantId&&o.modifierGroupId===g.id).sort((a,b)=>a.sortOrder-b.sortOrder)})),
      requiresSelection:i.variants.length>0||i.modifierGroups.length>0};
  })};
}
