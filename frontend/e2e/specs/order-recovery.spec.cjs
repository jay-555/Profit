const {test,expect}=require('@playwright/test');
const {installOrders}=require('../fixtures/orders.cjs');
async function workspace(context,page,options){
 const f=await installOrders(context,options);
 await page.goto('/live-tables');
 await page.locator('button.live-table').filter({hasText:'T1'}).first().click();
 await page.getByRole('link',{name:'Open orders'}).click();
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await panel.getByRole('button',{name:'New draft order'}).click();
 return {f,panel};
}
test('stale mutation requires refresh before retry',async({context,page})=>{
 const {f,panel}=await workspace(context,page,{conflict:true});
 await page.getByRole('button',{name:'Add Paneer'}).click();
 const increase=panel.getByRole('button',{name:'Increase Paneer'});
 const line=panel.locator('.order-line').filter({has:page.getByRole('button',{name:'Increase Paneer'})});
 await increase.click();
 await expect(panel.getByRole('alert')).toContainText('Order or menu changed.');
 await expect(increase).toBeDisabled();
 await expect(line).toContainText('₹125.00');
 await panel.getByRole('button',{name:'Refresh order before editing'}).click();
 await expect(increase).toBeEnabled();
 await increase.click();
 await expect(line).toContainText('₹250.00');
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add','update']);
 expect(f.mutations[2].body.version).toBe(2);
});
test('lost create response retries same ID after reload',async({context,page})=>{
 const {f,panel}=await workspace(context,page,{loseCreate:true});
 await expect(panel.getByRole('alert')).toContainText('Request could not be verified.');
 await expect(panel.getByRole('button',{name:'Retry same draft creation'})).toBeEnabled();
 await page.reload();
 await panel.getByRole('button',{name:'Retry same draft creation'}).click();
 await expect(panel.getByRole('heading',{name:'Current order · draft'})).toBeVisible();
 await expect(panel.getByRole('button',{name:'Recover draft',exact:true})).toHaveCount(0);
 expect(f.createAttempts).toHaveLength(2);
 expect(f.createAttempts[1]).toBe(f.createAttempts[0]);
 expect(f.mutations.map(m=>m.action)).toEqual(['create']);
});
test('unsaved notes block navigation and outlet switch until discarded',async({context,page})=>{
 const {f,panel}=await workspace(context,page,{});
 await page.getByRole('button',{name:'Add Paneer'}).click();
 const notes=panel.getByLabel('Cooking instructions (save before leaving)');
 await notes.fill('Unsaved note');
 await expect(page.getByText(/Unsaved edits: save or discard/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Refresh workspace'})).toBeDisabled();
 await expect(page.getByLabel('Active outlet')).toBeDisabled();
 const original=page.url();
 await page.getByRole('link',{name:'Back to live tables'}).click();
 await expect(page).toHaveURL(original);
 await expect(notes).toHaveValue('Unsaved note');
 await page.getByRole('button',{name:'Discard unsaved edits',exact:true}).click();
 await expect(notes).toHaveValue('');
 await expect(page.getByLabel('Active outlet')).toBeEnabled();
 await page.getByRole('link',{name:'Back to live tables'}).click();
 await expect(page).toHaveURL(/\/live-tables$/);
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add']);
});
