const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const tenantId='10000000-0000-0000-0000-000000000001';
const outlet='30000000-0000-0000-0000-000000000001';
const session='50000000-0000-0000-0000-000000000001';
const tableId='40000000-0000-0000-0000-000000000001';
const billId='91000000-0000-0000-0000-000000000101';
const itemId='90000000-0000-0000-0000-000000000001';
const paymentId='92000000-0000-0000-0000-000000000001';
const paymentOp='93000000-0000-0000-0000-000000000001';
const requester='20000000-0000-0000-0000-000000000001';
const approver='20000000-0000-0000-0000-000000000002';
const category={id:'60000000-0000-0000-0000-000000000001',tenantId,name:'Mains',isActive:true,archivedAt:null,sortOrder:0};
const dish={id:'70000000-0000-0000-0000-000000000001',tenantId,categoryId:category.id,name:'Paneer',description:null,dietaryType:'veg',basePrice:1000,isAvailable:true,archivedAt:null,outletOverrides:[],variants:[],modifierGroups:[]};
const table={tableId,areaId:'main',areaName:'Main',label:'T1',seats:4,status:'occupied',version:1,sessionId:session,guestCount:2};
const round={orderId:'80000000-0000-0000-0000-000000000001',kotNumber:1,status:'confirmed',sentBy:'u',sentAt:'2026-12-20T10:00:00Z',
 kitchenTickets:[{id:'81000000-0000-0000-0000-000000000001',stationId:'82000000-0000-0000-0000-000000000001',stationName:'Hot kitchen',status:'served',version:3}],
 prints:[],cancellations:[],
 lines:[{itemId,menuItemId:dish.id,variantId:null,itemName:'Paneer',variantName:null,quantity:1,notes:null,modifiers:[],modifierOptionIds:[],lineTotal:1000,kitchenStatus:'served'}]};
const totals={subtotalMinor:100000,discountMinor:0,serviceMinor:0,taxableMinor:100000,taxMinor:5000,roundingMinor:0,totalMinor:105000};
const line={orderItemId:itemId,itemName:'Paneer',variantName:null,quantity:1,unitMinor:100000,modifierMinor:0,modifiers:[],grossMinor:100000,itemDiscountMinor:0,billDiscountMinor:0,serviceMinor:0,taxableMinor:100000,taxMinor:5000,totalMinor:105000,taxComponents:[{code:'CGST',rateBps:250,amountMinor:2500},{code:'SGST',rateBps:250,amountMinor:2500}]};
const bill={id:billId,orderId:null,sessionId:session,billNumber:'TBL/000000101',currency:'INR',status:'paid',issuedAt:'2026-12-24T10:00:00Z',version:1,totals,lines:[line]};
const payment={id:paymentId,billId,operationId:paymentOp,method:0,amountMinor:105000,cashTenderedMinor:105000,changeMinor:0,remainingMinor:0,resultingBillVersion:1,recordedBy:requester,recordedAt:'2026-12-24T10:05:00Z'};
const ledger={billId,currency:'INR',status:'paid',version:1,totalMinor:105000,paidMinor:105000,remainingMinor:0,payments:[payment]};
const receipt={bill:{...bill},sellerLegalName:'Fixture Restaurant',sellerAddress:'Fixture address',gstin:'FIXTUREGSTIN',paperWidth:80,footer:'Thank you',showPayment:true,paidMinor:105000,remainingMinor:0,payments:[payment]};

async function installBill(context,{actorId=requester,corrections}={}){
 return installOwner(context,{actorId,scopedHandler:async({route,url,respond,actorId:actor})=>{
  const path=url.pathname,method=route.request().method();
  const send=async(data,status=200)=>{await respond(data,status);return true;};
  if(method==='GET'&&path==='/api/tenants/current/live-tables')return send([table]);
  if(method==='GET'&&path==='/api/tenants/current/dining/sessions/'+session+'/ticket')
   return send({sessionId:session,sessionOpen:true,billIssued:true,ticketVersion:1,subtotal:1000,unsentDraftCount:0,rounds:[round]});
  if(method==='GET'&&path==='/api/tenants/current/menu/categories')return send([category]);
  if(method==='GET'&&path==='/api/tenants/current/menu/items')return send([dish]);
  if(method==='GET'&&path==='/api/tenants/current/orders/effective-prices')return send({variants:[],options:[]});
  if(method==='GET'&&path==='/api/tenants/current/menu/favourites')return send({available:false,itemIds:[]});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/customer-capture')return send({mode:'off'});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/sessions/'+session+'/customer')return send({customer:null});
  if(method==='GET'&&path==='/api/tenants/current/billing-rules')return send({roundToRupee:false,cashierDiscountLimitBps:0,cashierDiscountCapMinor:null,configured:true,duesEnabled:false});
  if(method==='GET'&&path==='/api/tenants/current/payment-preferences/collection')return send({cash:true,upi:true,debitCard:true,creditCard:true});
  if(method==='GET'&&path==='/api/tenants/current/billing/sessions/'+session+'/bill-request')return send({status:'settled',revision:null,billId});
  if(method==='GET'&&path==='/api/tenants/current/billing/bills/'+billId)return send(bill);
  if(method==='GET'&&path==='/api/tenants/current/billing/bills/'+billId+'/payments')return send(ledger);
  if(method==='GET'&&path==='/api/tenants/current/billing/bills/'+billId+'/receipt')return send(receipt);
  if(method==='GET'&&path==='/api/tenants/current/billing/bills')return send({bills:[{id:billId,orderId:null,sessionId:session,billNumber:bill.billNumber,currency:'INR',status:'paid',totalMinor:105000,issuedAt:bill.issuedAt,orderStatus:'completed',sessionClosed:true}],offset:0,limit:50,hasMore:false});
  if(method==='GET'&&path==='/api/tenants/current/billing/bills/'+billId+'/corrections')return send(corrections);
  if(method==='POST'&&path==='/api/tenants/current/billing/bills/'+billId+'/corrections'){
   const body=route.request().postDataJSON();
   if(!String(body.reason||'').trim())return send({detail:'invalid_reason'},400);
   const row={id:'94000000-0000-0000-0000-000000000001',billId,kind:body.kind,status:'pending',reason:String(body.reason).trim(),amountMinor:body.amountMinor,orderItemId:body.orderItemId,paymentId:body.paymentId,requestedBy:actor,approvedBy:null,operationId:body.operationId};
   corrections.splice(0,corrections.length,row);
   return send(row,201);
  }
  if(method==='POST'&&path.startsWith('/api/tenants/current/billing/corrections/')&&path.endsWith('/approve')){
   const id=path.split('/').slice(-2)[0];
   const row=corrections.find(c=>c.id===id);
   if(!row)return send({detail:'correction_not_found'},404);
   if(row.requestedBy===actor)return send({detail:'self_approval'},403);
   row.status='approved';row.approvedBy=actor;
   return send(row);
  }
  if(method==='GET'&&path==='/api/tenants/current/billing/bill-requests')return send({items:[],offset:0,limit:20});
  return false;
 }});
}

test('manager can start a void from the bill dialog of an issued bill',async({context,page})=>{
 const corrections=[];
 await installBill(context,{corrections});
 await page.goto('/ticket/session/'+session+'?outlet='+outlet+'&bill=1');
 await expect(page.getByText('Paid').first()).toBeVisible();
 await page.getByText('Bill correction',{exact:true}).click();
 await expect(page.getByRole('heading',{name:'Void, comp or refund'})).toBeVisible();
 await page.getByLabel('Kind').selectOption('void');
 await page.getByLabel('Bill item').selectOption(itemId);
 await page.getByLabel('Amount (₹)').fill('50');
 await page.getByRole('button',{name:'Review correction'}).click();
 await page.getByRole('button',{name:'Confirm correction request'}).click();
 await expect(page.getByRole('alert')).toContainText('enter an amount and a reason');
 await page.getByLabel('Reason').fill('Duplicate plate');
 await page.getByRole('button',{name:'Confirm correction request'}).click();
 await expect(page.getByText('void · pending')).toBeVisible();
 await expect(page.getByText('Duplicate plate')).toBeVisible();
 await expect(page.getByText('The person who requested this cannot approve it.')).toBeVisible();
 await expect(page.getByRole('button',{name:'Approve correction'})).toHaveCount(0);
 await page.screenshot({path:'/opt/cursor/artifacts/p2-02-ticket-bill-correction.png',fullPage:true});
});

test('invoice detail reprints the same bill number and accepts a correction request',async({context,page})=>{
 const corrections=[];
 await installBill(context,{corrections});
 await page.goto('/billing/history/'+billId+'?outlet='+outlet);
 await expect(page.getByRole('heading',{name:'Invoice details'})).toBeVisible();
 await expect(page.getByRole('heading',{name:'TBL/000000101'})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Void, comp or refund'})).toBeVisible();
 await page.getByRole('button',{name:'Preview receipt'}).click();
 await expect(page.getByRole('article',{name:'Receipt preview'})).toContainText('TBL/000000101');
 await page.getByLabel('Kind').selectOption('comp');
 await page.getByLabel('Bill item').selectOption(itemId);
 await page.getByLabel('Amount (₹)').fill('1050');
 await page.getByLabel('Reason').fill('Guest complaint');
 await page.getByRole('button',{name:'Review correction'}).click();
 await page.getByRole('button',{name:'Confirm correction request'}).click();
 await expect(page.getByText('comp · pending')).toBeVisible();
 await expect(page.getByText('Guest complaint')).toBeVisible();
 await page.screenshot({path:'/opt/cursor/artifacts/p2-02-invoice-detail-correction.png',fullPage:true});
});

test('a different manager can approve a pending correction',async({browser})=>{
 const corrections=[{id:'94000000-0000-0000-0000-000000000001',billId,kind:'void',status:'pending',reason:'Duplicate plate',amountMinor:5000,orderItemId:itemId,paymentId:null,requestedBy:requester,approvedBy:null,operationId:'95000000-0000-0000-0000-000000000001'}];
 const requesterContext=await browser.newContext();
 const approverContext=await browser.newContext();
 try{
  await installBill(requesterContext,{actorId:requester,corrections});
  await installBill(approverContext,{actorId:approver,corrections});
  const requesterPage=await requesterContext.newPage();
  await requesterPage.goto('/billing/history/'+billId+'?outlet='+outlet);
  await expect(requesterPage.getByText('void · pending')).toBeVisible();
  await expect(requesterPage.getByRole('button',{name:'Approve correction'})).toHaveCount(0);
  const page=await approverContext.newPage();
  await page.goto('/billing/history/'+billId+'?outlet='+outlet);
  await expect(page.getByRole('button',{name:'Approve correction'})).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/p2-02-correction-approval.png',fullPage:true});
  await page.getByRole('button',{name:'Approve correction'}).click();
  await expect(page.getByText('void · approved')).toBeVisible();
 }finally{
  await requesterContext.close();
  await approverContext.close();
 }
});
