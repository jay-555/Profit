const {test,expect}=require('@playwright/test');
const {installOrders,openOrderWorkspace}=require('../fixtures/orders.cjs');
async function confirmed(context,page,options={}){
 const f=await installOrders(context,options);
 await openOrderWorkspace(page);
 const panel=page.getByRole('complementary',{name:'Session orders'});
 await panel.getByRole('button',{name:'New draft order'}).click();
 await page.getByRole('button',{name:'Add Paneer'}).click();
 const line=panel.locator('.order-line').filter({has:page.getByRole('button',{name:'Increase Paneer'})});
 await line.getByRole('button',{name:'Increase Paneer'}).click();
 await expect(line).toContainText('₹250.00');
 await line.getByRole('textbox',{name:'Cooking instructions (save before leaving)'}).fill('Less spicy');
 await line.getByRole('button',{name:'Save notes'}).click();
 await expect(page.getByText(/Unsaved edits: save or discard/)).toHaveCount(0);
 await expect.poll(()=>f.mutations.filter(m=>m.action==='update').at(-1)?.body.notes).toBe('Less spicy');
 await panel.getByRole('button',{name:'Review and confirm'}).click();
 await panel.getByRole('region',{name:'Review order action'}).getByRole('button',{name:'Confirm order',exact:true}).click();
 await expect(panel.getByRole('heading',{name:'Current order · confirmed'})).toBeVisible();
 return {f,panel,dispatch:page.getByRole('region',{name:'Kitchen dispatch'})};
}
test('confirmed dispatch and kitchen lifecycle with conflict recovery',async({context,page})=>{
 const {f,dispatch}=await confirmed(context,page,{kitchenConflict:true});
 await dispatch.getByRole('button',{name:'Review and send',exact:true}).click();
 await dispatch.getByRole('button',{name:'Back',exact:true}).click();
 expect(f.dispatchAttempts).toHaveLength(0);
 await dispatch.getByRole('button',{name:'Review and send',exact:true}).click();
 await dispatch.getByRole('button',{name:'Confirm send to kitchen'}).click();
 await expect(dispatch).toContainText('Kitchen dispatch recorded');
 expect(f.dispatchAttempts).toHaveLength(1);
 await page.goto('/kitchen');
 await expect(page.getByRole('heading',{name:'Kitchen display'})).toBeVisible();
 const queued=page.getByRole('region',{name:'New',exact:true});
 await expect(queued).toContainText('2 × Paneer');
 await expect(queued).toContainText('Less spicy');
 await expect(queued).toContainText('KOT #1 · Table T1');
 await expect(queued).toContainText('waiting');
 await expect(queued).not.toContainText(f.session.slice(0,8));
 await expect(queued.getByRole('button',{name:'Reprint ticket'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Simulate printer failure'})).toHaveCount(0);
 await queued.getByRole('button',{name:'Reprint ticket'}).click();
 await expect(queued.getByRole('status')).toContainText('Printed');
 await expect(queued.getByRole('button',{name:'Retry failed print'})).toHaveCount(0);
 await page.getByLabel('Kitchen station').selectOption({label:'Hot kitchen'});
 await queued.getByRole('button',{name:'Start cooking'}).click();
 await expect(page.getByRole('alert').filter({hasText:'Stale ticket'})).toBeVisible();
 await page.getByRole('button',{name:'Refresh kitchen'}).click();
 await queued.getByRole('button',{name:'Start cooking'}).click();
 await page.getByRole('region',{name:'Cooking',exact:true}).getByRole('button',{name:'Mark ready'}).click();
 await page.getByRole('region',{name:'Ready',exact:true}).getByRole('button',{name:'Mark served'}).click();
 await page.getByRole('button',{name:'Show served history'}).click();
 await expect(page.getByRole('region',{name:'Served',exact:true})).toContainText('2 × Paneer');
 expect(f.kitchenActions).toEqual([{action:'start',version:0},{action:'start',version:0},{action:'ready',version:1},{action:'serve',version:2}]);
});
test('lost kitchen dispatch response retries identical request after reload',async({context,page})=>{
 const {f,panel,dispatch}=await confirmed(context,page,{loseDispatch:true});
 await dispatch.getByRole('button',{name:'Review and send',exact:true}).click();
 await dispatch.getByRole('button',{name:'Confirm send to kitchen'}).click();
 await expect(dispatch.getByRole('alert')).toContainText('Retry the same dispatch');
 await page.reload();
 await panel.locator('button.order-choice').first().click();
 await dispatch.getByRole('button',{name:'Review and retry same dispatch'}).click();
 await dispatch.getByRole('button',{name:'Confirm send to kitchen'}).click();
 await expect(dispatch).toContainText('Kitchen dispatch recorded');
 expect(f.dispatchAttempts).toHaveLength(2);
 expect(f.dispatchAttempts[1]).toEqual(f.dispatchAttempts[0]);
});

test('kitchen terminals synchronize and recover missed events after reconnect',async({context,page,browser})=>{
 test.setTimeout(60000);
 const {f,dispatch}=await confirmed(context,page);
 const peers=new Map(),held=[];
 let hold=false;
 const sep='\u001e';
 async function hub(ctx){
  await ctx.route('**/hubs/live-tables/negotiate*',r=>r.fulfill({json:{negotiateVersion:1,connectionId:'fixture',connectionToken:'fixture',availableTransports:[{transport:'WebSockets',transferFormats:['Text']}]}}));
  await ctx.routeWebSocket('**/hubs/live-tables*',ws=>{
   const p={ws,subscribed:false};peers.set(ws,p);
   ws.onClose(()=>peers.delete(ws));
   ws.onMessage(raw=>{for(const frame of String(raw).split(sep).filter(Boolean)){
    const m=JSON.parse(frame);
    if(m.protocol==='json'){ws.send('{}'+sep);continue;}
    if(m.type===1&&m.target==='Subscribe'){
     expect(m.arguments).toEqual([f.tenantId,f.outlets[0].id]);
     const complete=()=>{if(!peers.has(ws))return;p.subscribed=true;ws.send(JSON.stringify({type:3,invocationId:m.invocationId,result:true})+sep);};
     if(hold)held.push(complete);else complete();
    }
   }});
  });
 }
 const contexts=[];
 try{
  for(let i=0;i<2;i++){const c=await browser.newContext({baseURL:'http://127.0.0.1:4200',serviceWorkers:'block'});contexts.push(c);await f.attach(c);await hub(c);}
  const a=await contexts[0].newPage(),b=await contexts[1].newPage();
  for(const p of [a,b]){await p.goto('/kitchen');await expect(p.getByText('Live updates on')).toBeVisible();await expect(p.getByRole('region',{name:'New',exact:true})).toContainText('No new tickets');}
  await dispatch.getByRole('button',{name:'Review and send',exact:true}).click();
  await dispatch.getByRole('button',{name:'Confirm send to kitchen'}).click();
  await expect(dispatch).toContainText('Kitchen dispatch recorded');
  const notify=()=>{for(const p of peers.values())if(p.subscribed)p.ws.send(JSON.stringify({type:1,target:'KitchenChanged',arguments:[]})+sep);};
  notify();
  for(const p of [a,b])await expect(p.getByRole('region',{name:'New',exact:true})).toContainText('2 × Paneer');
  hold=true;
  for(const p of peers.values()){p.subscribed=false;p.ws.close({code:1011,reason:'fixture disconnect'});}
  await a.getByRole('button',{name:'Start cooking'}).click();
  await expect(a.getByRole('region',{name:'Cooking',exact:true})).toContainText('2 × Paneer');
  await expect(b.getByRole('region',{name:'New',exact:true})).toContainText('2 × Paneer');
  hold=false;for(const complete of held.splice(0))complete();
  await expect(b.getByText('Live updates on')).toBeVisible({timeout:20000});
  await expect(b.getByRole('region',{name:'Cooking',exact:true})).toContainText('2 × Paneer',{timeout:10000});
  await b.getByRole('button',{name:'Mark ready'}).click();
  await expect(b.getByRole('region',{name:'Ready',exact:true})).toContainText('2 × Paneer');
  notify();
  await expect(a.getByRole('region',{name:'Ready',exact:true})).toContainText('2 × Paneer');
 }finally{for(const c of contexts)await c.close();}
});
