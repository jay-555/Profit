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
      requiresSelection:i.variants.length>0||i.modifierGroups.some(g=>g.minSelections>0)};
  })};
}
