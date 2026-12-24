const {test,expect}=require('@playwright/test');
const {installOrders}=require('../fixtures/orders.cjs');
test('takeaway: token, kitchen, bill, payment and close',async({context,page})=>{
 test.setTimeout(90000);
 const f=await installOrders(context,{takeaway:true});
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/pos?mode=takeaway');
 await expect(page.getByRole('group',{name:'Service mode'}).getByRole('button',{name:'Takeaway'})).toHaveAttribute('aria-pressed','true');
 const takeaways=page.getByRole('region',{name:'Takeaway orders'});
 await expect(takeaways).toContainText('No open takeaways');
 await takeaways.getByRole('button',{name:'+ New takeaway'}).click();
 await expect(page).toHaveURL(/\/ticket\/session\//);
 await expect(page.getByRole('heading',{name:'Takeaway token 1'})).toBeVisible();
 expect(f.takeawayOpenings).toHaveLength(1);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 const url=page.url();

 await page.getByRole('link',{name:'Back to takeaway orders'}).click();
 await expect(takeaways.getByRole('link',{name:'Open token 1'})).toBeVisible();
 await takeaways.getByRole('button',{name:'Close token 1'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Close token'}).click();
 await expect(takeaways.getByRole('alert')).toContainText('Finish or cancel the open orders');

 await page.goto('/kitchen');
 await page.getByRole('button',{name:'Start cooking'}).click();
 await page.getByRole('region',{name:'Cooking',exact:true}).getByRole('button',{name:'Mark ready'}).click();
 await page.getByRole('region',{name:'Ready',exact:true}).getByRole('button',{name:'Mark served'}).click();
 await page.goto(url);
 await page.getByRole('button',{name:'Bill',exact:true}).click();
 const bill=page.getByRole('dialog',{name:/Bill/});
 await expect(bill).toContainText('₹131.26');
 await bill.getByRole('button',{name:'Issue without printing'}).click();
 await expect(bill).toContainText('TEST/000000001');
 await bill.getByRole('button',{name:/^Exact/}).click();
 await bill.getByRole('button',{name:/^Settle/}).click();
 await expect(bill).toContainText('Paid');
 expect(f.settlementAttempts).toHaveLength(1);
 await expect(page).toHaveURL(/mode=takeaway/,{timeout:10000});
 await expect(takeaways).toContainText('No open takeaways');
});
test('takeaway explains when it is switched off',async({context,page})=>{
 await installOrders(context);
 await page.goto('/pos?mode=takeaway');
 await expect(page.getByRole('group',{name:'Service mode'}).getByRole('button',{name:'Takeaway'})).toHaveAttribute('aria-pressed','true');
 await expect(page.getByRole('region',{name:'Takeaway orders'})).toContainText('not switched on');
});
