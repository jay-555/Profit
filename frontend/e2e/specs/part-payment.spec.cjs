const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const tenantId='10000000-0000-0000-0000-000000000001';
const outlet='30000000-0000-0000-0000-000000000001';
const session='50000000-0000-0000-0000-000000000001';
const tableId='40000000-0000-0000-0000-000000000001';
const billId='91000000-0000-0000-0000-000000000201';
const actor='20000000-0000-0000-0000-000000000001';
const category={id:'60000000-0000-0000-0000-000000000001',tenantId,name:'Mains',isActive:true,archivedAt:null,sortOrder:0};
const dish={id:'70000000-0000-0000-0000-000000000001',tenantId,categoryId:category.id,name:'Paneer',description:null,dietaryType:'veg',basePrice:1000,isAvailable:true,archivedAt:null,outletOverrides:[],variants:[],modifierGroups:[]};
const table={tableId,areaId:'main',areaName:'Main',label:'T1',seats:4,status:'occupied',version:1,sessionId:session,guestCount:2};
const round={orderId:'80000000-0000-0000-0000-000000000001',kotNumber:1,status:'confirmed',sentBy:'u',sentAt:'2026-12-20T10:00:00Z',
 kitchenTickets:[{id:'81000000-0000-0000-0000-000000000001',stationId:'82000000-0000-0000-0000-000000000001',stationName:'Hot kitchen',status:'served',version:3}],
 prints:[],cancellations:[],
 lines:[{itemId:'90000000-0000-0000-0000-000000000001',menuItemId:dish.id,variantId:null,itemName:'Paneer',variantName:null,quantity:1,notes:null,modifiers:[],modifierOptionIds:[],lineTotal:1000,kitchenStatus:'served'}]};
const totals={subtotalMinor:100000,discountMinor:0,serviceMinor:0,taxableMinor:100000,taxMinor:5000,roundingMinor:0,totalMinor:105000};
const line={orderItemId:round.lines[0].itemId,itemName:'Paneer',variantName:null,quantity:1,unitMinor:100000,modifierMinor:0,modifiers:[],grossMinor:100000,itemDiscountMinor:0,billDiscountMinor:0,serviceMinor:0,taxableMinor:100000,taxMinor:5000,totalMinor:105000,taxComponents:[{code:'CGST',rateBps:250,amountMinor:2500},{code:'SGST',rateBps:250,amountMinor:2500}]};
const methods={cash:0,upi:1,debit_card:2,credit_card:3};

function receipt(status,paid,remaining,payments){
 return {bill:{id:billId,orderId:null,sessionId:session,billNumber:'TBL/000000201',currency:'INR',status,issuedAt:'2026-12-24T10:00:00Z',version:payments.length,totals,lines:[line]},
  sellerLegalName:'Fixture Restaurant',sellerAddress:'Fixture address',gstin:'FIXTUREGSTIN',paperWidth:80,footer:'Thank you',showPayment:true,paidMinor:paid,remainingMinor:remaining,payments};
}

async function installBill(context){
 const state={status:'issued',version:1,paidMinor:0,remainingMinor:105000,payments:[]};
 return installOwner(context,{scopedHandler:async({route,url,respond})=>{
  const path=url.pathname,method=route.request().method();
  const send=async(data,status=200)=>{await respond(data,status);return true;};
  const ledger=()=>({billId,currency:'INR',status:state.status,version:state.version,totalMinor:105000,paidMinor:state.paidMinor,remainingMinor:state.remainingMinor,payments:state.payments});
  if(method==='GET'&&path==='/api/tenants/current/live-tables')return send([table]);
  if(method==='POST'&&path==='/api/tenants/current/orders/session-summaries')
   return send([{sessionId:session,currency:'INR',draftCount:0,confirmedCount:0,cancelledCount:0,completedCount:1,draftSubtotal:0,confirmedSubtotal:0,foodReadyCount:0,billIssued:true,partiallyPaid:state.status==='partially_paid',openedAt:'2026-12-24T09:00:00Z'}]);
  if(method==='GET'&&path==='/api/tenants/current/dining/sessions/'+session+'/ticket')
   return send({sessionId:session,sessionOpen:true,billIssued:true,ticketVersion:1,subtotal:1000,unsentDraftCount:0,rounds:[round]});
  if(method==='GET'&&path==='/api/tenants/current/menu/categories')return send([category]);
  if(method==='GET'&&path==='/api/tenants/current/menu/items')return send([dish]);
  if(method==='GET'&&path==='/api/tenants/current/orders/effective-prices')return send({variants:[],options:[]});
  if(method==='GET'&&path==='/api/tenants/current/menu/favourites')return send({available:false,itemIds:[]});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/customer-capture')return send({mode:'off'});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/sessions/'+session+'/customer')return send({customer:null});
  if(method==='GET'&&path==='/api/tenants/current/billing-rules')return send({roundToRupee:false,cashierDiscountLimitBps:0,cashierDiscountCapMinor:null,configured:true,duesEnabled:true});
  if(method==='GET'&&path==='/api/tenants/current/payment-preferences/collection')return send({cash:true,upi:true,debitCard:true,creditCard:true});
  if(method==='GET'&&path==='/api/tenants/current/billing/sessions/'+session+'/bill-request')return send({status:state.status==='paid'?'settled':'issued',revision:null,billId});
  if(method==='GET'&&path==='/api/tenants/current/billing/bills/'+billId+'/payments')return send(ledger());
  if(method==='GET'&&path==='/api/tenants/current/billing/bills/'+billId+'/receipt')return send(receipt(state.status,state.paidMinor,state.remainingMinor,state.payments));
  if(method==='GET'&&path==='/api/tenants/current/orders/active-bills')
   return send({rows:[{id:round.orderId,sessionId:session,orderId:round.orderId,orderNumber:'A1B2C3D4E5F6',invoiceNumber:'TBL/000000201',tables:'T1',customerName:null,type:'dine-in',
    status:state.status==='partially_paid'?'partially-paid':'payment-due',amount:state.remainingMinor/100,amountKind:'due',updatedAt:'2026-12-24T10:00:00Z',consolidated:true,readyCount:1,sentCount:1}],nextCursor:null});
  if(method==='GET'&&path==='/api/tenants/current/orders/session/'+session)return send({orders:[{id:round.orderId,sessionId:session,status:'confirmed',currency:'INR',version:1}],offset:0,limit:50,hasMore:false,billingMode:'session'});
  if(method==='GET'&&path==='/api/tenants/current/orders/'+round.orderId)return send({order:{id:round.orderId,sessionId:session,status:'confirmed',currency:'INR',version:1},items:[],subtotal:1000});
  if(method==='POST'&&path==='/api/tenants/current/billing/bills/'+billId+'/payments'){
   const body=route.request().postDataJSON();
   const remaining=state.remainingMinor-body.amountMinor;
   const payment={id:crypto.randomUUID(),billId,operationId:body.operationId,method:methods[body.method],amountMinor:body.amountMinor,cashTenderedMinor:body.cashTenderedMinor,changeMinor:body.method==='cash'?body.cashTenderedMinor-body.amountMinor:0,remainingMinor:remaining,resultingBillVersion:state.version+1,recordedBy:actor,recordedAt:'2026-12-24T10:05:00Z'};
   state.payments.push(payment);state.paidMinor+=body.amountMinor;state.remainingMinor=remaining;state.version+=1;state.status=remaining===0?'paid':'partially_paid';
   return send(payment,201);
  }
  if(method==='POST'&&path==='/api/tenants/current/billing/sessions/'+session+'/settle')return send({sessionId:session,billId,expectedBillVersion:state.version,operationId:route.request().postDataJSON().operationId,settledAt:'2026-12-24T10:06:00Z'});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/'+tableId)return send(table);
  if(method==='POST'&&path==='/api/tenants/current/live-tables/'+tableId+'/close')return send(null);
  return false;
 }});
}

test('ticket bill records mixed part payments and shows the remaining balance',async({context,page})=>{
 await installBill(context);
 await page.goto('/ticket/session/'+session+'?outlet='+outlet+'&bill=1');
 await expect(page.getByText('To collect').first()).toBeVisible();
 await page.locator('[data-cash-amount]').fill('400');
 await page.locator('[data-tender]').fill('400');
 await expect(page.getByText('Balance after this payment')).toBeVisible();
 await page.getByRole('button',{name:/Record payment/}).click();
 await expect(page.getByText('Partially paid').first()).toBeVisible();
 await expect(page.getByLabel('Recorded payments')).toContainText('Cash');
 await expect(page.getByLabel('Recorded payments')).toContainText('To collect');
 await page.locator('[data-method="upi"]').click();
 await page.locator('[data-amount]').fill('300');
 await page.getByRole('button',{name:/Record payment/}).click();
 await expect(page.getByLabel('Recorded payments')).toContainText('UPI');
 await page.locator('[data-method="card"]').click();
 await page.locator('[data-card="debit_card"]').click();
 await page.locator('[data-amount]').fill('200');
 await page.getByRole('button',{name:/Record payment/}).click();
 await expect(page.getByLabel('Recorded payments')).toContainText('Debit card');
 await expect(page.getByText('To collect').first()).toBeVisible();
 await expect(page.getByText('₹150.00').first()).toBeVisible();
 await page.getByLabel('Recorded payments').scrollIntoViewIfNeeded();
 await page.screenshot({path:'/opt/cursor/artifacts/p2-03-mixed-partial-payments.png',fullPage:true});
});

test('split into equal parts shows each share and records one share per payment',async({context,page})=>{
 await installBill(context);
 await page.goto('/ticket/session/'+session+'?outlet='+outlet+'&bill=1');
 await page.locator('[data-split]').selectOption('3');
 await expect(page.getByLabel('Equal shares')).toContainText('Share 1');
 await expect(page.getByLabel('Equal shares')).toContainText('Share 2');
 await expect(page.getByLabel('Equal shares')).toContainText('Share 3');
 await expect(page.getByText('₹350.00').first()).toBeVisible();
 await page.screenshot({path:'/opt/cursor/artifacts/p2-03-equal-share-split.png',fullPage:true});
 await page.locator('[data-tender]').fill('350');
 await page.getByRole('button',{name:/Record payment/}).click();
 await expect(page.getByLabel('Recorded payments')).toContainText('Cash');
 await expect(page.getByText('2 left')).toBeVisible();
});

test('a partially paid bill shows as partially paid on the floor and in Active bills',async({context,page})=>{
 await installBill(context);
 await page.goto('/ticket/session/'+session+'?outlet='+outlet+'&bill=1');
 await page.locator('[data-cash-amount]').fill('400');
 await page.locator('[data-tender]').fill('400');
 await page.getByRole('button',{name:/Record payment/}).click();
 await expect(page.getByText('Partially paid').first()).toBeVisible();
 await page.goto('/live-tables');
 await expect(page.locator('.live-tile').filter({has:page.getByText('T1',{exact:true})})).toContainText('Partially paid');
 await page.screenshot({path:'/opt/cursor/artifacts/p2-03-partially-paid-floor.png',fullPage:true});
 await page.goto('/pos?mode=bills');
 await expect(page.getByRole('heading',{name:'Active bills'})).toBeVisible();
 await expect(page.getByLabel('Active bills').getByText('Partially paid')).toBeVisible();
 await page.screenshot({path:'/opt/cursor/artifacts/p2-03-partially-paid-active-bills.png',fullPage:true});
});
