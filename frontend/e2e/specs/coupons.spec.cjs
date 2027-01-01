const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const tenantId='10000000-0000-0000-0000-000000000001';
const outlet='30000000-0000-0000-0000-000000000001';
const session='50000000-0000-0000-0000-000000000001';
const tableId='40000000-0000-0000-0000-000000000001';
const requestId='a1000000-0000-4000-8000-000000000001';
const revision='A'.repeat(64);
const fingerprint='b'.repeat(64);
const category={id:'60000000-0000-0000-0000-000000000001',tenantId,name:'Mains',isActive:true,archivedAt:null,sortOrder:0};
const dish={id:'70000000-0000-0000-0000-000000000001',tenantId,categoryId:category.id,name:'Paneer',description:null,dietaryType:'veg',basePrice:1000,isAvailable:true,archivedAt:null,outletOverrides:[],variants:[],modifierGroups:[]};
const table={tableId,areaId:'main',areaName:'Main',label:'T1',seats:4,status:'occupied',version:1,sessionId:session,guestCount:2};
const round={orderId:'80000000-0000-0000-0000-000000000001',kotNumber:1,status:'confirmed',sentBy:'u',sentAt:'2026-12-20T10:00:00Z',
 kitchenTickets:[{id:'81000000-0000-0000-0000-000000000001',stationId:'82000000-0000-0000-0000-000000000001',stationName:'Hot kitchen',status:'served',version:3}],
 prints:[],cancellations:[],
 lines:[{itemId:'90000000-0000-0000-0000-000000000001',menuItemId:dish.id,variantId:null,itemName:'Paneer',variantName:null,quantity:1,notes:null,modifiers:[],modifierOptionIds:[],lineTotal:1000,kitchenStatus:'served'}]};
const line={orderId:round.orderId,line:{orderItemId:round.lines[0].itemId,itemName:'Paneer',quantity:1,unitMinor:100000,totalMinor:105000,taxComponents:[{code:'CGST',rateBps:250,amountMinor:2500},{code:'SGST',rateBps:250,amountMinor:2500}]}};
const cashierPermissions=['tenant:read','tables:read','orders:read','menu:read','billing:read','billing:checkout','payments:collect','billing:settle'];

async function installBill(context,{role='owner',permissions,limitBps=0}={}){
 const coupons=[{id:'c1000000-0000-4000-8000-000000000001',code:'SAVE10',kind:'percentage',value:1000,minSubtotalMinor:0,active:true,createdAt:'2026-12-24T00:00:00Z'}];
 return installOwner(context,{role,permissions,scopedHandler:async({route,url,respond})=>{
  const path=url.pathname,method=route.request().method();
  const send=async(data,status=200)=>{await respond(data,status);return true;};
  if(method==='GET'&&path==='/api/tenants/current/live-tables')return send([table]);
  if(method==='GET'&&path==='/api/tenants/current/dining/sessions/'+session+'/ticket')
   return send({sessionId:session,sessionOpen:true,billIssued:false,ticketVersion:1,subtotal:1000,unsentDraftCount:0,rounds:[round]});
  if(method==='GET'&&path==='/api/tenants/current/menu/categories')return send([category]);
  if(method==='GET'&&path==='/api/tenants/current/menu/items')return send([dish]);
  if(method==='GET'&&path==='/api/tenants/current/orders/effective-prices')return send({variants:[],options:[]});
  if(method==='GET'&&path==='/api/tenants/current/menu/favourites')return send({available:false,itemIds:[]});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/customer-capture')return send({mode:'off'});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/sessions/'+session+'/customer')return send({customer:null});
  if(method==='GET'&&path==='/api/tenants/current/billing-rules')return send({roundToRupee:false,cashierDiscountLimitBps:limitBps,cashierDiscountCapMinor:null,configured:true});
  if(method==='GET'&&path==='/api/tenants/current/billing/sessions/'+session+'/bill-request')return send({status:'none',revision:null,billId:null});
  if(method==='GET'&&path==='/api/tenants/current/billing/sessions/'+session+'/estimate')return send({revision,confirmedPayableMinor:105000,draftSubtotalMinor:0});
  if(method==='POST'&&path==='/api/tenants/current/billing/sessions/'+session+'/bill-request')return send({requestId,status:'ready'});
  if(method==='POST'&&path==='/api/tenants/current/billing/sessions/'+session+'/preview'){
   const body=route.request().postDataJSON();
   if(body.couponCode==='SAVE10')return send({requestId,revision,previewFingerprint:fingerprint,couponCode:'SAVE10',totals:{totalMinor:94500,taxableMinor:90000,taxMinor:4500,roundingMinor:0,subtotalMinor:100000,discountMinor:10000},lines:[line]});
   if(body.couponCode)return send({code:body.couponCode==='OLD10'?'coupon_inactive':'coupon_not_found'},409);
   return send({requestId,revision,previewFingerprint:fingerprint,totals:{totalMinor:105000,taxableMinor:100000,taxMinor:5000,roundingMinor:0,subtotalMinor:100000,discountMinor:0},lines:[line]});
  }
  if(method==='GET'&&path.startsWith('/api/tenants/current/orders/coupons/')){
   const code=decodeURIComponent(path.split('/').pop()).toUpperCase();
   if(code==='SAVE10')return send({code:'SAVE10',kind:'percentage',value:1000,minSubtotalMinor:0});
   if(code==='OLD10')return send({detail:'This coupon is no longer active.',code:'coupon_inactive'},409);
   if(code==='BIGMIN')return send({code:'BIGMIN',kind:'fixed',value:5000,minSubtotalMinor:500000});
   return send({detail:'Coupon code was not found for this outlet.'},404);
  }
  if(method==='GET'&&path==='/api/tenants/current/billing/coupons')return send({available:true,coupons});
  if(method==='POST'&&path==='/api/tenants/current/billing/coupons'){
   const body=route.request().postDataJSON();
   const created={id:'c1000000-0000-4000-8000-000000000002',code:String(body.code).toUpperCase(),kind:body.kind,value:body.value,minSubtotalMinor:body.minSubtotalMinor,active:true,createdAt:'2026-12-24T00:00:00Z'};
   coupons.push(created);return send(created,201);
  }
  if(method==='POST'&&path.endsWith('/disable')&&path.includes('/billing/coupons/')){
   const id=path.split('/').slice(-2)[0];
   const row=coupons.find(c=>c.id===id); if(row)row.active=false;
   return send(row??{detail:'missing'},row?200:404);
  }
  return false;
 }});
}

async function openBill(page){
 await page.goto('/ticket/session/'+session+'?outlet='+outlet+'&bill=1');
 await expect(page.getByLabel('Coupon code')).toBeVisible();
}

test('ticket bill dialog applies a valid coupon and shows the code on the bill',async({context,page})=>{
 await installBill(context);
 await openBill(page);
 await page.getByLabel('Coupon code').fill('SAVE10');
 await page.getByRole('button',{name:'Apply coupon'}).click();
 await expect(page.getByText('Coupon SAVE10 applied')).toBeVisible();
 await expect(page.getByText('Coupon SAVE10',{exact:true})).toBeVisible();
 await expect(page.getByText('₹945.00').first()).toBeVisible();
 await page.screenshot({path:'/opt/cursor/artifacts/p2-01-ticket-bill-coupon.png',fullPage:true});
});

test('ticket bill dialog names invalid, inactive and below-minimum coupons',async({context,page})=>{
 await installBill(context);
 await openBill(page);
 await page.getByLabel('Coupon code').fill('NOPE');
 await page.getByRole('button',{name:'Apply coupon'}).click();
 await expect(page.getByRole('alert')).toContainText('Coupon code was not found for this outlet.');
 await page.getByLabel('Coupon code').fill('OLD10');
 await page.getByRole('button',{name:'Apply coupon'}).click();
 await expect(page.getByRole('alert')).toContainText('This coupon is no longer active.');
 await page.getByLabel('Coupon code').fill('BIGMIN');
 await page.getByRole('button',{name:'Apply coupon'}).click();
 await expect(page.getByRole('alert')).toContainText('This bill is below the coupon minimum.');
});

test('cashier discount limit does not block an owner coupon',async({context,page})=>{
 await installBill(context,{role:'cashier',permissions:cashierPermissions,limitBps:0});
 await openBill(page);
 await expect(page.getByText('Add discount')).toHaveCount(0);
 await page.getByLabel('Coupon code').fill('SAVE10');
 await page.getByRole('button',{name:'Apply coupon'}).click();
 await expect(page.getByText('Coupon SAVE10 applied')).toBeVisible();
 await expect(page.getByText('₹945.00').first()).toBeVisible();
});

test('owner can create, disable and list coupons for an outlet',async({context,page})=>{
 await installBill(context);
 await page.goto('/setup/coupons');
 await expect(page.getByRole('heading',{name:'Coupons',exact:true})).toBeVisible();
 await expect(page.getByText('SAVE10')).toBeVisible();
 await page.locator('[data-coupon="code"]').fill('DIWALI');
 await page.locator('[data-coupon="amount"]').fill('15');
 await page.getByRole('button',{name:'Create coupon'}).click();
 await expect(page.getByText('Coupon DIWALI created.')).toBeVisible();
 await expect(page.getByText('DIWALI',{exact:true})).toBeVisible();
 await page.locator('[data-action="disable-SAVE10"]').click();
 await expect(page.getByText('Coupon SAVE10 disabled.')).toBeVisible();
 await page.screenshot({path:'/opt/cursor/artifacts/p2-01-coupon-setup.png',fullPage:true});
});

test('cashier cannot open coupon management',async({context,page})=>{
 await installBill(context,{role:'cashier',permissions:cashierPermissions});
 await page.goto('/setup/coupons');
 await expect(page).toHaveURL(/unauthorized/);
});
