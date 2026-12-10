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
const {installOrders}=require('../fixtures/orders.cjs');
test('POS creates and reopens server-backed draft with effective prices',async({context,page})=>{
 const f=await installOrders(context);
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/');
 await page.getByRole('link',{name:'POS',exact:true}).click();
 await expect(page.getByLabel('Dining table').locator('option').filter({hasText:/T1.*occupied/})).toHaveCount(1);
 await page.getByLabel('Dining table').locator('option').filter({hasText:/T1.*occupied/}).evaluate(e=>e.value).then(value=>page.getByLabel('Dining table').selectOption(value));
 await page.getByRole('link',{name:'Open POS order workspace'}).click();
 await expect(page).toHaveURL(/\/pos\/session\//);
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await panel.getByRole('button',{name:'New draft order'}).click();
 await expect(panel.getByRole('heading',{name:'Current order · draft'})).toBeVisible();
 await page.getByRole('button',{name:'Add Paneer',exact:true}).click();
 await expect(panel.locator('.order-summary').filter({hasText:'Before taxes and discounts.'})).toContainText('₹125.00');
 await panel.getByRole('button',{name:'Increase Paneer'}).click();
 await expect(panel.locator('.order-summary').filter({hasText:'Before taxes and discounts.'})).toContainText('₹250.00');
 await page.getByRole('link',{name:'Back to POS tables'}).click();
 await page.getByLabel('Dining table').locator('option').filter({hasText:/T1.*occupied/}).evaluate(e=>e.value).then(value=>page.getByLabel('Dining table').selectOption(value));
 await page.getByRole('link',{name:'Open POS order workspace'}).click();
 await panel.locator('button.order-choice').click();
 await expect(panel.locator('.order-summary').filter({hasText:'Before taxes and discounts.'})).toContainText('₹250.00');
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add','update']);
 expect(f.mutations.every(m=>m.outlet===f.outlets[0].id)).toBeTruthy();
});
test('permitted custom role can select POS session on mobile',async({context,page})=>{
 const f=await installDining(context,{role:'cashier_demo',permissions:['tenant:read','tables:read','orders:read','menu:read']});
 await page.setViewportSize({width:360,height:800});
 await page.goto('/pos');
 await page.getByLabel('Dining table').selectOption(ids[1]);
 await expect(page.getByRole('link',{name:'Open POS order workspace'})).toHaveAttribute('href',/\/pos\/session\//);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 expect(f.requests.filter(r=>r.method!=='GET')).toEqual([]);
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
 await expect(page.getByLabel('Dining table')).toHaveCount(0);
});

test('POS opens a real scoped session and attaches customer without creating orders',async({context,page})=>{
 const f=await installDining(context,{available:true});
 await page.goto('/pos');
 await page.getByLabel('Dining table').selectOption(ids[0]);
 await page.getByLabel('Number of guests').fill('5');
 await expect(page.getByRole('button',{name:'Open dining session'})).toBeDisabled();
 await page.getByLabel('Number of guests').fill('2');
 await page.getByLabel('Phone number').fill('9999999999');
 await expect(page.getByText('Customer details will be saved when the table opens.')).toBeVisible();
 await page.getByRole('button',{name:'Open dining session'}).click();
 await expect(page.getByRole('link',{name:'Open POS order workspace'})).toHaveAttribute('href',new RegExp('/pos/session/'+session));
 await expect(page.getByRole('region',{name:'Linked customer'})).toContainText('Demo guest');
 await expect(page.getByLabel('Phone number')).toHaveCount(0);
 expect(f.mutations.map(m=>m.action)).toEqual(['lookup','open']);
 expect(f.mutations[1].body).toEqual({version:1,guestCount:2,customer:{phone:'+919999999999',name:'Demo guest'}});
 expect(f.requests.filter(r=>r.method!=='GET').every(r=>r.path.startsWith(base))).toBeTruthy();
});
test('POS read-only role cannot open dining or attach customers',async({context,page})=>{
 const f=await installDining(context,{available:true,role:'cashier_demo',permissions:['tenant:read','tables:read','orders:read','menu:read']});
 await page.goto('/pos');
 await page.getByLabel('Dining table').selectOption(ids[0]);
 await expect(page.getByText('Opening this table requires table management permission.')).toBeVisible();
 await expect(page.getByRole('button',{name:'Open dining session'})).toHaveCount(0);
 await expect(page.getByLabel('Phone number')).toHaveCount(0);
 expect(f.mutations).toEqual([]);
});

test('POS dispatches once and displays current kitchen progress across terminals',async({context,page,browser})=>{
 const f=await installOrders(context);
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/pos');
 await page.getByLabel('Dining table').selectOption(ids[0]);
 await page.getByRole('link',{name:'Open POS order workspace'}).click();
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await panel.getByRole('button',{name:'New draft order'}).click();
 await page.getByRole('button',{name:'Add Paneer',exact:true}).click();
 await panel.getByRole('button',{name:'Review and confirm'}).click();
 await panel.getByRole('button',{name:'Confirm order',exact:true}).click();
 const status=page.getByRole('region',{name:'Order kitchen status'});
 const dispatch=page.getByRole('region',{name:'Kitchen dispatch'});
 await expect(status).toContainText('No kitchen tickets recorded');
 await dispatch.getByRole('button',{name:'Send to kitchen',exact:true}).click();
 await dispatch.getByRole('button',{name:'Confirm send to kitchen'}).click();
 await expect(status).toContainText('Hot kitchen · Queued');
 const url=page.url();
 const second=await browser.newContext({baseURL:'http://127.0.0.1:4200',serviceWorkers:'block'});
 try{
  await f.attach(second);
  const kitchen=await second.newPage();
  await kitchen.goto('/kitchen');
  await kitchen.getByRole('button',{name:'Start preparation'}).click();
  await kitchen.getByRole('region',{name:'preparing',exact:true}).getByRole('button',{name:'Mark ready'}).click();
  await status.getByRole('button',{name:'Refresh kitchen status'}).click();
  await expect(status).toContainText('Hot kitchen · Ready');
  await kitchen.getByRole('region',{name:'ready',exact:true}).getByRole('button',{name:'Mark served'}).click();
  await kitchen.goto(url);
  await kitchen.getByRole('complementary',{name:'Session orders'}).locator('button.order-choice').click();
  await expect(kitchen.getByRole('region',{name:'Order kitchen status'})).toContainText('1 of 1 tickets served');
  await expect(kitchen.getByRole('region',{name:'Kitchen dispatch'})).toContainText('Kitchen dispatch already recorded');
  await expect(kitchen.getByRole('button',{name:'Send to kitchen',exact:true})).toHaveCount(0);
  expect(f.dispatchAttempts).toHaveLength(1);
 }finally{await second.close();}
});

test('POS gates checkout until served and retrieves issued bill on another terminal',async({context,page,browser})=>{
 test.setTimeout(90000);
 const f=await installOrders(context,{losePayment:true});
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/pos');
 await page.getByLabel('Dining table').selectOption(ids[0]);
 await page.getByRole('link',{name:'Open POS order workspace'}).click();
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await panel.getByRole('button',{name:'New draft order'}).click();
 await page.getByRole('button',{name:'Add Paneer',exact:true}).click();
 await panel.getByRole('button',{name:'Review and confirm'}).click();
 await panel.getByRole('button',{name:'Confirm order',exact:true}).click();
 const checkout=page.getByRole('region',{name:'Checkout workspace'});
 await expect(checkout.getByRole('button',{name:'Preview bill',exact:true})).toBeDisabled();
 expect(f.billPreviews).toHaveLength(0);
 const dispatch=page.getByRole('region',{name:'Kitchen dispatch'});
 await dispatch.getByRole('button',{name:'Send to kitchen',exact:true}).click();
 await dispatch.getByRole('button',{name:'Confirm send to kitchen'}).click();
 await expect(dispatch).toContainText('Kitchen dispatch recorded');
 const url=page.url();
 await page.goto('/kitchen');
 await page.getByRole('region',{name:'queued',exact:true}).getByRole('button',{name:'Start preparation'}).click();
 await page.getByRole('region',{name:'preparing',exact:true}).getByRole('button',{name:'Mark ready'}).click();
 await page.getByRole('region',{name:'ready',exact:true}).getByRole('button',{name:'Mark served'}).click();
 await page.goto(url);
 await panel.locator('button.order-choice').first().click();
 await checkout.getByRole('button',{name:'Preview bill',exact:true}).click();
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
 await page.getByRole('button',{name:/Show order panel/}).click();
 await payment.getByRole('button',{name:'Use exact amount'}).click();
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
 await payment.getByRole('button',{name:'Back',exact:true}).click();
 await expect(payment.getByRole('button',{name:'Review payment'})).toBeFocused();
 await payment.getByRole('button',{name:'Review payment'}).click();
 await payment.getByRole('button',{name:'Confirm payment recording'}).click();
 await expect(payment.getByRole('button',{name:'Recover payment'})).toBeEnabled();
 await payment.getByRole('button',{name:'Recover payment'}).click();
 await expect(payment).toContainText('paid');
 await expect(payment).toContainText('₹0.00');
 expect(f.paymentAttempts).toHaveLength(2);
 expect(f.paymentAttempts[1]).toEqual(f.paymentAttempts[0]);
 expect(f.paymentAttempts[0]).toMatchObject({expectedVersion:0,method:'cash',amountMinor:13126,cashTenderedMinor:15000});
 const second=await browser.newContext({baseURL:'http://127.0.0.1:4200',serviceWorkers:'block'});
 try{
  await f.attach(second);
  const other=await second.newPage();
  await other.goto(url);
  await other.getByRole('complementary',{name:'Session orders'}).locator('button.order-choice').first().click();
  const existing=other.getByRole('region',{name:'Checkout workspace'});
  await expect(existing).toContainText('TEST/000000001');
  await expect(existing.getByRole('button',{name:'Preview bill',exact:true})).toHaveCount(0);
  await existing.getByRole('button',{name:'Refresh issued bill'}).click();
  await expect(existing).toContainText('TEST/000000001');
  expect(f.billAttempts).toHaveLength(1);
  const otherPayment=other.getByRole('region',{name:'Payment recording'});
  await expect(otherPayment).toContainText('paid');
  await expect(otherPayment.getByRole('button',{name:'Review payment'})).toHaveCount(0);
  expect(f.paymentAttempts).toHaveLength(2);
  const receipt=other.getByRole('region',{name:'Receipt printing'});
  await receipt.getByRole('button',{name:'Load receipt preview'}).click();
  await expect(receipt).toContainText('Fixture Restaurant');
  await expect(receipt).toContainText('TEST/000000001');
  await expect(receipt).toContainText('₹18.74');
  await expect(receipt).toContainText('Status: paid');
  await expect(receipt.getByLabel('Paper width')).toHaveValue('58');
  await receipt.getByLabel('Paper width').selectOption('80');
  await expect(receipt.getByLabel('Paper width')).toHaveValue('80');
  await receipt.getByRole('button',{name:'Load receipt preview'}).click();
  await expect(receipt.getByLabel('Paper width')).toHaveValue('58');
  expect(f.billAttempts).toHaveLength(1);
  expect(f.paymentAttempts).toHaveLength(2);
  const settlement=other.getByRole('region',{name:'Order settlement'});
  await settlement.getByRole('button',{name:'Review order completion'}).click();
  expect(f.settlementAttempts).toHaveLength(0);
  await settlement.getByRole('button',{name:'Confirm order completion'}).click();
  await expect(other.getByRole('heading',{name:'Current order · completed'})).toBeVisible();
  await expect(other.getByRole('region',{name:'Order settlement'})).toHaveCount(0);
  await other.getByRole('region',{name:'Receipt printing'}).getByRole('button',{name:'Load receipt preview'}).click();
  await expect(other.getByRole('region',{name:'Receipt printing'})).toContainText('Status: paid');
  expect(f.settlementAttempts).toHaveLength(1);
  expect(f.paymentAttempts).toHaveLength(2);
  f.closeSessionFixture();
  await other.goto('/billing/history');
  await expect(other.getByRole('link',{name:'TEST/000000001',exact:true})).toBeVisible();
  await expect(other.getByRole('region',{name:'Invoice results'})).toContainText('Session closed');
  await other.getByLabel('Invoice number').fill('NOT-FOUND');
  await other.getByRole('button',{name:'Search invoices'}).click();
  await expect(other.getByText('No invoices found for these filters.')).toBeVisible();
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
  await other.getByRole('button',{name:'Load receipt preview'}).click();
  await expect(other.getByRole('region',{name:'Receipt printing'})).toContainText('Status: paid');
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

test('POS workspace fits narrow phones and tablets without horizontal overflow',async({context,page})=>{
 const f=await installOrders(context);
 await page.setViewportSize({width:360,height:800});
 await page.goto('/pos');
 await page.getByLabel('Dining table').selectOption(ids[0]);
 await page.getByRole('link',{name:'Open POS order workspace'}).click();
 const toggle=page.getByRole('button',{name:/Show order panel/});
 await expect(toggle).toBeVisible();
 await toggle.focus();
 await toggle.press('Enter');
 await expect(page.getByRole('button',{name:/Hide order panel/})).toHaveAttribute('aria-expanded','true');
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await expect(panel).toBeVisible();
 await panel.getByRole('button',{name:'New draft order'}).click();
 await expect(panel.getByRole('heading',{name:'Current order · draft'})).toBeVisible();
 await page.getByRole('button',{name:'Add Paneer',exact:true}).click();
 await expect(panel.locator('.order-summary').filter({hasText:'Before taxes and discounts.'})).toContainText('₹125.00');
 await expect(page.getByRole('button',{name:/Hide order panel/})).toContainText('1 item');
 await panel.getByRole('button',{name:'Back to menu'}).click();
 await expect(panel).toBeHidden();
 await expect(page.getByRole('button',{name:/Show order panel/})).toHaveAttribute('aria-expanded','false');
 await expect(page.getByLabel('Search dishes')).toBeFocused();
 await page.getByRole('button',{name:/Show order panel/}).click();
 await expect(panel).toBeVisible();
 await expect(panel.getByRole('heading',{name:'Session orders'})).toBeFocused();
 const increase=panel.getByRole('button',{name:'Increase Paneer'});
 const bounds=await increase.boundingBox();expect(bounds.width).toBeGreaterThanOrEqual(44);expect(bounds.height).toBeGreaterThanOrEqual(44);
 await page.emulateMedia({reducedMotion:'reduce'});
 for(const width of [320,360,768,1024,1440]){
  await page.setViewportSize({width,height:800});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 }
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add']);
});
