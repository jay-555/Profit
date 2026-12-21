const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const base='/api/tenants/current/live-tables';
const ids=['40000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-000000000003'];
const session='50000000-0000-0000-0000-000000000001';
async function installDining(context,options={}){
 const rows=ids.map((tableId,i)=>({tableId,areaId:'main',areaName:'Main',label:'T'+(i+1),seats:4,status:i===2?'cleaning':i===1||options.available?'available':'occupied',version:1,sessionId:i===0&&!options.available?session:null,guestCount:i===0&&!options.available?2:null}));
 if(!options.available){rows[1].status='occupied';rows[1].sessionId='50000000-0000-0000-0000-000000000002';rows[1].guestCount=2;}
 const mutations=[];
 let linkedCustomer=null;
 const fixture=await installOwner(context,{...options,scopedHandler:async({route,url,headers,respond})=>{
   if(url.pathname===base&&route.request().method()==='GET'){await respond(headers['x-outlet-id'].endsWith('001')?rows:[]);return true;}
   if(url.pathname===base+'/customers/lookup'&&route.request().method()==='POST'){mutations.push({action:'lookup',body:route.request().postDataJSON()});await respond({customer:{name:'Demo guest'}});return true;}
   if(url.pathname===base+'/'+ids[0]+'/open'&&route.request().method()==='POST'){
     const body=route.request().postDataJSON();mutations.push({action:'open',body});
     if(rows[0].status!=='available'||body.version!==rows[0].version){await respond({detail:'Conflict'},409);return true;}
     linkedCustomer=body.customer??null;
     Object.assign(rows[0],{status:'occupied',sessionId:session,guestCount:body.guestCount,version:2});await route.fulfill({status:204});return true;
   }
   if(url.pathname.startsWith(base+'/sessions/')&&url.pathname.endsWith('/customer')&&route.request().method()==='GET'){await respond({customer:linkedCustomer});return true;}
   if(url.pathname===base+'/sessions/'+session+'/customer'&&route.request().method()==='PUT'){mutations.push({action:'attach',body:route.request().postDataJSON()});linkedCustomer=route.request().postDataJSON();await route.fulfill({status:204});return true;}
   return false;
 }});
 return {...fixture,mutations};
}
const {installOrders,openPosSession}=require('../fixtures/orders.cjs');
test('POS creates and reopens server-backed draft with effective prices',async({context,page})=>{
 const f=await installOrders(context);
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/pos?mode=bills');
 await expect(page.getByText('There are no active bills for this outlet.')).toBeVisible();
 await openPosSession(page);
 await expect(page).toHaveURL(/\/pos\/session\//);
 const panel=page.getByRole('complementary',{name:'Session orders'});

 await page.getByRole('button',{name:'Add Paneer',exact:true}).click();
 await expect(panel.locator('.order-summary').filter({hasText:'Before taxes and discounts.'})).toContainText('₹125.00');
 await panel.getByRole('button',{name:'Increase Paneer'}).click();
 await expect(panel.locator('.order-summary').filter({hasText:'Before taxes and discounts.'})).toContainText('₹250.00');
 await page.getByRole('button',{name:'Back to active bills'}).click();
 await expect(page.getByRole('heading',{name:'Leave without sending?'})).toBeVisible();
 await page.getByRole('button',{name:'Keep editing'}).click();
 await panel.getByRole('button',{name:'Review cart'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirm order',exact:true}).click();
 await page.getByRole('button',{name:'Back to active bills'}).click();
 await page.getByLabel('Find a bill').fill('no match');
 await expect(page.getByText('No active bills match this search.')).toBeVisible();
 await page.getByLabel('Find a bill').fill('T1');
 await expect(page.getByRole('region',{name:'Active bills'})).toContainText('₹250.00');
 await page.getByRole('link',{name:'Open bill'}).click();
 await expect(page.getByRole('complementary',{name:'Session orders'})).toContainText('₹250.00');
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add','update','confirm']);
 expect(f.mutations.every(m=>m.outlet===f.outlets[0].id)).toBeTruthy();
});
// Dine-in seating now happens on the floor; POS keeps takeaway and active bills.
// The floor reads order totals with a POST query, which changes nothing.
const writes=f=>f.requests.filter(r=>r.method!=='GET'&&!r.path.endsWith('/orders/session-summaries'));
const manage=(page,label)=>page.getByRole('button',{name:'Manage table '+label,exact:true});
test('permitted custom role opens a running table ticket from the floor on mobile',async({context,page})=>{
 const f=await installDining(context,{role:'cashier_demo',permissions:['tenant:read','tables:read','orders:read','menu:read']});
 await page.setViewportSize({width:360,height:800});
 await page.goto('/pos');
 await expect(page).toHaveURL(/\/live-tables/);
 await expect(page.getByRole('link',{name:'Open table T2'})).toHaveAttribute('href',/\/ticket\/session\/50000000-0000-0000-0000-000000000002/);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 expect(writes(f)).toEqual([]);
});
test('viewer is denied direct POS access',async({context,page})=>{
 await installOwner(context,{role:'viewer'});
 await page.goto('/pos');
 await expect(page).toHaveURL(/\/unauthorized$/);
});
test('POS handles missing outlet',async({context,page})=>{
 await installOwner(context,{noOutlets:true});
 await page.goto('/pos');
 await expect(page.getByRole('heading',{name:'Select an outlet'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Table details'})).toHaveCount(0);
});

test('floor seats a real scoped session and attaches customer without creating orders',async({context,page})=>{
 const f=await installDining(context,{available:true});
 await page.goto('/live-tables');
 await manage(page,'T1').click();
 await page.getByLabel('Number of guests').fill('5');
 await expect(page.getByRole('button',{name:'Open dining session'})).toBeDisabled();
 await page.getByLabel('Number of guests').fill('2');
 await page.getByLabel('Phone number').fill('9999999999');
 await page.getByRole('button',{name:'Find customer'}).click();
 await expect(page.getByText('Existing customer')).toBeVisible();
 await page.getByRole('button',{name:'Use customer details'}).click();
 await expect(page.getByText('Customer details will be saved when the table opens.')).toBeVisible();
 await page.getByRole('button',{name:'Open dining session'}).click();
 await expect(page.getByRole('link',{name:'Open ticket'})).toHaveAttribute('href',new RegExp('/ticket/session/'+session));
 await expect(page.getByLabel('Phone number')).toHaveCount(0);
 expect(f.mutations.map(m=>m.action)).toEqual(['lookup','open']);
 expect(f.mutations[1].body).toEqual({version:1,guestCount:2,customer:{phone:'+919999999999',name:'Demo guest'}});
 expect(writes(f).every(r=>r.path.startsWith(base))).toBeTruthy();
});
test('read-only role cannot open dining or attach customers from the floor',async({context,page})=>{
 const f=await installDining(context,{available:true,role:'cashier_demo',permissions:['tenant:read','tables:read','orders:read','menu:read']});
 await page.goto('/live-tables');
 await expect(manage(page,'T1')).toHaveCount(0);
 await page.locator('.live-grid .live-table').filter({hasText:'T1'}).first().click();
 await expect(page.getByRole('dialog')).toBeVisible();
 await expect(page.getByRole('button',{name:'Open dining session'})).toHaveCount(0);
 await expect(page.getByLabel('Phone number')).toHaveCount(0);
 expect(f.mutations).toEqual([]);
});

test('POS dispatches once and displays current kitchen progress across terminals',async({context,page,browser})=>{
 const f=await installOrders(context);
 await page.setViewportSize({width:1440,height:900});
 await openPosSession(page);
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await page.getByRole('button',{name:'Add Paneer',exact:true}).click();
 await panel.getByRole('button',{name:'Review cart'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirm order',exact:true}).click();
 const status=page.getByRole('region',{name:'Order kitchen status'});
 const dispatch=page.getByRole('region',{name:'Kitchen dispatch'});
 await expect(status).toContainText('No kitchen tickets recorded');
 await dispatch.getByRole('button',{name:'Review and send',exact:true}).click();
 await dispatch.getByRole('button',{name:'Confirm send to kitchen'}).click();
 await expect(status).toContainText('Hot kitchen · Queued');
 const url=page.url();
 const second=await browser.newContext({baseURL:new URL(page.url()).origin,serviceWorkers:'block'});
 try{
  await f.attach(second);
  const kitchen=await second.newPage();
  await kitchen.goto('/kitchen');
  await kitchen.getByRole('button',{name:'Start cooking'}).click();
  await kitchen.getByRole('region',{name:'Cooking',exact:true}).getByRole('button',{name:'Mark ready'}).click();
  await status.getByRole('button',{name:'Refresh kitchen status'}).click();
  await expect(status).toContainText('Hot kitchen · Ready');
  await kitchen.getByRole('region',{name:'Ready',exact:true}).getByRole('button',{name:'Mark served'}).click();
  await kitchen.goto(url);
  await kitchen.getByRole('region',{name:'Order actions'}).getByRole('button',{name:'Billing'}).click();
  await expect(kitchen.getByRole('region',{name:'Order kitchen status'})).toContainText('1 of 1 tickets served');
  await expect(kitchen.getByRole('region',{name:'Kitchen dispatch'})).toContainText('Kitchen dispatch already recorded');
  await expect(kitchen.getByRole('button',{name:'Review and send',exact:true})).toHaveCount(0);
  expect(f.dispatchAttempts).toHaveLength(1);
 }finally{await second.close();}
});

test('POS gates checkout until served and retrieves issued bill on another terminal',async({context,page,browser})=>{
 test.setTimeout(90000);
 const f=await installOrders(context,{losePayment:true});
 await page.setViewportSize({width:1440,height:900});
 await openPosSession(page);
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await page.getByRole('button',{name:'Add Paneer',exact:true}).click();
 await panel.getByRole('button',{name:'Review cart'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirm order',exact:true}).click();
 await page.getByRole('region',{name:'Order actions'}).getByRole('button',{name:'Billing'}).click();
 const checkout=page.getByRole('region',{name:'Checkout workspace'});
 await expect(checkout.getByRole('button',{name:'Preview bill',exact:true})).toBeDisabled();
 expect(f.billPreviews).toHaveLength(0);
 const dispatch=page.getByRole('region',{name:'Kitchen dispatch'});
 await dispatch.getByRole('button',{name:'Review and send',exact:true}).click();
 await dispatch.getByRole('button',{name:'Confirm send to kitchen'}).click();
 await expect(dispatch).toContainText('Kitchen dispatch recorded');
 const url=page.url();
 await page.goto('/kitchen');
 await page.getByRole('region',{name:'New',exact:true}).getByRole('button',{name:'Start cooking'}).click();
 await page.getByRole('region',{name:'Cooking',exact:true}).getByRole('button',{name:'Mark ready'}).click();
 await page.getByRole('region',{name:'Ready',exact:true}).getByRole('button',{name:'Mark served'}).click();
 await page.goto(url);
 await page.getByRole('region',{name:'Order actions'}).getByRole('button',{name:'Billing'}).click();
 // Once every round is served the bill preview loads on its own.
 await expect(checkout.getByRole('button',{name:'Preview bill',exact:true})).toHaveCount(0);
 await expect(checkout.getByRole('list',{name:'Checkout steps'}).getByRole('listitem').first()).toHaveAttribute('aria-current','step');
 await expect(checkout).toContainText('CGST (2.5%)');
 await expect(checkout).toContainText('SGST (2.5%)');
 await expect(checkout).toContainText('₹131.26');
 await checkout.getByRole('button',{name:'Review bill issuance'}).click();
 expect(f.billAttempts).toHaveLength(0);
 await checkout.getByRole('button',{name:'Confirm bill issuance'}).click();
 await expect(checkout).toContainText('TEST/000000001');
 const payment=page.getByRole('region',{name:'Payment recording'});
 await expect(payment).toContainText('₹131.26');
 await expect(payment.getByRole('radio',{name:'Debit card'})).toHaveCount(0);
 await payment.getByRole('radio',{name:'Cash',exact:true}).check();
 await page.setViewportSize({width:360,height:800});
 await page.getByRole('region',{name:'Order actions'}).getByRole('button',{name:'Billing'}).click();
 await payment.getByRole('button',{name:'Exact cash'}).click();
 await expect(payment.getByLabel('Cash received (₹)')).toHaveValue('131.26');
 await expect(payment).toContainText('₹0.00');
 expect(f.paymentAttempts).toHaveLength(0);
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 await payment.getByLabel('Cash received (₹)').fill('100');
 await expect(payment.getByRole('button',{name:'Review payment'})).toBeDisabled();
 await payment.getByLabel('Cash received (₹)').fill('150');
 await expect(payment).toContainText('₹18.74');
 await payment.getByRole('button',{name:'Review payment'}).focus();
 await payment.getByRole('button',{name:'Review payment'}).press('Enter');
 await expect(payment.getByRole('button',{name:'Confirm payment recording'})).toBeFocused();
 expect(f.paymentAttempts).toHaveLength(0);
 await payment.getByRole('button',{name:'Edit payment',exact:true}).click();
 await expect(payment.getByRole('button',{name:'Review payment'})).toBeFocused();
 await payment.getByRole('button',{name:'Review payment'}).click();
 await payment.getByRole('button',{name:'Confirm payment recording'}).click();
 await expect(payment.getByRole('button',{name:'Recover payment'})).toBeEnabled();
 await payment.getByRole('button',{name:'Recover payment'}).click();
 await expect(payment).toContainText('Paid in full');
 await expect(payment).toContainText('₹0.00');
 expect(f.paymentAttempts).toHaveLength(2);
 expect(f.paymentAttempts[1]).toEqual(f.paymentAttempts[0]);
 expect(f.paymentAttempts[0]).toMatchObject({expectedVersion:0,method:'cash',amountMinor:13126,cashTenderedMinor:15000});
 const second=await browser.newContext({baseURL:new URL(page.url()).origin,serviceWorkers:'block'});
 try{
  await f.attach(second);
  const other=await second.newPage();
  await other.goto(url);
  await other.getByRole('region',{name:'Order actions'}).getByRole('button',{name:'Billing'}).click();
  const existing=other.getByRole('region',{name:'Checkout workspace'});
  await expect(existing).toContainText('TEST/000000001');
  await expect(existing.getByRole('button',{name:'Preview bill',exact:true})).toHaveCount(0);
  await existing.getByRole('button',{name:'Refresh issued bill'}).click();
  await expect(existing).toContainText('TEST/000000001');
  expect(f.billAttempts).toHaveLength(1);
  const otherPayment=other.getByRole('region',{name:'Payment recording'});
  await expect(otherPayment).toContainText('Paid in full');
  await expect(otherPayment.getByRole('button',{name:'Review payment'})).toHaveCount(0);
  expect(f.paymentAttempts).toHaveLength(2);
  const receipt=other.getByRole('region',{name:'Receipt printing'});
  await receipt.getByRole('button',{name:'Preview receipt'}).click();
  await expect(receipt).toContainText('Fixture Restaurant');
  await expect(receipt).toContainText('TEST/000000001');
  await expect(receipt).toContainText('₹18.74');
  await expect(receipt.getByRole('article',{name:'Receipt preview'})).toContainText('Paid');
  await expect(receipt.getByLabel('Paper width')).toHaveValue('58');
  await receipt.getByLabel('Paper width').selectOption('80');
  await expect(receipt.getByLabel('Paper width')).toHaveValue('80');
  await receipt.getByRole('button',{name:'Refresh receipt'}).click();
  await expect(receipt.getByLabel('Paper width')).toHaveValue('58');
  expect(f.billAttempts).toHaveLength(1);
  expect(f.paymentAttempts).toHaveLength(2);
  const settlement=other.getByRole('region',{name:'Order settlement'});
  await settlement.getByRole('button',{name:'Review order completion'}).click();
  expect(f.settlementAttempts).toHaveLength(0);
  await settlement.getByRole('button',{name:'Confirm order completion'}).click();
  await expect(other.getByRole('heading',{name:'Current order · completed'})).toBeVisible();
  await expect(other.getByRole('region',{name:'Order settlement'})).toHaveCount(0);
  await other.getByRole('region',{name:'Receipt printing'}).getByRole('button',{name:/^(Preview receipt|Refresh receipt)$/}).click();
  await expect(other.getByRole('article',{name:'Receipt preview'})).toContainText('Paid');
  expect(f.settlementAttempts).toHaveLength(1);
  expect(f.paymentAttempts).toHaveLength(2);
  f.closeSessionFixture();
  await other.goto('/billing/history');
  await expect(other.getByRole('link',{name:'TEST/000000001',exact:true})).toBeVisible();
  await expect(other.getByRole('region',{name:'Invoice results'})).toContainText('Session closed');
  await other.getByLabel('Invoice number').fill('NOT-FOUND');
  await other.getByRole('button',{name:'Search invoices'}).click();
  await expect(other.getByText('No invoices found',{exact:true})).toBeVisible();
  await other.getByLabel('Invoice number').fill('TEST/000000001');
  await other.getByLabel('From date (IST)').fill('2026-12-06');
  await other.getByLabel('To date (IST)').fill('2026-12-06');
  await other.getByLabel('Payment status').selectOption('paid');
  await other.getByRole('button',{name:'Search invoices'}).click();
  await other.getByRole('link',{name:'TEST/000000001',exact:true}).click();
  await expect(other.getByRole('heading',{name:'Invoice details'})).toBeVisible();
  const history=other.getByRole('region',{name:'Historical payment history'});
  await expect(history).toContainText('₹131.26');
  await expect(history).toContainText('₹18.74');
  await other.getByRole('button',{name:'Preview receipt'}).click();
  await expect(other.getByRole('article',{name:'Receipt preview'})).toContainText('Paid');
  await expect(other.getByRole('button',{name:'Confirm payment recording'})).toHaveCount(0);
  await expect(other.getByRole('button',{name:'Confirm bill issuance'})).toHaveCount(0);
  expect(f.billAttempts).toHaveLength(1);
  expect(f.paymentAttempts).toHaveLength(2);
  expect(f.settlementAttempts).toHaveLength(1);
  await other.goto('/billing/history/91000000-0000-0000-0000-000000000001?outlet='+f.outlets[1].id);
  await expect(other.getByText('Invoice access is unavailable. Select the original authorized outlet and reopen the invoice.')).toBeVisible();
  await expect(other.getByRole('region',{name:'Historical payment history'})).toHaveCount(0);
 }finally{await second.close();}
});

test('viewer cannot open invoice history or historical detail',async({context,page})=>{
 const f=await installOwner(context,{role:'viewer'});
 await page.goto('/billing/history');await expect(page).toHaveURL(/\/unauthorized$/);
 await page.goto('/billing/history/91000000-0000-0000-0000-000000000001?outlet='+f.outlets[0].id);await expect(page).toHaveURL(/\/unauthorized$/);
 expect(f.requests.filter(r=>r.path.startsWith('/api/tenants/current/billing/'))).toEqual([]);
});

test('POS customizes a dish in a dialog before creating the cart and reviews it on mobile',async({context,page})=>{
 const f=await installOrders(context,{custom:true});
 await page.setViewportSize({width:390,height:844});
 await openPosSession(page);
 await page.getByRole('button',{name:'Skip and go to menu'}).click();
 const dish=page.getByRole('button',{name:'Add Paneer',exact:true});
 await dish.click();
 const dialog=page.getByRole('dialog',{name:'Customize Paneer'});
 await expect(dialog).toBeVisible();
 await expect(dialog.getByRole('button',{name:'Add to cart'})).toBeDisabled();
 await expect(dialog.getByRole('radio',{name:/Small/})).toBeDisabled();
 expect(f.mutations).toEqual([]);
 await page.keyboard.press('Escape');
 await expect(dialog).toBeHidden();
 await expect(dish).toBeFocused();
 expect(f.mutations).toEqual([]);
 await dish.click();
 await dialog.getByRole('radio',{name:/Large/}).check();
 await dialog.getByRole('checkbox',{name:/Cheese/}).check();
 await expect(dialog.getByRole('checkbox',{name:/Butter/})).toBeDisabled();
 await dialog.getByRole('spinbutton',{name:'Quantity'}).fill('2');
 await dialog.getByRole('textbox',{name:/Cooking instructions/}).fill('Mild spice');
 await expect(dialog.getByRole('button',{name:'Add to cart'})).toBeEnabled();
 await expect(dialog).toContainText('₹400.00');
 await dialog.getByRole('button',{name:'Add to cart'}).click();
 await expect(dialog).toBeHidden();
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add']);
 expect(f.mutations[1].body).toMatchObject({quantity:2,notes:'Mild spice',variantId:f.variant.id,modifierOptionIds:[f.option.id],expectedLineTotal:400});
 const actions=page.getByRole('region',{name:'Order actions'});
 await expect(actions).toContainText('2 items in cart');
 await actions.getByRole('button',{name:'View cart'}).click();
 await page.getByRole('button',{name:'Review cart'}).click();
 const review=page.getByRole('dialog');
 await expect(review).toContainText('2 × Paneer');
 await expect(review).toContainText('Cheese');
 await expect(review).toContainText('Mild spice');
 await expect(review).toContainText('₹400.00');
 await review.getByRole('button',{name:'Back',exact:true}).click();
 await expect(review).toBeHidden();
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add']);
});

test('POS workspace fits narrow phones and tablets without horizontal overflow',async({context,page})=>{
 const f=await installOrders(context);
 await page.setViewportSize({width:360,height:800});
 await openPosSession(page);
 const steps=page.getByRole('region',{name:'Order actions'});
 const cart=steps.getByRole('button',{name:'View cart'});
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await expect(page.getByRole('region',{name:'Customer details'}).getByLabel('Phone number')).toBeVisible();
 await page.getByRole('button',{name:'Skip and go to menu'}).click();
 await expect(page.getByLabel('Search dishes')).toBeFocused();
 await page.getByRole('button',{name:'Add Paneer',exact:true}).click();
 await expect(steps.getByRole('status')).toContainText('1 item in cart');
 await cart.focus();
 await cart.press('Enter');
 await expect(panel).toBeVisible();
 await expect(panel.locator('.order-summary').filter({hasText:'Before taxes and discounts.'})).toContainText('₹125.00');
 await panel.getByRole('button',{name:'Back to menu'}).click();
 await expect(panel).toBeHidden();
 await expect(page.getByLabel('Search dishes')).toBeFocused();
 await cart.click();
 await expect(panel.getByRole('heading',{name:'Cart & kitchen'})).toBeFocused();
 const increase=panel.getByRole('button',{name:'Increase Paneer'});
 const bounds=await increase.boundingBox();expect(bounds.width).toBeGreaterThanOrEqual(44);expect(bounds.height).toBeGreaterThanOrEqual(44);
 await page.emulateMedia({reducedMotion:'reduce'});
 for(const width of [320,360,768,1024,1440]){
  await page.setViewportSize({width,height:800});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 }
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add']);
});
test('waiter without checkout grant cannot apply a POS coupon',async({context,page})=>{
 await installOrders(context,{staff:{role:'waiter',permissions:['tenant:read','tables:read','orders:read','orders:create','orders:update','menu:read','kot:read']}});
 await openPosSession(page);
 await page.getByRole('button',{name:'Add Paneer',exact:true}).click();
 await page.getByRole('complementary',{name:'Session orders'}).getByRole('button',{name:'Review cart'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Confirm order',exact:true}).click();
 await page.getByRole('button',{name:'Back to active bills'}).click();
 await expect(page.getByText('Ask a manager to apply a discount.')).toBeVisible();
});
test('POS dine-in session billing requests a visit invoice after serve',async({context,page})=>{
 const f=await installOrders(context,{sessionBilling:true});
 await page.goto('/pos/session/'+f.session+'?outlet='+f.outlets[0].id+'&order=80000000-0000-0000-0000-000000000001&section=billing&bill=1');
 await expect(page.getByRole('region',{name:'Session checkout'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Preview bill',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Request bill'}).click();
 await expect(page.getByRole('region',{name:'Session billing'})).toBeVisible();
 await page.getByRole('button',{name:'Review invoice'}).click();
 await expect(page.getByRole('button',{name:'Confirm and issue invoice'})).toBeVisible();
 await expect(page.getByText('Invoice total')).toBeVisible();
});
