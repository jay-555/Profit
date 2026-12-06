import { browseMenu } from './order-menu';
import { MenuCategory, MenuItem } from '../../core/models/menu.models';
describe('Order menu browsing',()=>{
  it('filters tenant and category and respects zero price override and availability',()=>{
    const scope={tenantId:'t',outletId:'o'};
    const category={id:'c',tenantId:'t',isActive:true,archivedAt:null,sortOrder:0} as MenuCategory;
    const item={id:'i',tenantId:'t',categoryId:'c',basePrice:100,isAvailable:true,archivedAt:null,variants:[],modifierGroups:[],outletOverrides:[{tenantId:'t',outletId:'o',menuItemId:'i',priceOverride:0,isEnabled:true,isAvailable:false}]} as MenuItem;
    const result=browseMenu([category],[item,{...item,id:'foreign',tenantId:'x'},{...item,id:'hidden',categoryId:'x'}],scope);
    expect(result.items.length).toBe(1);expect(result.items[0].price).toBe(0);expect(result.items[0].available).toBeFalse();
  });
});
