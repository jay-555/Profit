const {test,expect}=require('@playwright/test');
const {installOrders}=require('../fixtures/orders.cjs');

test('delivery: customer, address, kitchen, bill, payment and close',async({context,page})=>{
 test.setTimeout(90000);
 const f=await installOrders(context,{delivery:true});
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/pos?mode=delivery');
 await expect(page.getByRole('button',{name:'Orders',exact:true})).toBeVisible();
 const deliveries=page.getByRole('region',{name:'Delivery orders'});
 await expect(deliveries).toContainText('No open deliveries');
 await deliveries.getByLabel('Customer phone').fill('9876543210');
 await deliveries.getByLabel('Customer name').fill('Asha Verma');
 await deliveries.getByLabel('Delivery address').fill('12 MG Road, Jaipur');
 await deliveries.getByRole('button',{name:'+ New delivery'}).click();
 await expect(page).toHaveURL(/\/ticket\/session\//);
 await expect(page.getByRole('heading',{name:'Delivery 1'})).toBeVisible();
 await expect(page.getByText('Asha Verma · 12 MG Road, Jaipur',{exact:true})).toBeVisible();
 expect(f.deliveryOpenings).toHaveLength(1);
 expect(f.deliveryOpenings[0].customer.name).toBe('Asha Verma');
 expect(f.deliveryOpenings[0].address).toBe('12 MG Road, Jaipur');
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 const url=page.url();

 await page.goto('/kitchen');
 await expect(page.getByText('KOT #1 · Delivery 1')).toBeVisible();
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
 await expect(page).toHaveURL(/mode=delivery/,{timeout:10000});
 await expect(deliveries).toContainText('No open deliveries');
});

test('Active bills can filter Delivery',async({context,page})=>{
 const f=await installOrders(context,{delivery:true});
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/pos?mode=delivery');
 const deliveries=page.getByRole('region',{name:'Delivery orders'});
 await deliveries.getByLabel('Customer phone').fill('9876543210');
 await deliveries.getByLabel('Customer name').fill('Asha Verma');
 await deliveries.getByLabel('Delivery address').fill('12 MG Road, Jaipur');
 await deliveries.getByRole('button',{name:'+ New delivery'}).click();
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 await page.goto('/pos?mode=bills');
 await page.getByRole('group',{name:'Order type'}).getByRole('button',{name:'Delivery'}).click();
 await expect(page.getByRole('region',{name:'Open orders'})).toContainText('Delivery 1');
 await expect(page.getByRole('region',{name:'Open orders'})).toContainText('Asha Verma');
 await expect(page.getByRole('region',{name:'Open orders'})).not.toContainText('T1');
 expect(f.deliveryOpenings).toHaveLength(1);
});

test('delivery explains when it needs a database update',async({context,page})=>{
 await installOrders(context);
 await page.goto('/pos?mode=delivery');
 await expect(page.getByRole('region',{name:'Delivery orders'})).toContainText('database update');
});

test('a new delivery takes its customer and address in a dialog',async({context,page})=>{
 const f=await installOrders(context,{delivery:true});
 await page.setViewportSize({width:1366,height:633});
 await page.goto('/pos');
 // Dine-in and takeaway add the customer in a dialog too.
 await page.getByRole('button',{name:'Add customer'}).click();
 const customer=page.getByRole('dialog',{name:'Customer'});
 await expect(customer.getByLabel('Mobile number')).toBeVisible();
 await customer.getByRole('button',{name:'Cancel'}).click();
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('group',{name:'Order type'}).getByRole('button',{name:'Delivery'}).click();
 const dialog=page.getByRole('dialog',{name:'Delivery customer'});
 await dialog.getByRole('button',{name:'Cancel'}).click();
 await expect(page.getByText('Add the customer and address to send this delivery.')).toBeVisible();
 await expect(page.getByRole('button',{name:'KOT',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Add customer and address'}).click();
 await dialog.getByLabel('Customer phone').fill('9876543210');
 await dialog.getByLabel('Customer name').fill('Asha Verma');
 await dialog.getByLabel('Delivery address').fill('12 MG Road, Jaipur');
 await dialog.getByRole('button',{name:'Save'}).click();
 await expect(page.getByRole('button',{name:/^Change customer and address: Asha Verma/})).toBeVisible();
 await expect(page.locator('.tk-line').filter({hasText:'Paneer'})).toBeInViewport({ratio:1});
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page).toHaveURL(/\/ticket\/session\//);
 expect(f.deliveryOpenings[0].customer.name).toBe('Asha Verma');
 expect(f.deliveryOpenings[0].address).toBe('12 MG Road, Jaipur');
});
