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
 await expect(page.getByText('There are no open orders for this outlet.')).toBeVisible();
 await openPosSession(page);
 await expect(page).toHaveURL(/\/ticket\/session\//);
 await page.getByRole('button',{name:'Paneer'}).click();
 await expect(page.locator('.tk-total')).toContainText('₹125');
 await page.getByRole('button',{name:'One more Paneer'}).click();
 await expect(page.locator('.tk-total')).toContainText('₹250');
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 await page.goto('/pos?mode=bills');
 await page.getByLabel('Find a bill').fill('no match');
 await expect(page.getByText('No open orders match.')).toBeVisible();
 await page.getByLabel('Find a bill').fill('T1');
 await expect(page.getByRole('region',{name:'Open orders'})).toContainText('₹250');
 await page.getByRole('link',{name:'Open bill'}).click();
 await expect(page).toHaveURL(/\/ticket\/session\//);
 await expect(page.getByRole('dialog',{name:/Bill/})).toBeVisible();
 expect(f.dispatchAttempts).toHaveLength(1);
});
// Dine-in seating now happens on the floor; POS keeps takeaway and active bills.
// The floor reads order totals with a POST query, which changes nothing.
const writes=f=>f.requests.filter(r=>r.method!=='GET'&&!r.path.endsWith('/orders/session-summaries'));
const manage=(page,label)=>page.getByRole('button',{name:'Manage table '+label,exact:true});
test('permitted custom role opens a running table ticket from the floor on mobile',async({context,page})=>{
 const f=await installDining(context,{role:'cashier_demo',permissions:['tenant:read','tables:read','orders:read','menu:read']});
 await page.setViewportSize({width:360,height:800});
 await page.goto('/pos');
 await page.getByRole('button',{name:'Orders',exact:true}).click();
 await page.getByRole('button',{name:'Dine-in floor'}).click();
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
 await expect(page.getByRole('heading',{name:'No outlet available'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Table details'})).toHaveCount(0);
});

test('floor seats a real scoped session and attaches customer without creating orders',async({context,page})=>{
 const f=await installDining(context,{available:true});
 await page.goto('/live-tables');
 await manage(page,'T1').click();
 await page.getByLabel('Number of guests').fill('5');
 await expect(page.getByRole('button',{name:'Open table'})).toBeDisabled();
 await page.getByLabel('Number of guests').fill('2');
 await page.getByLabel('Phone number').fill('9999999999');
 await page.getByRole('button',{name:'Find customer'}).click();
 await expect(page.getByText('Existing customer')).toBeVisible();
 await page.getByRole('button',{name:'Use customer details'}).click();
 await expect(page.getByText('Customer details will be saved when the table opens.')).toBeVisible();
 await page.getByRole('button',{name:'Open table'}).click();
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
 await expect(page.getByRole('button',{name:'Open table'})).toHaveCount(0);
 await expect(page.getByLabel('Phone number')).toHaveCount(0);
 expect(f.mutations).toEqual([]);
});


test('POS dispatches once and displays current kitchen progress across terminals',async({context,page,browser})=>{
 const f=await installOrders(context);
 await page.setViewportSize({width:1440,height:900});
 await openPosSession(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 const url=page.url();
 const second=await browser.newContext({baseURL:new URL(page.url()).origin,serviceWorkers:'block'});
 try{
  await f.attach(second);
  const kitchen=await second.newPage();
  await kitchen.goto('/kitchen');
  await kitchen.getByRole('button',{name:'Start cooking'}).click();
  await kitchen.getByRole('region',{name:'Cooking',exact:true}).getByRole('button',{name:'Mark ready'}).click();
  await page.reload();
  await expect(page.locator('.tk-status').filter({hasText:'Ready'})).toBeVisible();
  await kitchen.getByRole('region',{name:'Ready',exact:true}).getByRole('button',{name:'Mark served'}).click();
  await kitchen.goto(url);
  await kitchen.getByRole('button',{name:'Bill',exact:true}).click();
  await expect(kitchen.getByRole('dialog',{name:/Bill/})).toContainText('Running');
  expect(f.dispatchAttempts).toHaveLength(1);
 }finally{await second.close();}
});

test('POS gates checkout until served and retrieves issued bill on another terminal',async({context,page,browser})=>{
 test.setTimeout(90000);
 const f=await installOrders(context,{losePayment:true});
 await page.setViewportSize({width:1440,height:900});
 await openPosSession(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 await page.getByRole('button',{name:'Bill',exact:true}).click();
 const checkout=page.getByRole('dialog',{name:/Bill/});
 await expect(checkout).toContainText('every KOT as served');
 expect(f.billAttempts).toHaveLength(0);
 const url=page.url();
 await page.goto('/kitchen');
 await page.getByRole('region',{name:'New',exact:true}).getByRole('button',{name:'Start cooking'}).click();
 await page.getByRole('region',{name:'Cooking',exact:true}).getByRole('button',{name:'Mark ready'}).click();
 await page.getByRole('region',{name:'Ready',exact:true}).getByRole('button',{name:'Mark served'}).click();
 await page.goto(url);
 await page.getByRole('button',{name:'Bill',exact:true}).click();
 await expect(checkout).toContainText('Running');
 await expect(checkout).toContainText('CGST');
 await expect(checkout).toContainText('SGST');
 await expect(checkout).toContainText('₹131.26');
 expect(f.billAttempts).toHaveLength(0);
 await page.evaluate(()=>{
  window.__receipts=[];
  new MutationObserver(list=>list.forEach(m=>m.addedNodes.forEach(n=>{
   if(n instanceof HTMLIFrameElement&&n.hasAttribute('data-receipt-frame'))n.contentWindow.print=function(){window.__receipts.push(this.document.body.textContent);};
  }))).observe(document.body,{childList:true});
 });
 let popups=0;page.on('popup',()=>popups++);
 await checkout.getByRole('button',{name:/^Print bill/}).click();
 await expect(checkout).toContainText('TEST/000000001');
 await expect.poll(()=>page.evaluate(()=>window.__receipts.join('|'))).toContain('Fixture Restaurant');
 expect(await page.evaluate(()=>window.__receipts.join('|'))).toContain('TEST/000000001');
 expect(popups).toBe(0);
 expect(f.billAttempts).toHaveLength(1);
 await expect(checkout).toContainText('To collect');
 await checkout.getByLabel('Print receipt').uncheck();
 await page.setViewportSize({width:360,height:800});
 const cash=checkout.locator('[data-tender]');
 await checkout.getByRole('button',{name:/^Exact/}).click();
 await expect(cash).toHaveValue('131.26');
 await expect(checkout).toContainText('Change to return');
 await expect(checkout).toContainText('₹0');
 expect(f.paymentAttempts).toHaveLength(0);
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 await cash.fill('100');
 await expect(checkout).toContainText('Short by');
 await expect(checkout.getByRole('button',{name:/^Settle/})).toBeDisabled();
 await cash.fill('150');
 await expect(checkout).toContainText('₹18.74');
 expect(f.paymentAttempts).toHaveLength(0);
 await checkout.getByRole('button',{name:/^Settle/}).click();
 await expect(checkout).toContainText('it will not be recorded twice');
 await checkout.getByRole('button',{name:/^Settle/}).click();
 await expect(checkout).toContainText('Paid');
 await expect(checkout).toContainText('Change ₹18.74');
 expect(f.paymentAttempts).toHaveLength(2);
 expect(f.paymentAttempts[1]).toEqual(f.paymentAttempts[0]);
 expect(f.settlementAttempts).toHaveLength(1);
 const second=await browser.newContext({baseURL:new URL(page.url()).origin,serviceWorkers:'block'});
 try{
  await f.attach(second);
  const other=await second.newPage();
  await other.goto('/ticket/session/'+f.session+'?outlet='+f.outlets[0].id+'&bill=1');
  const existing=other.getByRole('dialog',{name:/Bill/});
  await expect(existing).toContainText('TEST/000000001');
  await expect(existing).toContainText('Paid');
  await expect(existing.getByRole('button',{name:'Reprint receipt'})).toBeVisible();
  expect(f.billAttempts).toHaveLength(1);
  f.closeSessionFixture();
  await other.goto('/billing/history');
  await expect(other.getByRole('heading',{name:'Invoice history'})).toBeVisible();
  await other.getByLabel('Invoice number').fill('TEST/000000001');
  await other.getByRole('button',{name:'Search invoices'}).click();
  await expect(other.getByRole('link',{name:'TEST/000000001',exact:true})).toBeVisible();
  await expect(other.getByRole('region',{name:'Invoice results'})).toContainText('Visit closed');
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
  await other.goto('/billing/history/91000000-0000-0000-0000-000000000001?outlet='+f.outlets[1].id);
  await expect(other.getByText('Invoice access is unavailable. Select the original authorized outlet and reopen the invoice.')).toBeVisible();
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
 await page.getByRole('button',{name:/Paneer/}).click();
 const dialog=page.getByRole('dialog',{name:'Paneer'});
 await expect(dialog).toBeVisible();
 await expect(dialog.getByRole('button',{name:/^Add/})).toBeDisabled();
 await expect(dialog.getByRole('radio',{name:/Small/})).toBeDisabled();
 expect(f.mutations).toEqual([]);
 await page.keyboard.press('Escape');
 await expect(dialog).toBeHidden();
 await page.getByRole('button',{name:/Paneer/}).click();
 await dialog.getByRole('radio',{name:/Large/}).check();
 await dialog.getByRole('radio',{name:/Cheese/}).check();
 await expect(dialog.getByRole('radio',{name:/Cheese/})).toBeChecked();
 await dialog.getByRole('button',{name:'One more'}).click();
 await dialog.getByLabel('Note for kitchen').fill('Mild spice');
 await expect(dialog.getByRole('button',{name:/Add · ₹400/})).toBeVisible();
 await dialog.getByRole('button',{name:/^Add/}).click();
 await expect(dialog).toBeHidden();
 await expect(page.locator('.tk-line').filter({hasText:'Paneer'})).toContainText('₹400');
 await expect(page.locator('.tk-line').filter({hasText:'Paneer'})).toContainText('Mild spice');
});

test('POS workspace fits narrow phones and tablets without horizontal overflow',async({context,page})=>{
 const f=await installOrders(context);
 await page.setViewportSize({width:360,height:800});
 await openPosSession(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await expect(page.locator('.tk-total')).toContainText('₹125');
 await page.getByRole('button',{name:'View order ›'}).click();
 await expect(page.getByRole('complementary',{name:'Table ticket'})).toBeVisible();
 await page.emulateMedia({reducedMotion:'reduce'});
 for(const width of [320,360,768,1024,1440]){
  await page.setViewportSize({width,height:800});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 }
 expect(f.dispatchAttempts).toHaveLength(0);
});
test('waiter without checkout grant cannot apply a POS coupon',async({context,page})=>{
 await installOrders(context,{staff:{role:'waiter',permissions:['tenant:read','tables:read','orders:read','orders:create','orders:update','menu:read','kot:read','kot:create']}});
 await openPosSession(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByRole('button',{name:'Bill',exact:true})).toHaveCount(0);
});
test('POS dine-in session billing requests a visit invoice after serve',async({context,page})=>{
 const f=await installOrders(context,{sessionBilling:true});
 await page.goto('/pos/session/'+f.session+'?outlet='+f.outlets[0].id+'&order=80000000-0000-0000-0000-000000000001&section=billing&bill=1');
 await expect(page).toHaveURL(/\/ticket\/session\//);
 await expect(page.getByRole('dialog',{name:/Bill/})).toBeVisible();
 await expect(page.getByRole('dialog',{name:/Bill/}).getByRole('button',{name:/^Print bill/})).toBeVisible();
 await page.screenshot({path:'/opt/cursor/artifacts/p2-04-old-bill-url-ticket-dialog.png',fullPage:true});
});
test('Active bills opens the ticket bill dialog',async({context,page})=>{
 const f=await installOrders(context,{sessionBilling:true});
 await page.goto('/pos?mode=bills');
 await expect(page.getByRole('heading',{name:'Open orders'})).toBeVisible();
 await page.getByRole('link',{name:'Open bill'}).click();
 await expect(page).toHaveURL(/\/ticket\/session\//);
 await expect(page.getByRole('dialog',{name:/Bill/})).toBeVisible();
 await page.screenshot({path:'/opt/cursor/artifacts/p2-04-active-bills-ticket-dialog.png',fullPage:true});
});
async function printsWithoutLeaving(context,page,path){
 const f=await installOrders(context,{sessionBilling:true});
 await page.setViewportSize({width:1440,height:900});
 await page.addInitScript(()=>{
  window.__receipts=[];
  new MutationObserver(list=>list.forEach(m=>m.addedNodes.forEach(n=>{
   if(n instanceof HTMLIFrameElement&&n.hasAttribute('data-receipt-frame'))n.contentWindow.print=function(){window.__receipts.push(this.document.body.textContent);};
  }))).observe(document,{childList:true,subtree:true});
 });
 await page.goto(path.endsWith('/session/')?path+f.session+'?outlet='+f.outlets[0].id:path);
 await page.locator('[data-action="print-bill"]').first().click();
 const url=page.url();
 const bill=page.getByRole('dialog',{name:/Bill/});
 await expect(bill).toContainText('₹131.26');
 expect(f.billAttempts).toHaveLength(0);
 await bill.getByRole('button',{name:/^Print ₹131\.26/}).click();
 await expect(bill).toBeHidden();
 await expect(page.getByText(/bill sent to the printer/i).first()).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>window.__receipts.length)).toBe(1);
 expect(await page.evaluate(()=>window.__receipts[0])).toContain('TEST/000000001');
 expect(f.billAttempts).toHaveLength(1);
 expect(page.url()).toBe(url);
}
test('prints a bill from the floor without leaving the page',async({context,page})=>{await printsWithoutLeaving(context,page,'/live-tables');});
test('prints a bill from the order without leaving the page',async({context,page})=>{await printsWithoutLeaving(context,page,'/ticket/session/');});
test('prints a bill from Active bills without leaving the page',async({context,page})=>{await printsWithoutLeaving(context,page,'/pos?mode=bills');});
test('settles a printed bill from the floor in two taps',async({context,page})=>{
 const f=await installOrders(context,{sessionBilling:true,freesTable:true});
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/live-tables');
 await page.locator('[data-action="print-bill"]').first().click();
 const bill=page.getByRole('dialog',{name:/Bill/});
 await bill.getByRole('button',{name:/^Print ₹131\.26/}).click();
 await expect(bill).toBeHidden();
 await page.getByRole('button',{name:'Settle bill for table T1'}).click();
 await expect(bill).toContainText('To collect');
 await bill.getByRole('button',{name:'UPI',exact:true}).click();
 await expect(bill).toContainText('Paid ₹131.26');
 await expect(bill).toContainText('Table freed.');
 await bill.getByRole('button',{name:/^Done/}).click();
 await expect(bill).toBeHidden();
 await expect(page.getByText('Table T1: bill settled.')).toBeVisible();
 await expect(page).toHaveURL(/\/live-tables/);
 expect(f.billAttempts).toHaveLength(1);
 expect(f.paymentAttempts).toHaveLength(1);
 expect(f.settlementAttempts).toHaveLength(1);
});
test('settles an unprinted order in cash and shows the change',async({context,page})=>{
 const f=await installOrders(context,{sessionBilling:true,freesTable:true});
 await page.setViewportSize({width:360,height:800});
 await page.goto('/ticket/session/'+f.session+'?outlet='+f.outlets[0].id);
 await page.getByRole('button',{name:/View order/}).click();
 await page.getByRole('button',{name:'Settle & Save'}).click();
 const bill=page.getByRole('region',{name:'Settle and save'});
 await bill.getByLabel('Cash received (₹)').fill('200');
 await expect(bill).toContainText('Change to return ₹68.74');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 expect(f.billAttempts).toHaveLength(0);
 await bill.getByRole('button',{name:'Cash',exact:true}).click();
 await expect(bill).toContainText('Paid ₹131.26');
 await expect(bill).toContainText('₹68.74');
 await bill.getByRole('button',{name:/^Done/}).click();
 await expect(page).toHaveURL(/\/live-tables/);
 expect(f.billAttempts).toHaveLength(1);
 expect(f.paymentAttempts).toHaveLength(1);
 expect(f.settlementAttempts).toHaveLength(1);
});
test('settles from Active bills without leaving the page',async({context,page})=>{
 const f=await installOrders(context,{sessionBilling:true,freesTable:true});
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/pos?mode=bills');
 await page.locator('.bill-select').first().click();
 await page.getByRole('button',{name:/^Settle · /}).click();
 const bill=page.getByRole('dialog',{name:/Bill/});
 await bill.getByRole('button',{name:'Card',exact:true}).click();
 await expect(bill).toContainText('Paid ₹131.26');
 await expect(bill).toContainText('Table freed.');
 await bill.getByRole('button',{name:/^Done/}).click();
 await expect(page.getByText(/T1: bill settled\./)).toBeVisible();
 await expect(page).toHaveURL(/\/pos/);
 expect(f.paymentAttempts).toHaveLength(1);
});
test('a new order keeps the POS header above the order screen',async({context,page})=>{
 await installOrders(context);
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/pos');
 await expect(page.getByRole('heading',{level:1,name:'Point of Sale'})).toBeVisible();
 await page.getByRole('button',{name:'Paneer'}).click();
 await expect(page.locator('.tk-total')).toContainText('₹125');
 await expect(page.getByRole('button',{name:'Note for Paneer'})).toBeVisible();
 await page.setViewportSize({width:360,height:800});
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 await page.getByRole('button',{name:'View order ›'}).click();
 await expect(page.getByRole('complementary',{name:'Table ticket'}).getByRole('button',{name:'Note for the whole order'})).toBeVisible();
 await page.goto('/pos');
 await page.getByRole('button',{name:'Orders',exact:true}).click();
 await expect(page).toHaveURL(/mode=bills/);
 await expect(page.getByRole('group',{name:'Other order views'}).getByRole('button',{name:'Takeaway tokens'})).toBeVisible();
 await expect(page.getByRole('button',{name:'+ New order'})).toBeVisible();
});
test('one header carries the order buttons and the details row works before the first KOT',async({context,page})=>{
 await installOrders(context);
 await context.route('**/api/tenants/current/live-tables/customer-capture',r=>r.fulfill({json:{mode:'optional'}}));
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos');
 const header=page.locator('.desk-header');
 await expect(header.getByRole('heading',{level:1,name:'Point of Sale'})).toBeVisible();
 await expect(header.getByRole('link',{name:/^Orders/})).toBeVisible();
 await expect(header.getByRole('button',{name:'+ New order'})).toBeDisabled();
 await expect(page.locator('.pos-header')).toHaveCount(0);
 const row=page.locator('.tk-details');
 await expect(row.getByRole('combobox',{name:'Table'})).toBeAttached();
 await expect(row.getByRole('group',{name:'Guests'})).toBeVisible();
 await expect(row.getByRole('button',{name:'Add customer'})).toBeVisible();
 await page.getByRole('button',{name:'Paneer'}).click();
 await expect(header.getByRole('button',{name:'+ New order'})).toBeEnabled();
 await page.screenshot({path:test.info().outputPath('stage1.png')});
 await page.setViewportSize({width:1100,height:800});
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 await page.screenshot({path:test.info().outputPath('stage1-narrow.png')});
 await page.setViewportSize({width:360,height:800});
 await expect(header.getByRole('heading',{level:1})).toHaveCount(0);
 await expect(page.locator('.pos-header')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 await header.page().setViewportSize({width:1366,height:800});
 await header.getByRole('link',{name:/^Orders/}).click();
 await expect(page).toHaveURL(/mode=bills/);
 await expect(page.locator('.desk-header .tk-head')).toHaveCount(0);
});
test('the billing section shows the total with tax and the change as dishes are added',async({context,page})=>{
 await installOrders(context);
 const asked=[];
 await context.route('**/api/tenants/current/billing/quote',r=>{
  const lines=r.request().postDataJSON().lines,subtotal=lines.reduce((n,l)=>n+l.unitMinor*l.quantity,0);
  asked.push(lines);
  return r.fulfill({json:{subtotalMinor:subtotal,taxMinor:subtotal/20,roundingMinor:0,totalMinor:subtotal*1.05}});
 });
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos');
 await page.getByRole('button',{name:'Paneer'}).click();
 const total=page.locator('.tk-total');
 await expect(total).toContainText('₹131.25');
 await page.getByRole('textbox',{name:'Cash received'}).fill('200');
 await expect(page.getByRole('status').filter({hasText:'Return'})).toContainText('₹68.75');
 await page.getByRole('radio',{name:'UPI'}).check();
 await expect(page.getByRole('textbox',{name:'Cash received'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'KOT & Print'})).toBeVisible();
 await page.screenshot({path:test.info().outputPath('stage2.png')});
 expect(asked.at(-1)).toEqual([expect.objectContaining({unitMinor:12500,quantity:1})]);
 await page.setViewportSize({width:360,height:800});
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
});
const quoteRoute=context=>context.route('**/api/tenants/current/billing/quote',r=>{
 const subtotal=r.request().postDataJSON().lines.reduce((n,l)=>n+l.unitMinor*l.quantity,0)||12500,tax=2*Math.round(subtotal*0.025);
 return r.fulfill({json:{subtotalMinor:subtotal,taxMinor:tax,roundingMinor:0,totalMinor:subtotal+tax}});
});
test('a takeaway is sent, billed and paid with one tap before it is served',async({context,page})=>{
 const f=await installOrders(context,{takeaway:true});
 await quoteRoute(context);
 // The server lets a takeaway be billed while its food is still in the kitchen.
 await context.route('**/billing/sessions/*/bill-request',r=>r.request().method()==='GET'?r.fulfill({json:{status:'none',revision:null,billId:null}}):r.fallback());
 let release;const held=new Promise(done=>release=done);
 await context.route('**/billing/bills/*/payments',async r=>{if(r.request().method()==='POST')await held;return r.fallback();});
 // The token cannot close until the food is served, as on the server.
 await context.route('**/live-tables/takeaways/*/close',r=>r.fulfill({status:409,json:{detail:'Settle the bill and mark the food served before closing this takeaway.'}}));
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos');
 await page.getByRole('button',{name:'Takeaway',exact:true}).click();
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('radio',{name:'UPI'}).check();
 await expect(page.locator('.tk-total')).toContainText('₹131.26');
 await page.screenshot({path:test.info().outputPath('stage3-1-before.png'),animations:'disabled'});
 await page.getByRole('button',{name:'Settle & Save'}).click();
 await expect(page.getByText('Making the bill and taking the payment…').or(page.getByText('Taking the payment…'))).toBeVisible();
 await page.screenshot({path:test.info().outputPath('stage3-2-paying.png'),animations:'disabled'});
 await expect(page.getByText('may not have reached the server')).toHaveCount(0);
 release();
 await expect(page.locator('.tk-settle')).toContainText('Paid ₹131.26');
 await expect(page.locator('.tk-settle')).toContainText('once the food is served');
 await expect(page.getByRole('group',{name:'Bill options'})).toHaveCount(0);
 await page.screenshot({path:test.info().outputPath('stage3-3-paid.png'),animations:'disabled'});
 expect(f.dispatchAttempts).toHaveLength(1);
 expect(f.billAttempts).toHaveLength(1);
 expect(f.paymentAttempts).toEqual([expect.objectContaining({method:'upi',amountMinor:13126})]);
 expect(f.settlementAttempts).toHaveLength(1);
});
test('an Other payment with a tip is named, then taken in one tap',async({context,page})=>{
 const f=await installOrders(context,{takeaway:true});
 await quoteRoute(context);
 await context.route('**/billing/sessions/*/bill-request',r=>r.request().method()==='GET'?r.fulfill({json:{status:'none',revision:null,billId:null}}):r.fallback());
 await context.route('**/live-tables/takeaways/*/close',r=>r.fulfill({status:409,json:{detail:'Settle the bill and mark the food served before closing this takeaway.'}}));
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos');
 await page.getByRole('button',{name:'Takeaway',exact:true}).click();
 await page.getByRole('button',{name:'Paneer'}).click();
 await expect(page.locator('.tk-total')).toContainText('₹131.26');
 await page.getByRole('radio',{name:'Other'}).check();
 await page.getByRole('textbox',{name:'Tip'}).fill('20');
 await expect(page.getByRole('status').filter({hasText:'Charge'})).toContainText('₹151.26');
 await page.screenshot({path:test.info().outputPath('stage5-1-other.png'),animations:'disabled'});
 await page.getByRole('button',{name:'Settle & Save'}).click();
 // Nothing says what the payment is yet, so nothing is billed or charged.
 const panel=page.locator('.tk-settle');
 await expect(panel).toContainText('Say what this payment is');
 expect(f.billAttempts).toHaveLength(0);
 await expect(panel.locator('[data-pay="other-confirm"]')).toContainText('Take ₹151.26');
 await expect(panel.locator('[data-pay="other-confirm"]')).toBeDisabled();
 await panel.locator('[data-other-note]').fill('Paytm wallet');
 await page.screenshot({path:test.info().outputPath('stage5-2-name.png'),animations:'disabled'});
 await panel.locator('[data-pay="other-confirm"]').click();
 await expect(panel).toContainText('Paid ₹131.26');
 await expect(panel).toContainText('Tip ₹20.00');
 await page.screenshot({path:test.info().outputPath('stage5-3-paid.png'),animations:'disabled'});
 expect(f.paymentAttempts).toEqual([expect.objectContaining({method:'other',note:'Paytm wallet',amountMinor:13126,tipMinor:2000})]);
 expect(f.billAttempts).toHaveLength(1);
 await page.setViewportSize({width:360,height:800});
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
});
test('a named Other payment and its tip are taken straight from the billing section',async({context,page})=>{
 const f=await installOrders(context,{takeaway:true});
 await quoteRoute(context);
 await context.route('**/billing/sessions/*/bill-request',r=>r.request().method()==='GET'?r.fulfill({json:{status:'none',revision:null,billId:null}}):r.fallback());
 await context.route('**/live-tables/takeaways/*/close',r=>r.fulfill({status:409,json:{detail:'Settle the bill and mark the food served before closing this takeaway.'}}));
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos');
 await page.getByRole('button',{name:'Takeaway',exact:true}).click();
 await page.getByRole('button',{name:'Paneer'}).click();
 await expect(page.locator('.tk-total')).toContainText('₹131.26');
 await page.getByRole('radio',{name:'Other'}).check();
 await page.getByRole('textbox',{name:'What is it?'}).fill('Paytm wallet');
 await page.getByRole('textbox',{name:'Tip'}).fill('20');
 await page.getByRole('button',{name:'Settle & Save'}).click();
 await expect(page.locator('.tk-settle')).toContainText('Paid ₹131.26');
 expect(f.paymentAttempts).toEqual([expect.objectContaining({method:'other',note:'Paytm wallet',amountMinor:13126,tipMinor:2000})]);
});
// Takes the only KOT through the kitchen screen and comes back to the order.
async function serveAll(page){
 const url=page.url();
 await page.goto('/kitchen');
 await page.getByRole('region',{name:'New',exact:true}).getByRole('button',{name:'Start cooking'}).click();
 await page.getByRole('region',{name:'Cooking',exact:true}).getByRole('button',{name:'Mark ready'}).click();
 await page.getByRole('region',{name:'Ready',exact:true}).getByRole('button',{name:'Mark served'}).click();
 await expect(page.getByRole('button',{name:'Mark served'})).toHaveCount(0);
 await page.goto(url);
 await expect(page.getByText('KOT #1')).toBeVisible();
}
test('a table whose food is not served can print its bill but not take payment',async({context,page})=>{
 const f=await installOrders(context);
 await quoteRoute(context);
 await context.route('**/billing/sessions/*/bill-request',r=>r.request().method()==='GET'?r.fulfill({json:{status:'none',revision:null,billId:null,serveFirst:true}}):r.fallback());
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos?mode=bills');
 await openPosSession(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 await page.getByRole('button',{name:'Dismiss'}).click();
 await expect(page.locator('.tk-total')).toContainText('₹131.26');
 await expect(page.getByText('You can settle after the food is served.')).toBeVisible();
 await expect(page.getByRole('button',{name:'Print bill'})).toBeEnabled();
 await expect(page.getByRole('button',{name:'Settle & Save'})).toBeDisabled();
 await expect(page.getByRole('radio',{name:'Cash'})).toHaveCount(0);
 const options=page.getByRole('group',{name:'Bill options'});
 await expect(options.getByRole('button',{name:'Part pay'})).toBeDisabled();
 await page.screenshot({path:test.info().outputPath('stage3-4-dine-in.png'),animations:'disabled'});
 await options.getByRole('button',{name:'Discount'}).click();
 const panel=page.getByRole('region',{name:'Print bill'});
 await expect(panel).toContainText('take the payment after serving');
 await expect(panel.locator('[data-pay]')).toHaveCount(0);
 await expect(panel.getByRole('button',{name:/^Print/})).toBeVisible();
 await panel.getByRole('button',{name:/^Close/}).click();
 await serveAll(page);
 await expect(page.getByRole('button',{name:'Settle & Save'})).toBeEnabled();
 await expect(page.getByRole('radio',{name:'Cash'})).toBeVisible();
 expect(f.paymentAttempts).toHaveLength(0);
});
test('discount, points, split and part payment open inside the order panel',async({context,page})=>{
 const f=await installOrders(context);
 await quoteRoute(context);
 let split=false;
 const bills=[1,2].map(index=>({billId:'91000000-0000-0000-0000-00000000000'+index,billNumber:'TEST/00000000'+index,index,totalMinor:5906,status:'issued',settled:false}));
 await context.route('**/billing/sessions/*/preview',r=>{
  const body=r.request().postDataJSON(),off=body.discount?1250:0,taxable=12500-off,tax=2*Math.round(taxable*0.025);
  return r.fulfill({json:{requestId:body.requestId,revision:'A'.repeat(64),previewFingerprint:'b'.repeat(64),couponCode:null,
   totals:{subtotalMinor:12500,discountMinor:off,serviceMinor:0,taxableMinor:taxable,taxMinor:tax,roundingMinor:0,totalMinor:taxable+tax},
   lines:[{orderId:'o',line:{orderItemId:'i',itemName:'Paneer',quantity:1,totalMinor:taxable+tax}}]}});
 });
 await context.route('**/billing/sessions/*/split',r=>{split=true;return r.fulfill({status:201,json:{}});});
 await context.route('**/billing/sessions/*/bill-request',r=>r.request().method()==='GET'&&split?r.fulfill({json:{status:'issued',revision:null,billId:bills[0].billId,splitBills:bills,canUndoSplit:true}}):r.fallback());
 await context.route('**/billing/bills/*/receipt',r=>split?r.fulfill({status:503,json:{}}):r.fallback());
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos?mode=bills');
 await openPosSession(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 const options=page.getByRole('group',{name:'Bill options'});
 await expect(options.getByRole('button',{name:'Discount'})).toBeDisabled();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 await serveAll(page);
 await expect(page.locator('.tk-total')).toContainText('₹131.26');
 await page.screenshot({path:test.info().outputPath('stage4-1-options.png'),animations:'disabled'});
 await context.route('**/billing/sessions/*/bill-request',r=>r.request().method()==='GET'&&!split?r.fulfill({json:{status:'none',revision:null,billId:null}}):r.fallback());
 const panel=page.locator('.tk-settle');
 await options.getByRole('button',{name:'Discount'}).click();
 await panel.getByText('Add discount').click();
 await panel.getByRole('radio',{name:'%'}).click();
 await panel.getByLabel('Discount percent').fill('10');
 await panel.locator('[data-action="apply-discount"]').click();
 await expect(panel.locator('.tb-due')).toContainText('₹118.12');
 await page.screenshot({path:test.info().outputPath('stage4-2-discount.png'),animations:'disabled'});
 await options.getByRole('button',{name:'Points'}).click();
 await expect(panel).toContainText('Points need a customer');
 await options.getByRole('button',{name:'Split'}).click();
 await expect(panel.getByRole('button',{name:'Equal portions'})).toBeVisible();
 await expect(panel.locator('[data-pay]')).toHaveCount(0);
 await page.screenshot({path:test.info().outputPath('stage4-3-split.png'),animations:'disabled'});
 await panel.getByRole('button',{name:'Equal portions'}).click();
 await panel.locator('[data-action="confirm-equal"]').click();
 await expect(panel.getByLabel('Split bills')).toContainText('TEST/000000002');
 await expect(page.getByRole('dialog',{name:/Bill/})).toHaveCount(0);
 await page.screenshot({path:test.info().outputPath('stage4-4-split-bills.png'),animations:'disabled'});
 expect(f.paymentAttempts).toHaveLength(0);
});
test('part payment is taken inside the order panel',async({context,page})=>{
 const f=await installOrders(context);
 await quoteRoute(context);
 await context.route('**/billing/sessions/*/bill-request',r=>r.request().method()==='GET'&&!f.billAttempts.length?r.fulfill({json:{status:'none',revision:null,billId:null}}):r.fallback());
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos?mode=bills');
 await openPosSession(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 await serveAll(page);
 await page.getByRole('group',{name:'Bill options'}).getByRole('button',{name:'Part pay'}).click();
 const panel=page.locator('.tk-settle');
 await panel.getByRole('button',{name:'Make the bill and take part of it'}).click();
 await expect(panel.locator('[data-method="upi"]')).toBeVisible();
 await panel.locator('[data-method="upi"]').click();
 await panel.locator('[data-amount]').fill('50');
 await page.screenshot({path:test.info().outputPath('stage4-5-part.png'),animations:'disabled'});
 await panel.locator('[data-action="record-payment"]').click();
 await expect.poll(()=>f.paymentAttempts.length).toBe(1);
 expect(f.paymentAttempts[0]).toMatchObject({method:'upi',amountMinor:5000});
});
// Opens table T1, sends one Paneer and has the kitchen serve it.
async function servedTable(page){
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos?mode=bills');
 await openPosSession(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
}
test('a cashier gives a served table a free bill with a manager approval',async({context,page})=>{
 const f=await installOrders(context,{staff:{role:'cashier',permissions:['tenant:read','tables:read','tables:manage','orders:read','orders:create','orders:update','kot:read','kot:create','kot:update_status','menu:read','billing:read','billing:checkout','payments:collect','billing:settle']}});
 await quoteRoute(context);
 await servedTable(page);
 const options=page.getByRole('group',{name:'Bill options'});
 await expect(options.getByRole('button',{name:'Free bill'})).toBeDisabled();
 await serveAll(page);
 await options.getByRole('button',{name:'Free bill'}).click();
 const panel=page.locator('.tk-settle'),make=panel.getByRole('button',{name:'Make bill free and close'});
 await expect(panel).toContainText('Worth ₹125.00. The guest pays nothing and there is no tax.');
 await expect(panel.locator('[data-pay]')).toHaveCount(0);
 await expect(make).toBeDisabled();
 await panel.getByRole('radio',{name:'Guest complaint'}).click();
 await panel.getByLabel('Mobile number or employee ID').fill('EMP-1');
 await panel.getByLabel('PIN').fill('111111');
 await make.click();
 await expect(panel.getByRole('alert')).toContainText('ID or PIN is not right');
 await panel.getByLabel('PIN').fill('246810');
 await make.click();
 await expect(panel).toContainText('Free bill');
 await expect(panel).toContainText('Nothing to collect');
 await expect(page.locator('iframe[data-receipt-frame]').first().contentFrame().locator('.bill')).toContainText('Complimentary');
 expect(f.freeAttempts).toHaveLength(2);
 expect(f.freeAttempts[1]).toMatchObject({reasonCode:'guest_complaint',approverEmployeeId:'EMP-1'});
 expect(f.freeAttempts[1].operationId).not.toBe(f.freeAttempts[0].operationId);
 expect(f.billAttempts).toHaveLength(0);
 expect(f.paymentAttempts).toHaveLength(0);
});
const cashierRights=['tenant:read','tables:read','tables:manage','orders:read','orders:create','orders:update','kot:read','kot:create','kot:update_status','menu:read','billing:read','billing:checkout','payments:collect','billing:settle'];
test('a dish is returned from the order screen with a second person and a printed credit note',async({context,page})=>{
 const f=await installOrders(context,{loseReturn:true,staff:{role:'cashier',permissions:cashierRights}});
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos?mode=bills');
 await openPosSession(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'One more Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 await serveAll(page);
 await page.getByRole('button',{name:'Settle & Save'}).click();
 const settle=page.locator('.tk-settle');
 await settle.getByLabel('Cash received (₹)').fill('300');
 await settle.getByRole('button',{name:'Cash',exact:true}).click();
 await expect.poll(()=>f.payments.length).toBe(1);
 await page.goto('/pos?mode=new');
 await page.getByRole('button',{name:'Sales return'}).click();
 const box=page.getByRole('dialog',{name:/Sales return/});
 await box.getByLabel('Bill number or customer').fill('9');
 await box.getByRole('button',{name:'Find'}).click();
 await expect(box).toContainText('No paid bill matches.');
 await box.getByLabel('Bill number or customer').fill('1');
 await box.getByRole('button',{name:'Find'}).click();
 await box.getByRole('button',{name:/TEST\/000000001/}).click();
 const refund=box.locator('[data-action="return"]');
 await expect(refund).toBeDisabled();
 await box.getByRole('checkbox',{name:/2 × Paneer/}).check();
 await expect(box.locator('[data-return-total]')).toHaveText('₹262.50');
 await box.getByRole('button',{name:'One less'}).click();
 await expect(box.locator('[data-return-total]')).toHaveText('₹131.25');
 await box.getByLabel('Reason').selectOption({label:'Wrong dish served'});
 await box.getByRole('radio',{name:'Cash'}).click();
 await box.getByLabel('Mobile number or employee ID').fill('EMP-1');
 await box.getByLabel('PIN').fill('111111');
 await refund.click();
 await expect(box.getByRole('alert')).toContainText('ID or PIN is not right');
 // The answer is lost. The dishes stay locked and the next tap sends the same return.
 await box.getByLabel('PIN').fill('246810');
 await refund.click();
 await expect(box.getByRole('alert')).toContainText('It will not be refunded twice');
 await expect(box.getByRole('button',{name:'One more'})).toBeDisabled();
 await box.getByLabel('PIN').fill('246810');
 await refund.click();
 await expect(box.locator('[data-return-done]')).toContainText('Give back ₹131.25 by Cash');
 await expect(page.locator('iframe[data-receipt-frame]').last().contentFrame().locator('.bill')).toContainText('CN/TEST/000001');
 expect(f.returnAttempts).toHaveLength(3);
 expect(f.returnAttempts[2]).toEqual(f.returnAttempts[1]);
 expect(f.returnAttempts[2]).toMatchObject({lines:[{quantity:1}],reasonCode:'wrong_dish',refundMethod:'cash',expectedTotalMinor:13125});
 expect(f.creditNotes).toHaveLength(1);
 await box.getByRole('button',{name:'Done'}).click();
 await expect(box).toHaveCount(0);
 // Opened again, the bill shows its credit note and only one dish is left to return.
 await page.getByRole('button',{name:'Sales return'}).click();
 await box.getByRole('button',{name:/TEST\/000000001/}).click();
 await expect(box).toContainText('1 already returned');
 await box.getByRole('checkbox',{name:/2 × Paneer/}).check();
 await expect(box.locator('[data-return-total]')).toHaveText('₹131.25');
});
test('sales return is not offered to staff who cannot take payment',async({context,page})=>{
 await installOrders(context,{staff:{role:'cashier',permissions:cashierRights.filter(p=>p!=='payments:collect')}});
 await page.setViewportSize({width:1366,height:800});
 await page.goto('/pos?mode=new');
 await expect(page.getByRole('heading',{name:'Point of Sale'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Sales return'})).toHaveCount(0);
});
test('a printed bill is replaced by a free one',async({context,page})=>{
 const f=await installOrders(context);
 await quoteRoute(context);
 await servedTable(page);
 await serveAll(page);
 await page.getByRole('button',{name:'Settle & Save'}).click();
 const panel=page.locator('.tk-settle');
 await panel.getByRole('button',{name:'Print the bill first'}).click();
 await panel.locator('[data-action="print-bill"]').click();
 await expect.poll(()=>f.billAttempts.length).toBe(1);
 await expect(panel.locator('[data-action="reprint"]')).toBeVisible();
 await page.getByRole('group',{name:'Bill options'}).getByRole('button',{name:'Free bill'}).click();
 await panel.getByRole('radio',{name:'Other'}).click();
 await panel.getByLabel('Note').fill('Chef tasting');
 await panel.getByRole('button',{name:'Make bill free and close'}).click();
 await expect(panel).toContainText('Nothing to collect');
 await expect(panel).toContainText('TEST/000000002');
 expect(f.freeAttempts).toEqual([expect.objectContaining({reasonCode:'other',note:'Chef tasting',billId:'91000000-0000-0000-0000-000000000001'})]);
 expect(f.paymentAttempts).toHaveLength(0);
});
test('holds a new order on the device and resumes it',async({context,page})=>{
 const f=await installOrders(context);
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/pos');
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'Hold'}).click();
 await expect(page.locator('.tk-line').filter({hasText:'Paneer'})).toHaveCount(0);
 await page.reload();
 await page.getByRole('button',{name:'Held 1'}).click();
 const held=page.getByRole('dialog',{name:'Held orders'});
 await expect(held).toContainText('₹125');
 await held.getByRole('button',{name:'Resume'}).click();
 await expect(page.locator('.tk-total')).toContainText('₹125');
 await expect(page.getByRole('button',{name:'Held 1'})).toHaveCount(0);
 expect(f.dispatchAttempts).toHaveLength(0);
});
test('a table on the floor opens the same Point of Sale screen with that table already chosen',async({context,page})=>{
 await installOrders(context,{available:true});
 await page.setViewportSize({width:1366,height:633});
 const screen=()=>page.locator('body').evaluate(b=>b.innerText.replace(/\s+/g,' ').trim());
 await page.goto('/pos');
 await page.getByRole('combobox',{name:'Table'}).selectOption({index:1});
 await page.getByRole('button',{name:'Paneer'}).click();
 await expect(page.locator('.tk-pick')).toContainText('Table T1');
 await expect(page.getByRole('group',{name:'Guests'})).toBeVisible();
 const fromMenu=await screen();
 await page.goto('/live-tables');
 await page.getByRole('link',{name:'Start order on table T1'}).click();
 await expect(page).toHaveURL(/\/pos\?table=/);
 await expect(page.getByRole('heading',{level:1,name:'Point of Sale'})).toBeVisible();
 await expect(page.locator('.tk-pick')).toContainText('Table T1');
 await page.getByRole('button',{name:'Paneer'}).click();
 await expect.poll(screen).toBe(fromMenu);
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page).toHaveURL(/\/ticket\/session\//);
 await expect(page.getByRole('heading',{level:1,name:'Point of Sale'})).toBeVisible();
 await expect(page.getByRole('group',{name:'Order type'}).getByRole('button',{name:'Dine-in'})).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('.tk-pick')).toContainText('Table T1');
 await expect(page.getByText('KOT #1')).toBeVisible();
});
test('the customer dialog takes an optional name and the row shows only that name beside the order note pen',async({context,page})=>{
 await installOrders(context);
 await context.route('**/api/tenants/current/live-tables/customer-capture',r=>r.fulfill({json:{mode:'optional'}}));
 await context.route(u=>u.pathname.endsWith('/customers/lookup'),r=>r.fulfill({json:{customer:null}}));
 await page.setViewportSize({width:1366,height:633});
 await page.goto('/pos');
 await page.getByRole('button',{name:'Paneer'}).click();
 const row=page.locator('.tk-details');
 await row.getByRole('button',{name:'Add customer'}).click();
 const dialog=page.getByRole('dialog',{name:'Customer'});
 await expect(dialog.getByRole('button',{name:'Save'})).toBeDisabled();
 await dialog.getByLabel('Name (optional)').fill('Asha Verma');
 await dialog.getByLabel('Mobile number').fill('9876543210');
 await expect(dialog.getByText('New customer.')).toBeVisible();
 await dialog.getByRole('button',{name:'Save'}).click();
 await expect(dialog).toBeHidden();
 await expect(row.locator('.tc-chip')).toHaveText('Asha Verma');
 const pen=row.getByRole('button',{name:'Note for the whole order'});
 await expect(pen).toHaveText('✎');
 const [name,note,guests]=[await row.locator('.tc-chip').boundingBox(),await pen.boundingBox(),await row.getByRole('group',{name:'Guests'}).boundingBox()];
 expect(Math.abs(name.y-note.y)).toBeLessThanOrEqual(1);
 const plus=await row.locator('.tk-guests button').last().boundingBox();
 expect(plus.x+plus.width).toBeLessThan(guests.x+guests.width);
 await pen.click();
 await expect(page.getByRole('dialog')).toBeVisible();
});
test('the whole order panel fits a short laptop screen and only the dishes scroll',async({context,page})=>{
 await installOrders(context);
 await page.setViewportSize({width:1366,height:633});
 await page.goto('/pos');
 await page.getByRole('button',{name:'Paneer'}).click();
 const box=l=>l.evaluate(e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,hidden:e.scrollHeight-e.clientHeight};});
 const panel=page.locator('.tk-ticket');
 await expect(page.getByRole('button',{name:'KOT & Print'})).toBeInViewport({ratio:1});
 const details=await box(page.locator('.tk-details'));
 expect(details.bottom-details.top).toBeGreaterThanOrEqual(38);
 expect(details.hidden).toBeLessThanOrEqual(0);
 expect((await box(panel)).bottom).toBeLessThanOrEqual(633);
 expect((await box(panel)).hidden).toBeLessThanOrEqual(0);
 // All five buttons are there from the start; the two for the bill wait, and the line below says why.
 const last=page.locator('.tk-foot .tk-actions button');
 await expect(last).toHaveText(['Hold','KOT','KOT & Print','Print bill','Settle & Save']);
 for(const name of ['Print bill','Settle & Save'])await expect(page.getByRole('button',{name})).toBeDisabled();
 await expect(page.getByText('Send the KOT first. You can settle after the food is served.')).toBeInViewport({ratio:1});
 // A long order: the dishes scroll inside the panel, and the row above and the buttons below stay in place.
 await page.locator('.tk-lines').evaluate(list=>{for(let i=0;i<9;i++)list.append(list.firstElementChild.cloneNode(true));});
 expect((await box(page.locator('.tk-scroll'))).hidden).toBeGreaterThan(0);
 expect((await box(panel)).hidden).toBeLessThanOrEqual(0);
 expect((await box(page.locator('.tk-details'))).hidden).toBeLessThanOrEqual(0);
 await expect(page.getByRole('button',{name:'KOT & Print'})).toBeInViewport({ratio:1});
});
test('dialogs on the order screen end with two matching buttons',async({context,page})=>{
 await installOrders(context);
 await page.goto('/pos');
 await page.getByRole('button',{name:'Paneer'}).click();
 for(const [open,cancel,main] of [['Note for Paneer','Cancel','Done'],['Open item','Cancel','Add to order']]){
  await page.getByRole('button',{name:open,exact:true}).click();
  const dialog=page.getByRole('dialog');
  const [a,b]=await Promise.all([cancel,main].map(name=>dialog.getByRole('button',{name,exact:true}).evaluate(e=>{const s=getComputedStyle(e);return {height:e.offsetHeight,radius:s.borderRadius,font:s.fontSize};})));
  expect(a).toEqual(b);
  expect(a.height).toBeGreaterThanOrEqual(44);
  await dialog.getByRole('button',{name:cancel,exact:true}).click();
 }
});
