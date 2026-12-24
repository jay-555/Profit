const {test,expect}=require('@playwright/test');
const {createHmac,randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const tenant='71000000-0000-0000-0000-000000000001',outlet='74000000-0000-0000-0000-000000000001',other='74000000-0000-0000-0000-000000000002';
const waiter='72000000-0000-0000-0000-000000000001',owner='72000000-0000-0000-0000-000000000002',table='76000000-0000-0000-0000-000000000001';
const live='/api/tenants/current/live-tables',orders='/api/tenants/current/orders',origin='http://127.0.0.1:4200';
function token(id){
 const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
 const now=Math.floor(Date.now()/1000);
 const body=encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub:id,role:'authenticated',aud:'authenticated',iss:process.env.Supabase__Url+'/auth/v1',iat:now,exp:now+3600});
 return body+'.'+createHmac('sha256',process.env.Supabase__JwtSecret).update(body).digest('base64url');
}
async function contextFor(browser,id){
 const context=await browser.newContext({baseURL:origin,serviceWorkers:'block'});
 context.setDefaultTimeout(12000);
 context.setDefaultNavigationTimeout(20000);
 const jwt=token(id);
 await context.addInitScript(({id,jwt,tenant,outlet})=>{
  localStorage.setItem('sb-your_project_ref-auth-token',JSON.stringify({access_token:jwt,refresh_token:'fixture-only',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:{id,aud:'authenticated',role:'authenticated',email:'fixture@example.invalid',app_metadata:{},user_metadata:{},created_at:new Date().toISOString()}}));
  localStorage.setItem('hospitality_os_active_tenant_id',tenant);
  sessionStorage.setItem('hos_outlet_'+id+'_'+tenant,outlet);
 },{id,jwt,tenant,outlet});
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 return {context,headers:{Authorization:'Bearer '+jwt,'X-Tenant-Id':tenant,'X-Outlet-Id':outlet}};
}
async function status(response,expected){
 expect(response.status(),await response.text()).toBe(expected);
 return expected===204?null:response.json();
}
test('real waiter onboarding, occupied review, paging and POS authorization',async({browser})=>{
 expect(process.env.GITHUB_ACTIONS).toBe('true');
 const w=await contextFor(browser,waiter),p=await contextFor(browser,owner),w2=await contextFor(browser,'72000000-0000-0000-0000-000000000003');
 try{
  console.log('[WTR acceptance] onboarding');
  const page=await w.context.newPage();
  await page.setViewportSize({width:390,height:844});
  await page.goto('/waiter');
  const select=page.getByRole('button',{name:'Select table WTR-01'});
  await select.click();
  await page.getByLabel('Number of guests').fill('5');
  await expect(page.getByRole('button',{name:'Continue to customer details'})).toBeDisabled();
  await page.getByLabel('Number of guests').fill('2');
  await page.getByRole('button',{name:'Continue to customer details'}).click();
  await expect(page.getByRole('button',{name:'Start dining session'})).toBeDisabled();
  await page.getByLabel('Phone number').fill('9876543210');
  await expect(page.getByText('New customer',{exact:true})).toBeVisible();
  await page.getByLabel('Name (optional)').fill('Browser Guest');
  // Commit the real request, then deliberately lose only its response.
  let lostPayload,lostReceipt;
  await page.route('**/open-scoped',async route=>{
    const response=await route.fetch();
    expect(response.status()).toBe(200);
    lostPayload=route.request().postDataJSON();lostReceipt=await response.json();
    await route.abort('failed');
  },{times:1});
  await page.getByRole('button',{name:'Start dining session'}).click();
  await expect(page.getByRole('button',{name:'Recover opening'})).toBeVisible();
  const opened=page.waitForResponse(x=>x.url().endsWith('/open-scoped')&&x.request().method()==='POST');
  await page.getByRole('button',{name:'Recover opening'}).click();
  const response=await opened;expect(response.status()).toBe(200);
  const receipt=await response.json(),payload=response.request().postDataJSON(),session=receipt.sessionId;
  expect(payload).toEqual(lostPayload);expect(receipt).toEqual(lostReceipt);
  await expect(page.getByRole('button',{name:'Recover opening'})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
  const replay=await status(await w.context.request.post(live+'/'+table+'/open-scoped',{headers:w.headers,data:payload}),200);
  expect(replay.sessionId).toBe(session);
  const review=page.getByRole('button',{name:'Review session for table WTR-01'});
  await expect(review).toBeVisible();
  await review.click();
  const panel=page.getByRole('region',{name:'Verified dining session'});
  await expect(panel).toContainText('Browser Guest');
  await expect(panel).toContainText('+919876543210');
  await expect(panel).toContainText('No orders on this session yet.');
  await page.getByRole('button',{name:'Close session details'}).click();
  const pos=await p.context.newPage();
  await pos.goto('/live-tables');
  await expect(pos.locator('.live-grid .live-table').filter({hasText:'WTR-01'})).toHaveAttribute('data-status','occupied');
  const legacy=await status(await p.context.request.get(live+'/sessions/'+session+'/customer',{headers:p.headers}),200);
  expect(legacy.customer.phone).toBe('+919876543210');
  // Actual waiter ordering UI, before the large-session pagination fixture.
  // The classic waiter and POS order screens open only with bill=1; other links land on the ticket.
  await page.goto('/waiter/session/'+session+'?outlet='+outlet+'&bill=1');
  await expect(page.getByRole('heading',{name:'Waiter order',exact:true})).toBeVisible();
  const shortcuts=page.getByRole('navigation',{name:'Waiter shortcuts'});
  await expect(shortcuts).toBeVisible();
  await shortcuts.getByRole('button',{name:'Rounds'}).click();
  await expect(page.getByRole('heading',{name:'Session rounds'})).toBeFocused();
  await shortcuts.getByRole('button',{name:'Menu',exact:true}).click();
  await expect(page.getByLabel('Search dishes')).toBeFocused();
  await page.getByRole('button',{name:'Browser menu',exact:true}).click();
  await page.getByLabel('Search dishes').fill('not a dish');
  await expect(page.getByText('No matching dishes.')).toBeVisible();
  await page.getByLabel('Search dishes').fill('Browser Tea');
  const add=page.getByRole('button',{name:'Add Browser Tea',exact:true});
  await expect(add).toBeEnabled();await add.click();
  const cart=page.getByRole('complementary',{name:'Session orders'});
  // A notification during creation may require a deliberate second selection.
  const increase=cart.getByRole('button',{name:'Increase Browser Tea'});
  await expect(cart.getByText('Current order · draft')).toBeVisible();
  // Wait for the initial lazy creation/add chain and any realtime refresh to settle.
  await expect(add).toBeEnabled();
  console.log('[WTR acceptance] first-item verification');
  const initialPage=await status(await w.context.request.get(orders+'/session/'+session,{headers:w.headers}),200);
  expect(initialPage.orders.filter(o=>o.status==='draft')).toHaveLength(1);
  const initialDraft=await status(await w.context.request.get(orders+'/'+initialPage.orders.find(o=>o.status==='draft').id,{headers:w.headers}),200);
  expect(initialDraft.items.length).toBeLessThanOrEqual(1);
  if(initialDraft.items.length===0){await add.click();}
  await expect(increase).toHaveCount(1);
  await expect(increase).toBeEnabled();
  // Wait for the coalesced OrdersChanged readback. Starting a note before
  // that refresh leaves an unsaved draft protected by the stale-order guard.
  const draftUrl=orders+'/'+initialDraft.order.id;
  const quantityRefresh=page.waitForResponse(async res=>{
    if(res.request().method()!=='GET'||new URL(res.url()).pathname!==draftUrl||!res.ok())return false;
    const details=await res.json();
    return details.items.length===1&&details.items[0].quantity===2;
  });
  await increase.click();
  await quantityRefresh;
  const notes=cart.getByLabel('Cooking instructions (save before leaving)');
  await expect(notes).toBeEditable();
  await notes.fill('Waiter browser note');
  const saveNotes=cart.getByRole('button',{name:'Save notes'});
  await expect(saveNotes).toBeEnabled();
  await saveNotes.click();
  await expect(cart.getByRole('button',{name:'Review and confirm'})).toBeEnabled();
  // Two independent waiter identities submit the same expected version.
  const draftPage=await status(await w.context.request.get(orders+'/session/'+session,{headers:w.headers}),200);
  const draft=draftPage.orders.find(o=>o.status==='draft');
  const stored=await status(await w.context.request.get(orders+'/'+draft.id,{headers:w.headers}),200);
  expect(stored.items[0]).toMatchObject({quantity:2,notes:'Waiter browser note'});
  const estimatePath='/api/tenants/current/dining/sessions/'+session+'/payable';
  const readEstimate=()=>w.context.request.get(estimatePath,{headers:w.headers});
  const draftEstimate=await status(await readEstimate(),200);
  expect(draftEstimate).toMatchObject({sessionId:session,currency:'INR',issued:false,draftSubtotalMinor:20000});
  expect(draftEstimate.confirmedPayableMinor).toBeNull();
  const estimatePanel=page.getByRole('status',{name:'Session estimate'});
  await expect(estimatePanel).toContainText('No confirmed items');
  await expect(estimatePanel).toContainText('₹200.00');
  expect((await w.context.request.get(estimatePath,{headers:{...w.headers,'X-Outlet-Id':other}})).status()).toBe(403);
  const itemPath=orders+'/'+draft.id+'/items/'+stored.items[0].id;
  console.log('[WTR acceptance] concurrent cart');
  const race=await Promise.all([w,w2].map(actor=>actor.context.request.put(itemPath,{headers:actor.headers,data:{version:stored.order.version,quantity:2,notes:'Waiter browser note'}})));
  expect(race.map(x=>x.status()).sort()).toEqual([200,409]);
  await page.getByRole('button',{name:'Refresh workspace'}).click();
  await page.getByLabel('Search dishes').fill('Browser Coffee');
  const coffee=page.getByRole('button',{name:'Add Browser Coffee',exact:true});
  await expect(coffee).toBeEnabled();await coffee.click();
  const custom=page.getByRole('region',{name:'Customize menu item'});
  await custom.getByLabel(/Large/).check();
  await expect(custom.getByRole('button',{name:'Add customized item'})).toBeDisabled();
  await custom.getByLabel(/Extra milk/).check();
  await expect(custom).toContainText('₹180.00');
  // Change actual outlet price after selection; backend must reject stale expectation.
  execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',"UPDATE public.outlet_variant_overrides SET price_override=190 WHERE variant_id='79100000-0000-0000-0000-000000000001'"]);
  console.log('[WTR acceptance] stale outlet price');
  // Independently require the server price guard, even if realtime already
  // invalidates the browser selection and prevents its request.
  const beforeStale=await status(await w.context.request.get(orders+'/'+draft.id,{headers:w.headers}),200);
  const staleItem=randomUUID();
  const rejected=await w.context.request.post(orders+'/'+draft.id+'/items',{headers:w.headers,data:{
    itemId:staleItem,menuItemId:'79000000-0000-0000-0000-000000000002',
    variantId:'79100000-0000-0000-0000-000000000001',
    modifierOptionIds:['79300000-0000-0000-0000-000000000001'],
    version:beforeStale.order.version,quantity:1,notes:null,expectedLineTotal:180
  }});
  await status(rejected,409);
  const afterStale=await status(await w.context.request.get(orders+'/'+draft.id,{headers:w.headers}),200);
  expect(afterStale.order.version).toBe(beforeStale.order.version);
  expect(afterStale.subtotal).toBe(beforeStale.subtotal);
  expect(afterStale.items).toEqual(beforeStale.items);
  // Do not force a click on a stale/disabled UI. Discard the old selection
  // and reload the catalog before the normal browser add at the new price.
  await custom.getByRole('button',{name:'Close customization'}).click();
  await page.getByRole('button',{name:'Refresh workspace'}).click();
  await expect(coffee).toBeEnabled();await coffee.click();
  await custom.getByLabel(/Large/).check();await custom.getByLabel(/Extra milk/).check();
  await expect(custom).toContainText('₹190.00');
  await custom.getByRole('button',{name:'Add customized item'}).click();
  await expect(cart.getByText('Browser Coffee · Large',{exact:true})).toBeVisible();
  await expect(cart.getByRole('button',{name:'Review and confirm'})).toBeEnabled();
  // Direct HTTP calls must not bypass the waiter acknowledgment contract.
  const reviewState=await status(await w.context.request.get(orders+'/'+draft.id,{headers:w.headers}),200);
  const confirmPath=orders+'/'+draft.id+'/confirm';
  for(const data of [
    {version:reviewState.order.version},
    {version:reviewState.order.version,expectedSubtotal:reviewState.subtotal},
    {version:reviewState.order.version,customerAcknowledged:true}
  ]) await status(await w.context.request.post(confirmPath,{headers:w.headers,data}),400);
  await status(await w.context.request.post(confirmPath,{headers:w.headers,data:{version:reviewState.order.version,expectedSubtotal:reviewState.subtotal+1,customerAcknowledged:true}}),409);
  await status(await w.context.request.post(confirmPath,{headers:w.headers,data:{version:reviewState.order.version-1,expectedSubtotal:reviewState.subtotal,customerAcknowledged:true}}),409);
  const unchanged=await status(await w.context.request.get(orders+'/'+draft.id,{headers:w.headers}),200);
  expect(unchanged).toEqual(reviewState);
  // Complete the direct API probes before opening a customer review. A delayed
  // order notification can invalidate a review; recover through the normal UI,
  // never force the disabled confirmation or bypass customer acknowledgment.
  const reviewButton=cart.getByRole('button',{name:'Review and confirm'});
  const confirm=cart.getByRole('button',{name:'Confirm order',exact:true});
  const acknowledgment=cart.getByLabel('I have reviewed these items and quantities with the customer.');
  await expect(async()=>{
    await page.getByRole('button',{name:'Refresh workspace'}).click();
    await expect(reviewButton).toBeEnabled({timeout:5000});
    await reviewButton.click();
    await expect(confirm).toBeDisabled();
    await acknowledgment.check();
    await expect(confirm).toBeEnabled({timeout:3000});
  }).toPass({timeout:20000});
  console.log('[WTR acceptance] confirmation recovery');
  let confirmedId;
  await page.route('**/orders/*/confirm',async route=>{
    const response=await route.fetch();expect(response.status()).toBe(200);
    confirmedId=(await response.json()).order.id;await route.abort('failed');
  },{times:1});
  await confirm.click();
  await expect(cart.getByRole('button',{name:'Verify confirmation status'})).toBeVisible();
  await page.reload();
  await expect(cart.getByRole('button',{name:'Verify confirmation status'})).toBeEnabled();
  await cart.getByRole('button',{name:'Verify confirmation status'}).click();
  await expect(cart.getByText('Current order · confirmed')).toBeVisible();
  // Omit the optional browser flag: authenticated waiter rules still apply.
  const startRound=(actor,orderId)=>actor.context.request.post(orders,{
    headers:actor.headers,data:{orderId,sessionId:session}
  });
  expect((await status(await startRound(w2,randomUUID()),409)).code).toBe('dispatch_pending');
  const another=cart.getByRole('button',{name:'Add another round'});
  await expect(another).toBeDisabled();
  await expect(cart.getByRole('button',{name:'Review and send',exact:true})).toBeEnabled();
  await cart.getByRole('button',{name:'Review and send',exact:true}).click();
  const dispatchPanel=cart.getByRole('region',{name:'Kitchen dispatch'});
  await expect(dispatchPanel).toContainText('2 items');
  await expect(dispatchPanel).toContainText('390.00');
  await expect(dispatchPanel).toContainText('before taxes and discounts');
  const mobileSend=dispatchPanel.getByRole('button',{name:'Confirm send to kitchen'});
  expect((await mobileSend.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await dispatchPanel.getByRole('button',{name:'Back',exact:true}).click();
  await expect(dispatchPanel.getByRole('button',{name:'Review and send',exact:true})).toBeEnabled();
  await dispatchPanel.getByRole('button',{name:'Review and send',exact:true}).click();
  console.log('[WTR acceptance] dispatch recovery');
  let waiterDispatch;
  await page.route('**/kot/dispatch',async route=>{
    const response=await route.fetch();expect(response.status()).toBe(201);
    waiterDispatch=await response.json();await route.abort('failed');
  },{times:1});
  await cart.getByRole('button',{name:'Confirm send to kitchen'}).click();
  await expect(cart.getByRole('alert')).toContainText(/Retry|retry|verified/);
  await cart.getByRole('button',{name:'Refresh kitchen status'}).click();
  await expect(cart.getByText('Kitchen dispatch already recorded for this order.')).toBeVisible();
  expect(waiterDispatch).toHaveLength(2);
  await expect(another).toBeEnabled();
  expect((await another.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await expect(cart.getByText(/Read-only round/)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
  // New browser context has no dispatch receipt; authoritative server tickets
  // must still prevent sending again. Check the same order on a second device.
  const freshDevice=await contextFor(browser,waiter);
  try{
    const freshPage=await freshDevice.context.newPage();
    await freshPage.setViewportSize({width:390,height:844});
    await freshPage.goto(page.url());
    const freshCart=freshPage.getByRole('complementary',{name:'Session orders'});
    const freshChoice=freshCart.locator('button.order-choice').filter({hasText:confirmedId.slice(0,8)});
    await expect(freshChoice).toBeVisible();await freshChoice.click();
    await expect(freshCart.getByText('Kitchen dispatch already recorded for this order.')).toBeVisible();
    await expect(freshCart.getByRole('button',{name:'Review and send',exact:true})).toHaveCount(0);
  }finally{await freshDevice.context.close();}
  expect(waiterDispatch.map(t=>t.stationName).sort()).toEqual(['Browser drinks','Browser kitchen']);
  const waiterOrder=await status(await p.context.request.get(orders+'/'+confirmedId,{headers:p.headers}),200);
  expect(waiterOrder.order.status).toBe('confirmed');expect(waiterOrder.subtotal).toBe(390);
  const estimateResponse=await readEstimate();
  expect(estimateResponse.headers()['cache-control']).toContain('no-store');
  const unservedEstimate=await status(estimateResponse,200);
  expect(unservedEstimate).toMatchObject({draftSubtotalMinor:0,confirmedPayableMinor:41000});
  await expect(estimatePanel).toContainText('₹410.00');
  await expect(estimatePanel).toContainText('₹0.00');
  expect(unservedEstimate.revision).not.toBe(draftEstimate.revision);
  expect((await status(await readEstimate(),200)).revision).toBe(unservedEstimate.revision);
  const createdRound=page.waitForResponse(res=>res.request().method()==='POST'&&new URL(res.url()).pathname===orders);
  await another.click();
  const extra=await status(await createdRound,201);
  expect(extra.id).not.toBe(confirmedId);
  await expect(cart.getByText(/Editing this cart only/)).toBeVisible();
  await expect(shortcuts.getByRole('button',{name:'Cart · 0'})).toBeVisible();
  await expect(cart.getByRole('button',{name:/Confirmed/})).toContainText(confirmedId.slice(0,8));
  await status(await p.context.request.post(orders+'/'+extra.id+'/cancel',{
    headers:p.headers,data:{version:extra.version,reason:'Unused mobile cart'}
  }),200);
  // Both waiters see the same unserved, fully dispatched order. Only one
  // additional draft can win. A lost response must replay the same order.
  const attempts=[w,w2].map(actor=>({actor,id:randomUUID()}));
  const starts=await Promise.all(attempts.map(a=>startRound(a.actor,a.id)));
  expect(starts.map(r=>r.status()).sort()).toEqual([201,409]);
  const won=starts.findIndex(r=>r.status()===201);
  const round=await status(starts[won],201);
  expect(round.id).toBe(attempts[won].id);
  expect((await status(starts[1-won],409)).code).toBe('draft_exists');
  expect(await status(await startRound(attempts[won].actor,round.id),200)).toEqual(round);
  await status(await startRound(attempts[1-won].actor,round.id),409);
  const populated=round.id,actorForRound=attempts[won].actor;
  const kot='/api/tenants/current/kot';
  console.log('[WTR acceptance] unpaid additional round');
  await status(await actorForRound.context.request.post(orders+'/'+populated+'/items',{
    headers:actorForRound.headers,data:{itemId:randomUUID(),menuItemId:'79000000-0000-0000-0000-000000000001',
      version:round.version,quantity:2,notes:'Less sugar',expectedLineTotal:200}
  }),200);
  const mixed=await status(await readEstimate(),200);
  expect(mixed).toMatchObject({draftSubtotalMinor:20000,confirmedPayableMinor:41000});
  await status(await actorForRound.context.request.post(orders+'/'+populated+'/confirm',{
    headers:actorForRound.headers,data:{version:1,expectedSubtotal:200,customerAcknowledged:true}
  }),200);
  const combined=await status(await readEstimate(),200);
  expect(combined).toMatchObject({draftSubtotalMinor:0,confirmedPayableMinor:62000});
  expect(combined.revision).not.toBe(mixed.revision);
  await expect(estimatePanel).toContainText('₹620.00',{timeout:10000});
  const audit=await status(await p.context.request.get(orders+'/'+confirmedId+'/events',{headers:p.headers}),200);
  expect(audit.events.some(e=>e.eventType==='confirmed'&&e.reason==='customer_acknowledged'&&e.version===waiterOrder.order.version)).toBe(true);
  const teaLine=waiterOrder.items.find(i=>i.itemName==='Browser Tea');expect(teaLine.quantity).toBe(2);expect(teaLine.notes).toBe('Waiter browser note');
  const coffeeLine=waiterOrder.items.find(i=>i.itemName==='Browser Coffee');expect(coffeeLine.unitPrice).toBe(190);expect(coffeeLine.modifiers[0].unitPrice).toBe(0);
  expect((await w.context.request.post('/api/tenants/current/kot/dispatch',{headers:{...w.headers,'X-Outlet-Id':other},data:{orderId:confirmedId,dispatchId:randomUUID(),version:waiterOrder.order.version}})).status()).toBe(403);
  expect((await w.context.request.post('/api/tenants/current/kot/dispatch',{headers:w.headers,data:{orderId:confirmedId,dispatchId:randomUUID(),version:waiterOrder.order.version}})).status()).toBe(409);
  expect((await w.context.request.post('/api/tenants/current/kot/tickets/'+waiterDispatch[0].id+'/start',{headers:w.headers,data:{version:0}})).status()).toBe(403);
  // Inspect real station-scoped ticket details and immutable preparation snapshots.
  const teaTicket=waiterDispatch.find(t=>t.stationName==='Browser kitchen');
  const coffeeTicket=waiterDispatch.find(t=>t.stationName==='Browser drinks');
  const detailFor=t=>p.context.request.get('/api/tenants/current/kot/tickets/'+t.id,{headers:p.headers}).then(r=>status(r,200));
  const teaDetail=await detailFor(teaTicket),coffeeDetail=await detailFor(coffeeTicket);
  expect(teaDetail.orderId).toBe(confirmedId);expect(coffeeDetail.orderId).toBe(confirmedId);
  expect(teaDetail.kotNumber).toBeGreaterThan(0);expect(coffeeDetail.kotNumber).toBe(teaDetail.kotNumber);
  expect(teaDetail.placeLabel).toBeTruthy();expect(coffeeDetail.placeLabel).toBe(teaDetail.placeLabel);
  expect(teaDetail.sentAt).toBeTruthy();expect(coffeeDetail.sentAt).toBeTruthy();
  expect(teaDetail.lines).toHaveLength(1);expect(coffeeDetail.lines).toHaveLength(1);
  expect(teaDetail.lines[0]).toMatchObject({itemName:'Browser Tea',quantity:2,notes:'Waiter browser note',modifiers:[]});
  expect(coffeeDetail.lines[0]).toMatchObject({itemName:'Browser Coffee',variantName:'Large',quantity:1,modifiers:[{groupName:'Extras',optionName:'Extra milk'}]});
  // Render the actual KDS, not a mocked ticket response.
  const kitchenPage=await p.context.newPage();
  await kitchenPage.goto('/kitchen');
  await expect(kitchenPage.getByRole('heading',{name:'Kitchen display'})).toBeVisible();
  const teaCard=kitchenPage.locator('article.ops-panel').filter({hasText:'Browser kitchen'}).filter({hasText:'Browser Tea'});
  const coffeeCard=kitchenPage.locator('article.ops-panel').filter({hasText:'Browser drinks'}).filter({hasText:'Browser Coffee'});
  await expect(teaCard).toContainText('KOT #'+teaDetail.kotNumber);
  await expect(teaCard).toContainText('Waiter browser note');
  await expect(teaCard).not.toContainText(teaTicket.id.slice(0,8));
  await expect(coffeeCard).toContainText('Large');
  await expect(coffeeCard).toContainText('Extras · Extra milk');
  await kitchenPage.getByLabel('Kitchen station').selectOption(coffeeTicket.stationId);
  await expect(teaCard).toHaveCount(0);await expect(coffeeCard).toBeVisible();
  // Keep a second real client open for notification-driven KDS refresh.
  await kitchenPage.getByLabel('Kitchen station').selectOption('');
  await expect(kitchenPage.getByText('Live updates on')).toBeVisible();
  await status(await p.context.request.post('/api/tenants/current/kot/tickets/'+teaTicket.id+'/start',{headers:p.headers,data:{version:0}}),200);
  await expect(kitchenPage.getByRole('region',{name:'Cooking',exact:true}).locator('article.ops-panel').filter({hasText:'Browser Tea'})).toBeVisible({timeout:10000});
  await kitchenPage.close();
  for(const t of waiterDispatch){
    if(t.id!==teaTicket.id)await status(await p.context.request.post('/api/tenants/current/kot/tickets/'+t.id+'/start',{headers:p.headers,data:{version:0}}),200);
    await status(await p.context.request.post('/api/tenants/current/kot/tickets/'+t.id+'/ready',{headers:p.headers,data:{version:1}}),200);
    await status(await p.context.request.post('/api/tenants/current/kot/tickets/'+t.id+'/serve',{headers:p.headers,data:{version:2}}),200);
  }
  // Two assigned waiter identities compete for the same confirmed waiter order.
  const beforeRace=await status(await p.context.request.get(orders+'/'+populated,{headers:p.headers}),200);
  const requests=[w,w2].map(actor=>({actor,dispatchId:randomUUID()}));
  const dispatchRace=await Promise.all(requests.map(({actor,dispatchId})=>actor.context.request.post(kot+'/dispatch',{headers:actor.headers,data:{orderId:populated,dispatchId,version:2}})));
  expect(dispatchRace.map(x=>x.status()).sort()).toEqual([201,409]);
  const winnerIndex=dispatchRace.findIndex(x=>x.status()===201);
  const dispatch=await dispatchRace[winnerIndex].json();
  const winner=requests[winnerIndex],loser=requests[1-winnerIndex];
  const dispatchReplay=await status(await winner.actor.context.request.post(kot+'/dispatch',{headers:winner.actor.headers,data:{orderId:populated,dispatchId:winner.dispatchId,version:2}}),200);
  expect(dispatchReplay).toEqual(dispatch);
  await status(await loser.actor.context.request.post(kot+'/dispatch',{headers:loser.actor.headers,data:{orderId:populated,dispatchId:winner.dispatchId,version:2}}),409);
  expect(await status(await p.context.request.get(orders+'/'+populated,{headers:p.headers}),200)).toEqual(beforeRace);
  const persisted=execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-Atc',
    "SELECT (SELECT count(*) FROM public.restaurant_kot_tickets WHERE order_id='"+populated+"'),(SELECT count(*) FROM public.restaurant_kot_lines WHERE order_id='"+populated+"'),(SELECT count(*) FROM public.restaurant_kot_events WHERE order_id='"+populated+"')"],{encoding:'utf8'}).trim();
  expect(persisted).toBe('1|1|1');
  expect(dispatch).toHaveLength(1);
  // A later round of the same dish must never reprint or edit earlier lines.
  const nextRound=await detailFor(dispatch[0]);
  expect(nextRound.orderId).toBe(populated);
  expect(nextRound.lines).toHaveLength(1);
  expect(nextRound.lines[0]).toMatchObject({itemName:'Browser Tea',quantity:2,notes:'Less sugar',modifiers:[]});
  expect((await detailFor(teaTicket)).lines).toEqual(teaDetail.lines);
  expect((await detailFor(coffeeTicket)).lines).toEqual(coffeeDetail.lines);
  const ticket=dispatch[0].id;
  expect(await status(await readEstimate(),200)).toMatchObject({confirmedPayableMinor:62000,revision:combined.revision});
  // Financial regression through real POS browser and actual bill/payment endpoints.
  console.log('[WTR acceptance] POS financial regression');
  const billing='/api/tenants/current/billing';
  if(process.env.WTR_BILLING_MODE==='session'){
   const post=(actor,url,data)=>actor.context.request.post(url,{headers:actor.headers,data});
   const path=billing+'/sessions/'+session;
   const requestPath='/api/tenants/current/dining/sessions/'+session+'/bill-request';
   const body={operationId:randomUUID(),expectedRevision:combined.revision};
   const requests=await Promise.all([post(w,requestPath,body),post(w2,requestPath,{...body,operationId:randomUUID()})]);
   const requested=await status(requests[0],200);
   expect(requested.status).toBe('waiting');
   expect((await status(requests[1],200)).requestId).toBe(requested.requestId);
   expect(await status(await post(w,requestPath,body),200)).toEqual(requested);
   expect((await w.context.request.get(billing+'/bill-requests',{headers:w.headers})).status()).toBe(403);
   const reviewBody={requestId:requested.requestId,expectedRevision:combined.revision};
   expect((await post(p,path+'/preview',reviewBody)).status()).toBe(409);
   expect((await post(p,billing+'/preview',{orderId:confirmedId,expectedOrderVersion:waiterOrder.order.version,itemDiscounts:[],billDiscount:null})).status()).toBe(409);
   for(const [version,action] of ['start','ready','serve'].entries())
    await status(await post(p,kot+'/tickets/'+ticket+'/'+action,{version}),200);
   await pos.goto('/billing/history?outlet='+outlet);
   const desk=pos.getByRole('region',{name:'Session billing'});
   await desk.getByRole('button',{name:'View bill requests'}).click();
   await desk.getByRole('button',{name:'Review invoice'}).click();
   await expect(desk).toContainText('620.00');
   const issued=pos.waitForResponse(r=>r.url().endsWith(path+'/issue')&&r.request().method()==='POST');
   await desk.getByRole('button',{name:'Confirm and issue invoice'}).click();
   const response=await issued;
   expect(response.status()).toBe(201);
   const invoice=await response.json(),issue=response.request().postDataJSON();
   expect(invoice.totals.totalMinor).toBe(62000);
   expect(invoice.coverage).toHaveLength(2);
   expect((await status(await post(p,path+'/issue',issue),200)).billId).toBe(invoice.billId);
   expect((await post(p,path+'/issue',{...issue,operationId:randomUUID()})).status()).toBe(409);
   for(const id of [confirmedId,populated]){
    const byOrder=await status(await p.context.request.get(billing+'/orders/'+id+'/bill',{headers:p.headers}),200);
    expect(byOrder.id).toBe(invoice.billId);
   }
   expect((await status(await startRound(w,randomUUID()),409)).code).toBe('session_billed');
   expect((await status(await startRound(p,randomUUID()),409)).code).toBe('session_billed');
   const payments=billing+'/bills/'+invoice.billId+'/payments';
   const cash={operationId:randomUUID(),expectedVersion:0,method:'cash',amountMinor:20000,cashTenderedMinor:25000};
   const race=await Promise.all([post(p,payments,cash),post(p,payments,cash)]);
   expect(race.map(r=>r.status()).sort()).toEqual([200,201]);
   expect(await race[0].json()).toEqual(await race[1].json());
   const settle={billId:invoice.billId,expectedBillVersion:1,operationId:randomUUID()};
   expect((await post(p,path+'/settle',settle)).status()).toBe(409);
   const upi={operationId:randomUUID(),expectedVersion:1,method:'upi',amountMinor:42000};
   expect((await post(p,payments,{...upi,amountMinor:42001})).status()).toBe(400);
   expect((await status(await post(p,payments,upi),201)).remainingMinor).toBe(0);
   await pos.reload();
   await desk.getByRole('button',{name:'View bill requests'}).click();
   await desk.getByRole('button',{name:'Open invoice and payment'}).click();
   const done=pos.waitForResponse(r=>r.url().endsWith(path+'/settle')&&r.request().method()==='POST');
   await desk.getByRole('button',{name:'Settle all rounds'}).click();
   const settled=await done;
   expect(settled.status()).toBe(200);
   expect((await settled.json()).completedOrders).toHaveLength(2);
   await expect(desk).toContainText('Ask a manager');
   const version=Number(execFileSync('psql',['-X','-Atc',"SELECT version FROM public.live_dining_tables WHERE table_id='"+table+"'"],{encoding:'utf8'}).trim());
   await status(await post(p,live+'/'+table+'/close',{version}),204);
   expect(await status(await post(p,path+'/settle',settled.request().postDataJSON()),200)).toEqual(await settled.json());
   return;
  }

  expect((await w.context.request.post(billing+'/preview',{headers:w.headers,data:{orderId:confirmedId,expectedOrderVersion:waiterOrder.order.version,itemDiscounts:[],billDiscount:null}})).status()).toBe(403);
  await pos.goto('/pos/session/'+session+'?outlet='+outlet+'&bill=1');
  await expect(pos.getByRole('heading',{name:'Point of Sale'})).toBeVisible();
  const history=pos.locator('details.pos-round-history');
  if(!await history.isVisible()){
    await pos.getByRole('region',{name:'Order actions'}).getByRole('button',{name:'View cart'}).click();
  }
  await expect(history).toBeVisible();
  if(!await history.evaluate(node=>node.open))await history.locator('summary').click();
  const choice=history.locator('button.order-choice').filter({hasText:confirmedId.slice(0,8)});
  await expect(choice).toBeVisible();
  // Every round is served, so selecting the order loads the bill preview on its own.
  const previewResponse=pos.waitForResponse(res=>res.url().endsWith('/billing/preview')&&res.request().method()==='POST'&&res.status()===200,{timeout:40000});
  await expect(async()=>{
    await choice.click({timeout:12000});
    await expect(choice).toHaveAttribute('aria-pressed','true');
  }).toPass({timeout:20000});
  await expect(pos.getByRole('heading',{name:'Current order · confirmed'})).toBeVisible();
  await expect(pos.getByRole('region',{name:'Order kitchen status'})).toContainText('2 of 2 tickets served');
  await pos.getByRole('region',{name:'Order actions'}).getByRole('button',{name:'Billing'}).click();
  const checkout=pos.getByRole('region',{name:'Bill and settle'});
  const preview=await status(await previewResponse,200);
  expect(preview.totals.totalMinor).toBe(41000);
  expect(preview.totals.totalMinor).toBe(unservedEstimate.confirmedPayableMinor);
  const issued=pos.waitForResponse(res=>res.url().endsWith('/billing/bills')&&res.request().method()==='POST',{timeout:12000});
  await checkout.getByRole('button',{name:'Issue without printing'}).click();
  expect((await status(await issued,201)).totals.totalMinor).toBe(41000);
  await expect(checkout).toContainText('Bill printed');
  const bill=await status(await p.context.request.get(billing+'/orders/'+confirmedId+'/bill',{headers:p.headers}),200);
  expect(bill.totals.totalMinor).toBe(41000);
  expect((await status(await startRound(w,randomUUID()),409)).code).toBe('session_billed');
  expect((await readEstimate()).status()).toBe(409);
  expect((await w.context.request.get(billing+'/bills/'+bill.id,{headers:w.headers})).status()).toBe(403);
  // Record the payment without completing the order: the full payment panel stays behind Other payment method.
  await checkout.getByRole('button',{name:'Other payment method (UPI, card)'}).click();
  const payment=checkout.getByRole('region',{name:'Payment recording'});
  await payment.getByLabel('Cash',{exact:true}).check();
  await payment.getByRole('button',{name:'Exact cash'}).click();
  await payment.getByRole('button',{name:'Review payment'}).click();
  const recorded=pos.waitForResponse(res=>res.url().endsWith('/payments')&&res.request().method()==='POST',{timeout:12000});
  await payment.getByRole('button',{name:'Confirm payment recording'}).click();
  await status(await recorded,201);
  await expect(checkout).toContainText('Paid in full');
  const ledger=await status(await p.context.request.get(billing+'/bills/'+bill.id+'/payments',{headers:p.headers}),200);
  expect(ledger.paidMinor).toBe(41000);expect(ledger.remainingMinor).toBe(0);expect(ledger.payments).toHaveLength(1);
  expect((await w.context.request.post(billing+'/bills/'+bill.id+'/payments',{headers:w.headers,data:{operationId:randomUUID(),expectedVersion:ledger.version,method:'cash',amountMinor:41000,cashTenderedMinor:41000}})).status()).toBe(403);
  // Leave order confirmed for WTR-2 occupied-session preview regression.
  await page.goto('/waiter');
  // Use the real POS-authorized API to populate enough rounds for two pages.
  console.log('[WTR acceptance] pagination');
  // Initial order, cancelled mobile cart and the second dispatched order already exist.
  for(let i=0;i<48;i++)await status(await p.context.request.post(orders,{headers:p.headers,data:{orderId:randomUUID(),sessionId:session}}),201);
  await page.getByRole('button',{name:'Refresh floor'}).click();
  await review.click();
  await expect(panel).toContainText('Orders 1–50',{timeout:60000});
  await panel.getByRole('button',{name:'Next orders'}).click();
  await expect(panel).toContainText('Orders 51–51',{timeout:60000});
  await expect(panel.getByRole('button',{name:'Next orders'})).toBeDisabled();
  await panel.getByRole('button',{name:'Previous orders'}).click();
  await expect(panel).toContainText('Orders 1–50',{timeout:60000});
  // Find the populated round on whichever page the server's sort places it.
  const tea=panel.getByText('2 × Browser Tea',{exact:true}).first();
  if(!await panel.getByText('Less sugar',{exact:false}).first().isVisible())await panel.getByRole('button',{name:'Next orders'}).click();
  await expect(tea).toBeVisible({timeout:60000});
  await expect(panel).toContainText('Less sugar');
  await expect(panel).toContainText('Browser kitchen · queued');
  expect((await w.context.request.post(kot+'/tickets/'+ticket+'/start',{headers:w.headers,data:{version:0}})).status()).toBe(403);
  await status(await p.context.request.post(kot+'/tickets/'+ticket+'/start',{headers:p.headers,data:{version:0}}),200);
  await page.getByRole('button',{name:'Refresh floor'}).click();
  await review.click();
  await expect(panel).toBeVisible({timeout:60000});
  if(!await panel.getByText('Less sugar',{exact:false}).first().isVisible())await panel.getByRole('button',{name:'Next orders'}).click();
  await expect(panel).toContainText('Browser kitchen · preparing',{timeout:60000});
  expect((await w.context.request.post(live+'/'+table+'/close',{headers:w.headers,data:{version:1}})).status()).toBe(403);
  // CRM gives the system waiter role guests:read, so the legacy customer read is allowed for the assigned outlet.
  expect((await w.context.request.get(live+'/sessions/'+session+'/customer',{headers:w.headers})).status()).toBe(200);
  expect((await w.context.request.get(live,{headers:{...w.headers,'X-Outlet-Id':other}})).status()).toBe(403);
  // Revoke actual assigned outlet, then prove server denial and stale UI removal.
  execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',"DELETE FROM public.staff_outlet_assignments WHERE member_id='73000000-0000-0000-0000-000000000001' AND outlet_id='74000000-0000-0000-0000-000000000001'"]);
  expect((await readEstimate()).status()).toBe(403);
  expect((await w.context.request.get(live+'/sessions/'+session+'/customer-scoped',{headers:w.headers})).status()).toBe(403);
  expect((await w.context.request.post(kot+'/dispatch',{headers:w.headers,data:{orderId:populated,dispatchId:randomUUID(),version:2}})).status()).toBe(403);
  expect((await w.context.request.post(orders+'/'+populated+'/confirm',{headers:w.headers,data:{version:2,expectedSubtotal:200,customerAcknowledged:true}})).status()).toBe(403);
  await page.getByRole('button',{name:'Refresh floor'}).click();
  await expect(panel).toHaveCount(0);
  expect((await p.context.request.get(live+'/'+table,{headers:p.headers})).status()).toBe(200);
 }finally{await Promise.allSettled([w.context.close(),p.context.close(),w2.context.close()]);}
});
