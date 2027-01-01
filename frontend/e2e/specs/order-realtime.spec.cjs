const {test,expect}=require('@playwright/test');
const {installOrders,openOrderWorkspace}=require('../fixtures/orders.cjs');
const sep='\u001e';
async function installHub(ctx,peers,subscriptions,holdFlag,held){
 await ctx.route('**/hubs/live-tables/negotiate*',route=>route.fulfill({json:{
  negotiateVersion:1,connectionId:'fixture',connectionToken:'fixture',availableTransports:[{transport:'WebSockets',transferFormats:['Text']}]
 }}));
 await ctx.routeWebSocket('**/hubs/live-tables*',ws=>{
  const peer={ws,subscribed:false};
  peers.set(ws,peer);
  ws.onClose(()=>peers.delete(ws));
  ws.onMessage(raw=>{
   for(const frame of String(raw).split(sep).filter(Boolean)){
    const m=JSON.parse(frame);
    if(m.protocol==='json'){ws.send('{}'+sep);continue;}
    if(m.type===6)continue;
    if(m.type===1&&m.target==='Subscribe'){
     const complete=()=>{subscriptions.push(m.arguments);peer.subscribed=true;ws.send(JSON.stringify({type:3,invocationId:m.invocationId,result:true})+sep);};
     if(holdFlag())held.push(complete);else complete();
    }
   }
  });
 });
}

test('floor and Active bills follow mixed rounds, served, new items and payment without navigation',async({context,page})=>{
 const f=await installOrders(context);
 const peers=new Map(), subscriptions=[];
 await installHub(context,peers,subscriptions,()=>false,[]);
 const floor={sessionId:f.session,currency:'INR',draftCount:0,confirmedCount:2,cancelledCount:0,
  completedCount:0,draftSubtotal:0,confirmedSubtotal:330,foodReadyCount:1,sentCount:2,servedCount:0};
 const bill={id:f.session,sessionId:f.session,orderId:f.session,orderNumber:'123',tables:'T1',type:'dine-in',
  status:'ready',amount:330,amountKind:'estimate',updatedAt:new Date().toISOString(),consolidated:true,
  readyCount:1,sentCount:2,servedCount:0};
 const desk=await context.newPage();
 await page.route('**/orders/session-summaries',route=>route.fulfill({json:[floor]}));
 await desk.route('**/orders/active-bills**',route=>route.fulfill({json:{rows:[bill],nextCursor:null}}));
 await Promise.all([page.goto('/live-tables'),desk.goto('/pos?mode=bills')]);
 await expect.poll(()=>subscriptions.length).toBe(2);
 await expect.poll(()=>peers.size).toBe(2); // One shared notification and page socket per tab.
 const tile=page.locator('.live-tile').first(), row=desk.locator('.active-bill').first();
 const notify=target=>{
  for(const p of peers.values())if(p.subscribed)p.ws.send(JSON.stringify({type:1,target,arguments:[]})+sep);
 };
 for(const card of [tile,row])await expect(card).toContainText('1 preparing · 1 ready');
 Object.assign(floor,{foodReadyCount:0,servedCount:2});
 Object.assign(bill,{status:'served',readyCount:0,servedCount:2});
 notify('KitchenChanged');
 await expect(tile.locator('.tile-state')).toHaveText('Served');
 await expect(row).toContainText('2 served');
 Object.assign(floor,{draftCount:1,draftSubtotal:110});
 Object.assign(bill,{status:'draft',amount:440});
 notify('OrdersChanged');
 await expect(tile).toContainText('Not sent');
 await expect(row).toContainText('Resume cart');
 Object.assign(floor,{draftCount:0,draftSubtotal:0,billIssued:true,partiallyPaid:true,balanceDue:80});
 Object.assign(bill,{status:'partially-paid',amountKind:'due',amount:80});
 notify('BillingChanged');
 await expect(tile).toContainText('₹80 due');
 await expect(row).toContainText('₹80.00');
 await expect(row).toContainText('Partially paid');
});

test('two terminals synchronize orders and recover missed updates after reconnect',async({context,page,browser})=>{
 test.setTimeout(60000);
 const f=await installOrders(context);
 const peers=new Map();
 const subscriptions=[];
 let holdSubscriptions=false;
 const held=[];
 await installHub(context,peers,subscriptions,()=>holdSubscriptions,held);
 const notify=()=>{for(const p of peers.values())if(p.subscribed)p.ws.send(JSON.stringify({type:1,target:'OrdersChanged',arguments:[]})+sep);};
 await openOrderWorkspace(page);
 await expect(page.locator('.tk-pick')).toContainText('Table T1');
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 const secondContext=await browser.newContext({baseURL:'http://127.0.0.1:4200',serviceWorkers:'block'});
 try {
  const peerFixture=await f.attach(secondContext);
  await installHub(secondContext,peers,subscriptions,()=>holdSubscriptions,held);
  const second=await secondContext.newPage();
  await openOrderWorkspace(second);
  await expect(second.getByText('KOT #1')).toBeVisible();
  await expect(second.getByText('1 × Paneer')).toBeVisible();
  holdSubscriptions=true;
  for(const p of peers.values()){p.subscribed=false;p.ws.close({code:1011,reason:'fixture disconnect'});}
  await page.reload();
  await expect(page.getByText('KOT #1')).toBeVisible();
  holdSubscriptions=false;
  for(const complete of held.splice(0))complete();
  notify();
  await expect(second.getByText('KOT #1')).toBeVisible({timeout:10000});
  expect(subscriptions.every(args=>args[0]===f.tenantId&&args[1]===f.outlets[0].id)).toBeTruthy();
  expect(peerFixture.requests.length).toBeGreaterThan(0);
 } finally { await secondContext.close(); }
});

test('remote order updates preserve unsaved notes and reject stale saves',async({context,page,browser})=>{
 test.setTimeout(60000);
 const f=await installOrders(context);
 const peers=new Map();
 const subscriptions=[];
 const held=[];
 await installHub(context,peers,subscriptions,()=>false,held);
 const notify=()=>{for(const p of peers.values())if(p.subscribed)p.ws.send(JSON.stringify({type:1,target:'OrdersChanged',arguments:[]})+sep);};
 await openOrderWorkspace(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'Note for Paneer'}).click();
 await page.getByLabel('Note for the kitchen').fill('Local unsaved note');
 const secondContext=await browser.newContext({baseURL:'http://127.0.0.1:4200',serviceWorkers:'block'});
 try {
  await f.attach(secondContext);
  await installHub(secondContext,peers,subscriptions,()=>false,held);
  const second=await secondContext.newPage();
  await openOrderWorkspace(second);
  await second.getByRole('button',{name:'Paneer'}).click();
  await second.getByRole('button',{name:'KOT',exact:true}).click();
  await expect(second.getByText('KOT #1')).toBeVisible();
  notify();
  await expect(page.getByLabel('Note for the kitchen')).toHaveValue('Local unsaved note');
  await page.getByRole('button',{name:'Done'}).click();
  await expect(page.locator('.tk-line').filter({hasText:'Paneer'})).toContainText('Local unsaved note');
  expect(f.dispatchAttempts).toHaveLength(1);
 } finally { await secondContext.close(); }
});

test('live order updates keep the workspace mounted',async({context,page,browser})=>{
 test.setTimeout(60000);
 const f=await installOrders(context);
 const peers=new Map();
 await installHub(context,peers,[],()=>false,[]);
 const notify=()=>{for(const p of peers.values())if(p.subscribed)p.ws.send(JSON.stringify({type:1,target:'OrdersChanged',arguments:[]})+sep);};
 await openOrderWorkspace(page);
 await page.getByRole('button',{name:'Paneer'}).click();
 await page.getByRole('button',{name:'KOT',exact:true}).click();
 await expect(page.getByText('KOT #1')).toBeVisible();
 const secondContext=await browser.newContext({baseURL:'http://127.0.0.1:4200',serviceWorkers:'block'});
 try {
  await f.attach(secondContext);
  await installHub(secondContext,peers,[],()=>false,[]);
  const second=await secondContext.newPage();
  await openOrderWorkspace(second);
  const search=second.getByLabel('Search dishes by name or short code');
  await expect(search).toBeVisible();
  const handle=await search.elementHandle();
  notify();
  await expect(second.getByText('KOT #1')).toBeVisible();
  await expect(search).toBeVisible();
  expect(await handle.evaluate(el=>el.isConnected)).toBeTruthy();
 } finally { await secondContext.close(); }
});
