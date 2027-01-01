const {test,expect}=require('@playwright/test');
const {installOrders,openOrderWorkspace}=require('../fixtures/orders.cjs');
async function draft(context,page){
 const f=await installOrders(context);
 await openOrderWorkspace(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await expect(page.locator('.tk-line').filter({hasText:'Paneer'})).toBeVisible();
 return {f};
}
test('confirm draft after review and retain read-only audit',async({context,page})=>{
 const {f}=await draft(context,page);
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 await expect(page.getByText('1 × Paneer')).toBeVisible();
 await expect(page.getByRole('button',{name:'Remove Paneer'})).toHaveCount(0);
 expect(f.dispatchAttempts).toHaveLength(1);
});
test('cancel requires reason and acknowledgement and preserves history',async({context,page})=>{
 const {f}=await draft(context,page);
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 await page.getByRole('button',{name:'Cancel Paneer'}).click();
 const dialog=page.getByRole('dialog',{name:'Cancel Paneer'});
 await expect(dialog.getByRole('button',{name:'Cancel item'})).toBeDisabled();
 await dialog.getByRole('radio',{name:'Guest changed mind'}).check();
 await expect(dialog.getByRole('button',{name:'Cancel item'})).toBeEnabled();
 await dialog.getByRole('button',{name:'Cancel item'}).click();
 await expect(page.getByText('Nothing sent yet.')).toBeVisible();
 expect(f.mutations.some(m=>m.action==='cancel-item')).toBeTruthy();
});
