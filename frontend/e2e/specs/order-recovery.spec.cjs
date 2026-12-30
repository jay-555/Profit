const {test,expect}=require('@playwright/test');
const {installOrders,openOrderWorkspace}=require('../fixtures/orders.cjs');
test('stale mutation requires refresh before retry',async({context,page})=>{
 const f=await installOrders(context,{conflict:true});
 await openOrderWorkspace(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'One more Paneer'}).click();
 await expect(page.locator('.tk-line').filter({hasText:'Paneer'})).toContainText('₹250');
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 expect(f.dispatchAttempts).toHaveLength(1);
});
test('lost create response retries same ID after reload',async({context,page})=>{
 const f=await installOrders(context,{loseDispatch:true});
 await openOrderWorkspace(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible({timeout:10000});
 expect(f.dispatchAttempts.length).toBeGreaterThanOrEqual(2);
 expect(f.dispatchAttempts[1].roundId).toBe(f.dispatchAttempts[0].roundId);
});
test('unsaved notes block navigation and outlet switch until discarded',async({context,page})=>{
 await installOrders(context);
 await openOrderWorkspace(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'Note for Paneer'}).click();
 await page.getByLabel('Note for the kitchen').fill('Unsaved note');
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(page.locator('.tk-line').filter({hasText:'Paneer'})).not.toContainText('Unsaved note');
 await page.getByRole('link',{name:'Floor and tables'}).click();
 await expect(page).toHaveURL(/\/live-tables/);
});
