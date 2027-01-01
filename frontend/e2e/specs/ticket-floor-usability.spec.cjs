const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const tenantId='10000000-0000-0000-0000-000000000001';
const outlet='30000000-0000-0000-0000-000000000001';
const session='50000000-0000-0000-0000-000000000001';
const tableId='40000000-0000-0000-0000-000000000001';
const category={id:'60000000-0000-0000-0000-000000000001',tenantId,name:'Mains',isActive:true,archivedAt:null,sortOrder:0};
const dishes=[
 {id:'70000000-0000-0000-0000-000000000001',tenantId,categoryId:category.id,name:'Paneer',description:null,dietaryType:'veg',basePrice:125,isAvailable:true,archivedAt:null,outletOverrides:[],variants:[],modifierGroups:[]},
 {id:'70000000-0000-0000-0000-000000000002',tenantId,categoryId:category.id,name:'Dal Tadka',description:null,dietaryType:'veg',basePrice:120,isAvailable:true,archivedAt:null,outletOverrides:[],variants:[],modifierGroups:[]},
];
const table={tableId,areaId:'main',areaName:'Main',label:'T1',seats:4,status:'occupied',version:1,sessionId:session,guestCount:2};

function kotRound(prints){
 return {orderId:'80000000-0000-0000-0000-000000000001',kotNumber:1,status:'confirmed',sentBy:'u',sentAt:'2026-12-20T10:00:00Z',
  kitchenTickets:[{id:'81000000-0000-0000-0000-000000000001',stationId:'82000000-0000-0000-0000-000000000001',stationName:'Hot kitchen',status:'queued',version:0}],
  prints,cancellations:[],
  lines:[{itemId:'90000000-0000-0000-0000-000000000001',menuItemId:dishes[0].id,variantId:null,itemName:'Paneer',variantName:null,quantity:1,notes:null,modifiers:[],modifierOptionIds:[],lineTotal:125,kitchenStatus:'queued'}]};
}

async function installTicket(context,{favouriteIds=[],favouritesAvailable=true,rounds=[]}={}){
 return installOwner(context,{scopedHandler:async({route,url,respond})=>{
  const path=url.pathname,method=route.request().method();
  const send=async(data,status=200)=>{await respond(data,status);return true;};
  if(method==='GET'&&path==='/api/tenants/current/live-tables')return send([table]);
  if(method==='GET'&&path==='/api/tenants/current/dining/sessions/'+session+'/ticket')
   return send({sessionId:session,sessionOpen:true,billIssued:false,ticketVersion:1,subtotal:rounds.length?125:0,unsentDraftCount:0,rounds});
  if(method==='GET'&&path==='/api/tenants/current/menu/categories')return send([category]);
  if(method==='GET'&&path==='/api/tenants/current/menu/items')return send(dishes);
  if(method==='GET'&&path==='/api/tenants/current/orders/effective-prices')return send({variants:[],options:[]});
  if(method==='GET'&&path==='/api/tenants/current/menu/favourites')return send({available:favouritesAvailable,itemIds:favouriteIds});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/customer-capture')return send({mode:'off'});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/sessions/'+session+'/customer')return send({customer:null});
  return false;
 }});
}

async function installFloor(context){
 const now=Date.now();
 const rows=[
  {tableId:'40000000-0000-0000-0000-000000000001',areaId:'main',areaName:'Main',label:'T1',seats:4,status:'occupied',version:1,sessionId:'50000000-0000-0000-0000-000000000001',guestCount:2},
  {tableId:'40000000-0000-0000-0000-000000000002',areaId:'main',areaName:'Main',label:'T2',seats:4,status:'occupied',version:1,sessionId:'50000000-0000-0000-0000-000000000002',guestCount:2},
  {tableId:'40000000-0000-0000-0000-000000000003',areaId:'main',areaName:'Main',label:'T3',seats:4,status:'occupied',version:1,sessionId:'50000000-0000-0000-0000-000000000003',guestCount:2},
 ];
 const summaries=[
  {sessionId:rows[0].sessionId,currency:'INR',draftCount:0,confirmedCount:1,cancelledCount:0,completedCount:0,draftSubtotal:0,confirmedSubtotal:125,foodReadyCount:0,billIssued:false,openedAt:new Date(now-80*3600000-15*60000).toISOString()},
  {sessionId:rows[1].sessionId,currency:'INR',draftCount:0,confirmedCount:1,cancelledCount:0,completedCount:0,draftSubtotal:0,confirmedSubtotal:125,foodReadyCount:1,billIssued:false,openedAt:new Date(now-20*60000).toISOString()},
  {sessionId:rows[2].sessionId,currency:'INR',draftCount:0,confirmedCount:1,cancelledCount:0,completedCount:0,draftSubtotal:0,confirmedSubtotal:125,foodReadyCount:0,billIssued:true,openedAt:new Date(now-40*60000).toISOString()},
 ];
 return installOwner(context,{scopedHandler:async({route,url,respond})=>{
  const path=url.pathname,method=route.request().method();
  if(method==='GET'&&path==='/api/tenants/current/live-tables'){await respond(rows);return true;}
  if(method==='POST'&&path==='/api/tenants/current/orders/session-summaries'){await respond(summaries);return true;}
  return false;
 }});
}

const tile=(page,label)=>page.locator('.live-grid .live-table').filter({has:page.getByText(label,{exact:true})}).first();

test('ticket opens on Favourites when the outlet has favourites',async({context,page})=>{
 await installTicket(context,{favouriteIds:[dishes[0].id]});
 await page.goto('/ticket/session/'+session+'?outlet='+outlet);
 await expect(page.getByRole('button',{name:/Favourites/})).toHaveAttribute('aria-pressed','true');
 await expect(page.getByRole('button',{name:'Paneer'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Dal Tadka'})).toHaveCount(0);
 await page.getByRole('button',{name:'All dishes'}).click();
 await expect(page.getByRole('button',{name:'Dal Tadka'})).toBeVisible();
});

test('ticket opens on All dishes when the outlet has no favourites',async({context,page})=>{
 await installTicket(context,{favouriteIds:[],favouritesAvailable:false});
 await page.goto('/ticket/session/'+session+'?outlet='+outlet);
 await expect(page.getByRole('button',{name:'All dishes'})).toHaveAttribute('aria-pressed','true');
 await expect(page.getByRole('button',{name:/Favourites/})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Paneer'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Dal Tadka'})).toBeVisible();
});

test('each sent KOT shows whether it was printed',async({context,page})=>{
 await installTicket(context,{rounds:[
  kotRound([{ticketId:'81000000-0000-0000-0000-000000000001',jobs:1,lastStatus:'printed',lastAt:'2026-12-20T10:00:00Z'}]),
  {...kotRound([]),orderId:'80000000-0000-0000-0000-000000000002',kotNumber:2},
 ]});
 await page.goto('/ticket/session/'+session+'?outlet='+outlet);
 await expect(page.getByText('KOT #1')).toBeVisible();
 await expect(page.locator('.tk-print[data-print="printed"]')).toHaveText('Printed');
 await expect(page.locator('.tk-print[data-print="not_printed"]')).toHaveText('Not printed');
});

test('floor tiles show days after 24 hours and keep bill-printed, food-ready and running distinct',async({context,page})=>{
 await installFloor(context);
 await page.goto('/live-tables');
 await expect(page.getByRole('list',{name:'Table colours'})).toContainText('Running');
 await expect(page.getByRole('list',{name:'Table colours'})).toContainText('Food ready');
 await expect(page.getByRole('list',{name:'Table colours'})).toContainText('Bill printed');
 await expect(tile(page,'T1')).toHaveAttribute('data-status','occupied');
 await expect(page.locator('.live-tile').filter({has:page.getByText('T1',{exact:true})})).toHaveAttribute('data-state','running');
 await expect(page.locator('.live-tile').filter({has:page.getByText('T2',{exact:true})})).toHaveAttribute('data-state','food_ready');
 await expect(page.locator('.live-tile').filter({has:page.getByText('T3',{exact:true})})).toHaveAttribute('data-state','bill_printed');
 await expect(tile(page,'T1')).toContainText('Running');
 await expect(tile(page,'T2')).toContainText('Food ready');
 await expect(tile(page,'T3')).toContainText('Bill printed');
 await expect(tile(page,'T1')).toContainText('3 d 8 h');
});
