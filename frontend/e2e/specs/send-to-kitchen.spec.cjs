const {test,expect}=require('@playwright/test');
const {installOrders,openOrderWorkspace}=require('../fixtures/orders.cjs');
test('Send to kitchen confirms and dispatches the round in one tap',async({context,page})=>{
 const f=await installOrders(context);
 await openOrderWorkspace(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await expect(page.locator('.tk-line').filter({hasText:'Paneer'})).toBeVisible();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 expect(f.dispatchAttempts).toHaveLength(1);
 await page.goto('/kitchen');
 await expect(page.getByRole('region',{name:'New',exact:true})).toContainText('1 × Paneer');
});
