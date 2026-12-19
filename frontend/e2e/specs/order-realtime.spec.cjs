const {test,expect}=require('@playwright/test');
const {installOrders}=require('../fixtures/orders.cjs');
const sep='\u001e';
test('two terminals synchronize orders and recover missed updates after reconnect',async({context,page,browser})=>{
 test.setTimeout(60000);
 const f=await installOrders(context);
 const peers=new Map();
 const subscriptions=[];
 let holdSubscriptions=false;
 const held=[];
 // Real browser SignalR client, simulated server protocol. Do not contact a live hub.
 async function installHub(ctx){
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
     if(holdSubscriptions)held.push(complete);else complete();
    }
   }
  });
 });
 }
 await installHub(context);
 const notify=()=>{for(const p of peers.values())if(p.subscribed)p.ws.send(JSON.stringify({type:1,target:'OrdersChanged',arguments:[]})+sep);};
 async function open(p){
  await p.goto('/live-tables');
  await p.locator('button.live-table').filter({hasText:'T1'}).first().click();
  await p.getByRole('link',{name:'Open orders'}).click();
  await expect(p.getByRole('heading',{name:'Order workspace'})).toBeVisible();
  return p.getByRole('complementary',{name:'Session orders'});
 }
 const a=await open(page);
 // Drain initial subscription invalidations before creating or selecting an order.
 await expect(page.getByText(/^Live connection: subscribed\./)).toBeVisible();
 await expect.poll(()=>f.requests.filter(r=>r.path.endsWith('/orders/session/'+f.session)).length).toBeGreaterThanOrEqual(2);
 await expect(a.getByRole('button',{name:'New draft order'})).toBeEnabled();
 await a.getByRole('button',{name:'New draft order'}).click();
 await page.getByRole('button',{name:'Add Paneer'}).click();
 const lineA=a.locator('.order-line').filter({has:page.getByRole('button',{name:'Increase Paneer'})});
 await expect(lineA).toContainText('₹125.00');
 const secondContext=await browser.newContext({baseURL:'http://127.0.0.1:4200',serviceWorkers:'block'});
 try {
 const peerFixture=await f.attach(secondContext);
 await installHub(secondContext);
 const second=await secondContext.newPage();
 const b=await open(second);
 await expect(second.getByText(/^Live connection: subscribed\./)).toBeVisible();
 await expect.poll(()=>peerFixture.requests.filter(r=>r.path.endsWith('/orders/session/'+f.session)).length).toBeGreaterThanOrEqual(2);
 await b.locator('button.order-choice').click();
 const lineB=b.locator('.order-line').filter({has:second.getByRole('button',{name:'Increase Paneer'})});
 await expect(lineB).toContainText('₹125.00');
 await expect.poll(()=>[...peers.values()].filter(p=>p.subscribed).length).toBe(2);
 await expect(a.getByRole('alert')).toHaveCount(0);
 await expect(lineA.getByRole('button',{name:'Increase Paneer'})).toBeEnabled();
 await lineA.getByRole('button',{name:'Increase Paneer'}).click({timeout:10000});
 await expect(lineA).toContainText('₹250.00');
 notify();
 await expect(lineB).toContainText('₹250.00');
 // Drop both transports; suppress notifications until the next subscription.
 const before=subscriptions.length;
 holdSubscriptions=true;
 for(const p of peers.values()){p.subscribed=false;p.ws.close({code:1011,reason:'fixture disconnect'});}
 await lineA.getByRole('button',{name:'Increase Paneer'}).click();
 await expect(lineA).toContainText('₹375.00');
 await expect(lineB).toContainText('₹250.00');
 holdSubscriptions=false;
 for(const complete of held.splice(0))complete();
 await expect.poll(()=>subscriptions.length,{timeout:20000}).toBeGreaterThanOrEqual(before+2);
 // Reconnect itself must invalidate state; no explicit event is sent here.
 await expect(lineB).toContainText('₹375.00',{timeout:10000});
 await a.getByRole('button',{name:'Review and confirm'}).click();
 await a.getByRole('region',{name:'Review order action'}).getByRole('button',{name:'Confirm order',exact:true}).click();
 await expect(a.getByRole('heading',{name:'Current order · confirmed'})).toBeVisible();
 notify();
 await expect(b.getByRole('heading',{name:'Current order · confirmed'})).toBeVisible();
 await expect(second.getByRole('button',{name:'Add Paneer'})).toBeDisabled();
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add','update','update','confirm']);
 expect(subscriptions.every(args=>args[0]===f.tenantId&&args[1]===f.outlets[0].id)).toBeTruthy();
 } finally { await secondContext.close(); }
});

test('remote order updates preserve unsaved notes and reject stale saves',async({context,page,browser})=>{
 test.setTimeout(60000);
 const f=await installOrders(context);
 const peers=new Map();
 const subscriptions=[];
 let holdSubscriptions=false;
 const held=[];
 // Real browser SignalR client, simulated server protocol. Do not contact a live hub.
 async function installHub(ctx){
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
     if(holdSubscriptions)held.push(complete);else complete();
    }
   }
  });
 });
 }
 await installHub(context);
 const notify=()=>{for(const p of peers.values())if(p.subscribed)p.ws.send(JSON.stringify({type:1,target:'OrdersChanged',arguments:[]})+sep);};
 async function open(p){
  await p.goto('/live-tables');
  await p.locator('button.live-table').filter({hasText:'T1'}).first().click();
  await p.getByRole('link',{name:'Open orders'}).click();
  await expect(p.getByRole('heading',{name:'Order workspace'})).toBeVisible();
  return p.getByRole('complementary',{name:'Session orders'});
 }
 const a=await open(page);
 // Drain initial subscription invalidations before creating or selecting an order.
 await expect(page.getByText(/^Live connection: subscribed\./)).toBeVisible();
 await expect.poll(()=>f.requests.filter(r=>r.path.endsWith('/orders/session/'+f.session)).length).toBeGreaterThanOrEqual(2);
 await expect(a.getByRole('button',{name:'New draft order'})).toBeEnabled();
 await a.getByRole('button',{name:'New draft order'}).click();
 await page.getByRole('button',{name:'Add Paneer'}).click();
 const lineA=a.locator('.order-line').filter({has:page.getByRole('button',{name:'Increase Paneer'})});
 await expect(lineA).toContainText('₹125.00');
 const secondContext=await browser.newContext({baseURL:'http://127.0.0.1:4200',serviceWorkers:'block'});
 try {
 const peerFixture=await f.attach(secondContext);
 await installHub(secondContext);
 const second=await secondContext.newPage();
 const b=await open(second);
 await expect(second.getByText(/^Live connection: subscribed\./)).toBeVisible();
 await expect.poll(()=>peerFixture.requests.filter(r=>r.path.endsWith('/orders/session/'+f.session)).length).toBeGreaterThanOrEqual(2);
 await b.locator('button.order-choice').click();
 const lineB=b.locator('.order-line').filter({has:second.getByRole('button',{name:'Increase Paneer'})});
 await expect(lineB).toContainText('₹125.00');
 await expect.poll(()=>[...peers.values()].filter(p=>p.subscribed).length).toBe(2);
 const notes=b.getByLabel('Cooking instructions (save before leaving)');
 await notes.fill('Local unsaved note');
 await expect(second.getByText(/Unsaved edits: save or discard/)).toBeVisible();
 await lineA.getByRole('button',{name:'Increase Paneer'}).click();
 await expect(lineA).toContainText('₹250.00');
 notify();
 await expect(second.getByText(/Updates are waiting for the current edit to finish/)).toBeVisible();
 await expect(notes).toHaveValue('Local unsaved note');
 await expect(lineB).toContainText('₹125.00');
 await b.getByRole('button',{name:'Save notes'}).click();
 await expect(b.getByRole('alert')).toContainText('Stale version');
 await expect(notes).toHaveValue('Local unsaved note');
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add','update']);
 await b.getByRole('button',{name:'Discard unsaved edits and refresh'}).click();
 await expect(lineB).toContainText('₹250.00');
 await expect(notes).toHaveValue('');
 await expect(notes).toBeEnabled();
 await expect(b.getByRole('button',{name:'Save notes'})).toBeDisabled();
 await notes.fill('Reviewed note');
 await expect(second.getByText(/Unsaved edits: save or discard/)).toBeVisible();
 await expect(notes).toHaveValue('Reviewed note');
 await expect(b.getByRole('button',{name:'Save notes'})).toBeEnabled();
 await b.getByRole('button',{name:'Save notes'}).click();
 await expect(second.getByText(/Unsaved edits: save or discard/)).toHaveCount(0);
 expect(f.mutations.map(m=>m.action)).toEqual(['create','add','update','update']);
 expect(f.mutations[3].body.version).toBe(2);
 expect(f.mutations[3].body.quantity).toBe(2);
 expect(f.mutations[3].body.notes).toBe('Reviewed note');
 notify();
 await expect(a.getByLabel('Cooking instructions (save before leaving)')).toHaveValue('Reviewed note');
 expect(subscriptions.every(args=>args[0]===f.tenantId&&args[1]===f.outlets[0].id)).toBeTruthy();
 } finally { await secondContext.close(); }
});

test('live order updates keep the workspace mounted',async({context,page,browser})=>{
 test.setTimeout(60000);
 const f=await installOrders(context);
 const peers=new Map();
 async function installHub(ctx){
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
     peer.subscribed=true;
     ws.send(JSON.stringify({type:3,invocationId:m.invocationId,result:true})+sep);
    }
   }
  });
 });
 }
 await installHub(context);
 const notify=()=>{for(const p of peers.values())if(p.subscribed)p.ws.send(JSON.stringify({type:1,target:'OrdersChanged',arguments:[]})+sep);};
 async function open(p){
  await p.goto('/live-tables');
  await p.locator('button.live-table').filter({hasText:'T1'}).first().click();
  await p.getByRole('link',{name:'Open orders'}).click();
  await expect(p.getByRole('heading',{name:'Order workspace'})).toBeVisible();
  return p.getByRole('complementary',{name:'Session orders'});
 }
 const a=await open(page);
 await expect(page.getByText(/^Live connection: subscribed\./)).toBeVisible();
 await expect.poll(()=>f.requests.filter(r=>r.path.endsWith('/orders/session/'+f.session)).length).toBeGreaterThanOrEqual(2);
 await expect(a.getByRole('button',{name:'New draft order'})).toBeEnabled();
 await a.getByRole('button',{name:'New draft order'}).click();
 await page.getByRole('button',{name:'Add Paneer'}).click();
 const lineA=a.locator('.order-line').filter({has:page.getByRole('button',{name:'Increase Paneer'})});
 await expect(lineA).toContainText('₹125.00');
 const secondContext=await browser.newContext({baseURL:'http://127.0.0.1:4200',serviceWorkers:'block'});
 try {
 await f.attach(secondContext);
 await installHub(secondContext);
 const second=await secondContext.newPage();
 const b=await open(second);
 await expect(second.getByText(/^Live connection: subscribed\./)).toBeVisible();
 await b.locator('button.order-choice').click();
 const lineB=b.locator('.order-line').filter({has:second.getByRole('button',{name:'Increase Paneer'})});
 await expect(lineB).toContainText('₹125.00');
 await expect.poll(()=>[...peers.values()].filter(p=>p.subscribed).length).toBe(2);
 const menu=second.locator('#pos-menu-search');
 await expect(menu).toBeVisible();
 await expect(second.getByText('Loading session and menu…')).toHaveCount(0);
 const menuHandle=await menu.elementHandle();
 await lineA.getByRole('button',{name:'Increase Paneer'}).click();
 await expect(lineA).toContainText('₹250.00');
 notify();
 await expect(lineB).toContainText('₹250.00');
 await expect(second.getByText('Loading session and menu…')).toHaveCount(0);
 await expect(menu).toBeVisible();
 expect(await menuHandle.evaluate(el=>el.isConnected)).toBeTruthy();
 } finally { await secondContext.close(); }
});
