const {test,expect}=require('@playwright/test');
const {installOrders}=require('../fixtures/orders.cjs');
const sep='\u001e';
test('floor staff get a live alert when the kitchen marks an order ready',async({context,page,browser})=>{
 test.setTimeout(60000);
 const f=await installOrders(context);
 const peers=new Set();
 const floor=await browser.newContext({baseURL:'http://127.0.0.1:4200',serviceWorkers:'block'});
 try{
  await f.attach(floor);
  await floor.route('**/hubs/live-tables/negotiate*',r=>r.fulfill({json:{negotiateVersion:1,connectionId:'fixture',connectionToken:'fixture',availableTransports:[{transport:'WebSockets',transferFormats:['Text']}]}}));
  await floor.routeWebSocket('**/hubs/live-tables*',ws=>{
   ws.onClose(()=>peers.delete(ws));
   ws.onMessage(raw=>{for(const frame of String(raw).split(sep).filter(Boolean)){
    const m=JSON.parse(frame);
    if(m.protocol==='json'){ws.send('{}'+sep);continue;}
    if(m.type===1&&m.target==='Subscribe'){peers.add(ws);ws.send(JSON.stringify({type:3,invocationId:m.invocationId,result:true})+sep);}
   }});
  });
  const waiter=await floor.newPage();
  await waiter.goto('/live-tables');
  await expect(waiter.getByText('Live updates on')).toBeVisible();
  const kitchenLink=waiter.getByRole('link',{name:/^Kitchen/});
  await expect(kitchenLink).not.toContainText('ready');

  await page.goto('/live-tables');
  await page.locator('button.live-table').filter({hasText:'T1'}).first().click();
  await page.getByRole('link',{name:'Open orders'}).click();
  const panel=page.getByRole('complementary',{name:'Session orders'});
  await panel.getByRole('button',{name:'New draft order'}).click();
  await page.getByRole('button',{name:'Add Paneer'}).click();
  await panel.getByRole('button',{name:/^Send to kitchen/}).click();
  await expect(page.getByRole('region',{name:'Kitchen dispatch'})).toContainText('Kitchen dispatch recorded');
  await page.goto('/kitchen');
  await page.getByRole('button',{name:'Start cooking'}).click();
  await page.getByRole('region',{name:'Cooking',exact:true}).getByRole('button',{name:'Mark ready'}).click();
  await expect(page.getByRole('region',{name:'Ready',exact:true})).toContainText('1 × Paneer');

  for(const ws of peers)ws.send(JSON.stringify({type:1,target:'KitchenChanged',arguments:[]})+sep);
  await expect(waiter.getByText(/Ready to serve from Hot kitchen · order [0-9a-f]{8}: 1 × Paneer/)).toBeVisible();
  await expect(kitchenLink).toContainText('1 ready');
 }finally{await floor.close();}
});
