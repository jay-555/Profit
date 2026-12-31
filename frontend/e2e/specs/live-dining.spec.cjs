const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const base='/api/tenants/current/live-tables';
const session='50000000-0000-0000-0000-000000000001';
async function floor(context){
  const rows=['T1','T2','T3'].map((label,i)=>({tableId:'40000000-0000-0000-0000-00000000000'+(i+1),areaId:i===2?'roof':'main',areaName:i===2?'Roof':'Main',label,seats:4,status:'available',version:0,sessionId:null,guestCount:null}));
  const mutations=[];
  const fixture=await installOwner(context,{scopedHandler:async({route,url,headers,respond})=>{
    const method=route.request().method();
    if(url.pathname===base && method==='GET'){await respond(rows);return true;}
    if(url.pathname==='/api/tenants/current/orders/session-summaries' && method==='POST'){
      await respond([{sessionId:session,currency:'INR',draftCount:0,confirmedCount:0,cancelledCount:0,completedCount:0,draftSubtotal:0,confirmedSubtotal:0}]);return true;
    }
    if(!url.pathname.startsWith(base+'/') || method!=='POST')return false;
    const [id,action]=url.pathname.slice(base.length+1).split('/');
    const row=rows.find(r=>r.tableId===id),body=route.request().postDataJSON();
    mutations.push({id,action,body,outlet:headers['x-outlet-id']});
    const destination=rows.find(r=>r.tableId===body.destinationTableId);
    const group=action==='transfer'||action==='merge';
    if(!row || row.version!==(group?body.sourceVersion:body.version) || (group&&(!destination||destination.status!=='available'||destination.version!==body.destinationVersion))){
      await respond({detail:'Fixture conflict'},409);return true;
    }
    const change=(r,status,sessionId=null,guestCount=null)=>Object.assign(r,{status,sessionId,guestCount,version:r.version+1});
    if(action==='open'&&row.status==='available'&&body.guestCount>=1&&body.guestCount<=row.seats)change(row,'occupied',session,body.guestCount);
    else if(action==='close'&&row.status==='occupied')rows.filter(r=>r.sessionId===row.sessionId).forEach(r=>change(r,'available'));
    else if(action==='merge'&&row.status==='occupied'){change(destination,'occupied',row.sessionId,row.guestCount);row.version++;}
    else if(action==='transfer'&&row.status==='occupied'){change(destination,'occupied',row.sessionId,row.guestCount);change(row,'available');}
    else if(action==='release'&&row.status==='occupied'&&rows.filter(r=>r.sessionId===row.sessionId).length>1)change(row,'available');
    else {await respond({detail:'Invalid fixture transition'},409);return true;}
    await route.fulfill({status:204});return true;
  }});
  return {...fixture,rows,mutations};
}
const tile=(page,label)=>page.locator('.live-grid .live-table').filter({has:page.getByText(label,{exact:true})}).first();
// Tiles that open the order ticket carry a separate Manage button for the table details.
const manage=(page,label)=>page.getByRole('button',{name:'Manage table '+label,exact:true});
async function select(page,label,status){
  await expect(tile(page,label)).toHaveAttribute('data-status',status);
  const dialog=page.getByRole('dialog');
  if(await dialog.isVisible()) await dialog.getByRole('button',{name:'Close details'}).click();
  if(await manage(page,label).count()) await manage(page,label).click();
  else await tile(page,label).click();
}
async function open(page){
  await page.goto('/live-tables');
  await select(page,'T1','available');
  await page.getByLabel('Number of guests').fill('5');
  await expect(page.getByRole('button',{name:'Open table'})).toBeDisabled();
  await page.getByLabel('Number of guests').fill('2');
  await page.getByRole('button',{name:'Open table'}).click();
  await expect(tile(page,'T1')).toHaveAttribute('data-status','occupied');
}
test('floor filters and dining lifecycle',async({context,page})=>{
  const f=await floor(context);
  await open(page);
  await page.getByRole('dialog').getByRole('button',{name:'Close details'}).click();
  const areas=page.getByRole('group',{name:'Area',exact:true});
  await areas.getByRole('button',{name:/^Roof/}).click();
  await expect(tile(page,'T1')).toHaveCount(0);
  await expect(tile(page,'T3')).toBeVisible();
  await areas.getByRole('button',{name:/^All areas/}).click();
  await select(page,'T1','occupied');
  await expect(page.getByRole('link',{name:'Open ticket'})).toHaveAttribute('href',new RegExp('/ticket/session/'+session));
  await page.getByRole('button',{name:'Close table'}).click();
  await page.getByRole('button',{name:'Confirm close'}).click();
  await expect(tile(page,'T1')).toHaveAttribute('data-status','available');
  expect(f.mutations.map(m=>[m.action,m.body])).toEqual([['open',{version:0,guestCount:2}],['close',{version:1}]]);
  expect(f.mutations.every(m=>m.outlet===f.outlets[0].id)).toBeTruthy();
});
test('transfer, merge and release preserve session link',async({context,page})=>{
  const f=await floor(context);
  await open(page);
  await select(page,'T1','occupied');
  await page.getByRole('button',{name:'Transfer table'}).click();
  await page.getByLabel('Destination').selectOption(f.rows[1].tableId);
  await page.getByRole('button',{name:'Confirm transfer'}).click();
  await expect(tile(page,'T1')).toHaveAttribute('data-status','available');
  await select(page,'T2','occupied');
  await page.getByRole('button',{name:'Merge table'}).click();
  await page.getByLabel('Destination').selectOption(f.rows[2].tableId);
  await page.getByRole('button',{name:'Confirm merge'}).click();
  await expect(tile(page,'T3')).toHaveAttribute('data-status','occupied');
  await expect(tile(page,'T2')).toContainText('Linked · 2 tables');
  await select(page,'T3','occupied');
  await page.getByRole('button',{name:'Release table'}).click();
  await page.getByRole('button',{name:'Confirm release'}).click();
  await expect(tile(page,'T3')).toHaveAttribute('data-status','available');
  await select(page,'T2','occupied');
  await expect(page.getByRole('link',{name:'Open ticket'})).toHaveAttribute('href',new RegExp('/ticket/session/'+session));
  expect(f.mutations.map(m=>m.action)).toEqual(['open','transfer','merge','release']);
  expect(f.mutations[1].body).toEqual({sourceVersion:1,destinationTableId:f.rows[1].tableId,destinationVersion:0});
  expect(f.mutations[2].body).toEqual({sourceVersion:1,destinationTableId:f.rows[2].tableId,destinationVersion:0});
  expect(f.mutations[3].body).toEqual({version:1});
});
test('floor fits a phone without sideways scrolling and works from the keyboard',async({context,page})=>{
  await floor(context);
  await page.setViewportSize({width:360,height:740});
  await page.goto('/live-tables');
  await expect(tile(page,'T3')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBeTruthy();
  const [first,second]=[await tile(page,'T1').boundingBox(),await tile(page,'T2').boundingBox()];
  expect(second.y).toBeCloseTo(first.y,0);
  const roof=page.getByRole('group',{name:'Area',exact:true}).getByRole('button',{name:/^Roof/});
  await roof.focus();
  await page.keyboard.press('Enter');
  await expect(roof).toHaveAttribute('aria-pressed','true');
  await expect(tile(page,'T1')).toHaveCount(0);
});
