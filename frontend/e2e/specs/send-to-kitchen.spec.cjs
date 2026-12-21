const {test,expect}=require('@playwright/test');
const {installOrders,openOrderWorkspace}=require('../fixtures/orders.cjs');
test('Send to kitchen confirms and dispatches the round in one tap',async({context,page})=>{
 const f=await installOrders(context);
 await openOrderWorkspace(page);
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await panel.getByRole('button',{name:'New draft order'}).click();
 await page.getByRole('button',{name:'Add Paneer'}).click();
 await expect(panel.locator('.order-line').filter({has:page.getByRole('button',{name:'Increase Paneer'})})).toBeVisible();
 await panel.getByRole('button',{name:/^Send to kitchen · 1 line$/}).click();
 await expect(panel.getByRole('heading',{name:'Current order · confirmed'})).toBeVisible();
 const dispatch=page.getByRole('region',{name:'Kitchen dispatch'});
 await expect(dispatch).toContainText('Kitchen dispatch recorded');
 expect(f.dispatchAttempts).toHaveLength(1);
 await page.goto('/kitchen');
 await expect(page.getByRole('region',{name:'New',exact:true})).toContainText('1 × Paneer');
});
