const {test,expect}=require('@playwright/test');
const {installOrders}=require('../fixtures/orders.cjs');
test('takeaway: token, kitchen, bill, payment and close',async({context,page})=>{
 test.setTimeout(90000);
 const f=await installOrders(context,{takeaway:true});
 await page.setViewportSize({width:1440,height:900});
 // Plain /pos opens the dine-in floor; takeaway has its own mode link.
 await page.goto('/pos?mode=takeaway');
 await expect(page.getByRole('group',{name:'Service mode'}).getByRole('button',{name:'Takeaway'})).toHaveAttribute('aria-pressed','true');
 const takeaways=page.getByRole('region',{name:'Takeaway orders'});
 await expect(takeaways).toContainText('No open takeaways');
 await takeaways.getByRole('button',{name:'+ New takeaway'}).click();
 // A new token lands on its ticket; billing and closing happen on the classic POS screen (bill=1).
 await expect(page).toHaveURL(/\/ticket\/session\//);
 await expect(page.getByRole('heading',{name:'Takeaway token 1'})).toBeVisible();
 const ticketUrl=new URL(page.url());
 await page.goto(ticketUrl.pathname.replace('/ticket/session/','/pos/session/')+ticketUrl.search+'&bill=1');
 await expect(page.locator('.takeaway-banner')).toContainText('Token 1');
 expect(f.takeawayOpenings).toHaveLength(1);
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await page.getByRole('button',{name:'Add Paneer',exact:true}).click();
 await panel.getByRole('button',{name:'Review cart'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirm order',exact:true}).click();
 const dispatch=page.getByRole('region',{name:'Kitchen dispatch'});
 await dispatch.getByRole('button',{name:'Review and send',exact:true}).click();
 await dispatch.getByRole('button',{name:'Confirm send to kitchen'}).click();
 await expect(page.getByRole('region',{name:'Kitchen dispatch'})).toContainText('Kitchen dispatch recorded');
 const url=page.url();

 // Back on the POS, the open token is listed and cannot be closed while its order is open.
 await page.getByRole('link',{name:'Back to takeaways'}).click();
 await expect(takeaways.getByRole('link',{name:'Open token 1'})).toBeVisible();
 await takeaways.getByRole('button',{name:'Close token 1'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Close token'}).click();
 await expect(takeaways.getByRole('alert')).toContainText('Finish or cancel the open orders');

 await page.goto('/kitchen');
 await page.getByRole('button',{name:'Start cooking'}).click();
 await page.getByRole('region',{name:'Cooking',exact:true}).getByRole('button',{name:'Mark ready'}).click();
 await page.getByRole('region',{name:'Ready',exact:true}).getByRole('button',{name:'Mark served'}).click();
 await page.goto(url);
 await page.getByRole('region',{name:'Order actions'}).getByRole('button',{name:'Billing'}).click();
 const checkout=page.getByRole('region',{name:'Checkout workspace'});
 await expect(checkout).toContainText('₹131.26');
 await checkout.getByRole('button',{name:'Review bill issuance'}).click();
 await checkout.getByRole('button',{name:'Confirm bill issuance'}).click();
 await expect(checkout).toContainText('TEST/000000001');
 const payment=page.getByRole('region',{name:'Payment recording'});
 await payment.getByRole('radio',{name:'UPI',exact:true}).check();
 await payment.getByRole('button',{name:'Review payment'}).click();
 await payment.getByRole('button',{name:'Confirm payment recording'}).click();
 await expect(payment).toContainText('Paid in full');
 const settlement=page.getByRole('region',{name:'Order settlement'});
 await settlement.getByRole('button',{name:'Review order completion'}).click();
 await settlement.getByRole('button',{name:'Confirm order completion'}).click();
 // Completing the last order closes the takeaway, so the token leaves the list.
 await expect(page.getByRole('status').filter({hasText:'Token 1 is complete and closed.'})).toBeVisible();
 expect(f.settlementAttempts).toHaveLength(1);
 await page.getByRole('link',{name:'Back to takeaways'}).click();
 await expect(takeaways).toContainText('No open takeaways');
});
test('takeaway explains when it is switched off',async({context,page})=>{
 await installOrders(context);
 // Plain /pos opens the dine-in floor; takeaway has its own mode link.
 await page.goto('/pos?mode=takeaway');
 await expect(page.getByRole('group',{name:'Service mode'}).getByRole('button',{name:'Takeaway'})).toHaveAttribute('aria-pressed','true');
 await expect(page.getByRole('region',{name:'Takeaway orders'})).toContainText('not switched on');
});
