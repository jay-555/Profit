const {test,expect}=require('@playwright/test');
const {installOrders}=require('../fixtures/orders.cjs');
test('Send to kitchen confirms and dispatches the round in one tap',async({context,page})=>{
 const f=await installOrders(context);
 await page.goto('/live-tables');
 await page.locator('button.live-table').filter({hasText:'T1'}).first().click();
 await page.getByRole('link',{name:'Open orders'}).click();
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
