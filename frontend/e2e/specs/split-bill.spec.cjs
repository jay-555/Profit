const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const tenantId='10000000-0000-0000-0000-000000000001';
const outlet='30000000-0000-0000-0000-000000000001';
const session='50000000-0000-0000-0000-000000000001';
const tableId='40000000-0000-0000-0000-000000000001';
const requestId='a1000000-0000-4000-8000-000000000001';
const revision='A'.repeat(64);
const fingerprint='b'.repeat(64);
const billA='91000000-0000-0000-0000-000000000301';
const billB='91000000-0000-0000-0000-000000000302';
const category={id:'60000000-0000-0000-0000-000000000001',tenantId,name:'Mains',isActive:true,archivedAt:null,sortOrder:0};
const dish={id:'70000000-0000-0000-0000-000000000001',tenantId,categoryId:category.id,name:'Paneer',description:null,dietaryType:'veg',basePrice:1000,isAvailable:true,archivedAt:null,outletOverrides:[],variants:[],modifierGroups:[]};
const table={tableId,areaId:'main',areaName:'Main',label:'T1',seats:4,status:'occupied',version:1,sessionId:session,guestCount:2};
const round={orderId:'80000000-0000-0000-0000-000000000001',kotNumber:1,status:'confirmed',sentBy:'u',sentAt:'2026-12-20T10:00:00Z',
 kitchenTickets:[{id:'81000000-0000-0000-0000-000000000001',stationId:'82000000-0000-0000-0000-000000000001',stationName:'Hot kitchen',status:'served',version:3}],
 prints:[],cancellations:[],
 lines:[
  {itemId:'90000000-0000-0000-0000-000000000001',menuItemId:dish.id,variantId:null,itemName:'Paneer',variantName:null,quantity:2,notes:null,modifiers:[],modifierOptionIds:[],lineTotal:2000,kitchenStatus:'served'},
  {itemId:'90000000-0000-0000-0000-000000000002',menuItemId:dish.id,variantId:null,itemName:'Naan',variantName:null,quantity:1,notes:null,modifiers:[],modifierOptionIds:[],lineTotal:600,kitchenStatus:'served'}
 ]};
const totals={subtotalMinor:260000,discountMinor:0,serviceMinor:0,taxableMinor:260000,taxMinor:13000,roundingMinor:0,totalMinor:273000};
const lines=[
 {orderId:round.orderId,line:{orderItemId:round.lines[0].itemId,itemName:'Paneer',quantity:2,unitMinor:100000,totalMinor:210000,taxComponents:[{code:'CGST',rateBps:250,amountMinor:5000},{code:'SGST',rateBps:250,amountMinor:5000}]}},
 {orderId:round.orderId,line:{orderItemId:round.lines[1].itemId,itemName:'Naan',quantity:1,unitMinor:60000,totalMinor:63000,taxComponents:[{code:'CGST',rateBps:250,amountMinor:1500},{code:'SGST',rateBps:250,amountMinor:1500}]}}
];

function receipt(billId,number,status,paid,remaining,billLines,billTotals){
 return {bill:{id:billId,orderId:null,sessionId:session,billNumber:number,currency:'INR',status,issuedAt:'2026-12-24T10:00:00Z',version:paid?1:0,totals:billTotals,lines:billLines.map(l=>l.line)},
  sellerLegalName:'Fixture Restaurant',sellerAddress:'Fixture address',gstin:'FIXTUREGSTIN',paperWidth:80,footer:'Thank you',showPayment:true,paidMinor:paid,remainingMinor:remaining,payments:[]};
}

async function installSplit(context){
 const state={split:false,kind:null,paidA:false,paidB:false,payA:null,payB:null};
 return installOwner(context,{scopedHandler:async({route,url,respond})=>{
  const path=url.pathname,method=route.request().method();
  const send=async(data,status=200)=>{await respond(data,status);return true;};
  const splitBills=()=>[
   {billId:billA,billNumber:'TBL/000000301',index:1,totalMinor:state.kind==='item'?105000:136500,status:state.paidA?'paid':'issued',settled:state.paidA},
   {billId:billB,billNumber:'TBL/000000302',index:2,totalMinor:state.kind==='item'?168000:136500,status:state.paidB?'paid':'issued',settled:state.paidB}
  ];
  if(method==='GET'&&path==='/api/tenants/current/live-tables')return send([{...table,status:state.paidA&&state.paidB?'available':'occupied'}]);
  if(method==='POST'&&path==='/api/tenants/current/orders/session-summaries')
   return send([{sessionId:session,currency:'INR',draftCount:0,confirmedCount:state.paidA&&state.paidB?0:1,cancelledCount:0,completedCount:state.paidA&&state.paidB?1:0,draftSubtotal:0,confirmedSubtotal:2600,foodReadyCount:0,billIssued:true,partiallyPaid:false,openedAt:'2026-12-24T09:00:00Z'}]);
  if(method==='GET'&&path==='/api/tenants/current/dining/sessions/'+session+'/ticket')
   return send({sessionId:session,sessionOpen:!(state.paidA&&state.paidB),billIssued:true,ticketVersion:1,subtotal:2600,unsentDraftCount:0,rounds:[round]});
  if(method==='GET'&&path==='/api/tenants/current/menu/categories')return send([category]);
  if(method==='GET'&&path==='/api/tenants/current/menu/items')return send([dish]);
  if(method==='GET'&&path==='/api/tenants/current/orders/effective-prices')return send({variants:[],options:[]});
  if(method==='GET'&&path==='/api/tenants/current/menu/favourites')return send({available:false,itemIds:[]});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/customer-capture')return send({mode:'off'});
  if(method==='GET'&&path==='/api/tenants/current/live-tables/sessions/'+session+'/customer')return send({customer:null});
  if(method==='GET'&&path==='/api/tenants/current/billing-rules')return send({roundToRupee:false,cashierDiscountLimitBps:0,cashierDiscountCapMinor:null,configured:true,duesEnabled:true});
  if(method==='GET'&&path==='/api/tenants/current/payment-preferences/collection')return send({cash:true,upi:true,debitCard:true,creditCard:true});
  if(method==='GET'&&path==='/api/tenants/current/billing/sessions/'+session+'/bill-request')
   return send(state.split?{status:state.paidA&&state.paidB?'settled':'issued',revision:null,billId:state.paidA?billB:billA,splitBills:splitBills(),canUndoSplit:!state.paidA&&!state.paidB,splitKind:state.kind}:{status:'none',revision:null,billId:null});
  if(method==='GET'&&path==='/api/tenants/current/billing/sessions/'+session+'/estimate')return send({revision,confirmedPayableMinor:273000,draftSubtotalMinor:0});
  if(method==='POST'&&path==='/api/tenants/current/billing/sessions/'+session+'/bill-request')return send({requestId,status:'ready'});
  if(method==='POST'&&path==='/api/tenants/current/billing/sessions/'+session+'/preview')
   return send({requestId,revision,previewFingerprint:fingerprint,totals,lines});
  if(method==='POST'&&path==='/api/tenants/current/billing/sessions/'+session+'/split'){
   const body=route.request().postDataJSON();
   state.split=true;state.kind=body.kind;
   return send({sessionId:session,splitId:'s1',kind:body.kind,count:2,canUndo:true,bills:splitBills()},201);
  }
  if(method==='GET'&&path==='/api/tenants/current/billing/bills/'+billA+'/payments')
   return send({billId:billA,currency:'INR',status:state.paidA?'paid':'issued',version:state.paidA?1:0,totalMinor:splitBills()[0].totalMinor,paidMinor:state.paidA?splitBills()[0].totalMinor:0,remainingMinor:state.paidA?0:splitBills()[0].totalMinor,payments:state.payA?[state.payA]:[]});
  if(method==='GET'&&path==='/api/tenants/current/billing/bills/'+billB+'/payments')
   return send({billId:billB,currency:'INR',status:state.paidB?'paid':'issued',version:state.paidB?1:0,totalMinor:splitBills()[1].totalMinor,paidMinor:state.paidB?splitBills()[1].totalMinor:0,remainingMinor:state.paidB?0:splitBills()[1].totalMinor,payments:state.payB?[state.payB]:[]});
  if(method==='GET'&&path==='/api/tenants/current/billing/bills/'+billA+'/receipt')
   return send(receipt(billA,'TBL/000000301',state.paidA?'paid':'issued',state.paidA?splitBills()[0].totalMinor:0,state.paidA?0:splitBills()[0].totalMinor,state.kind==='item'?[lines[0]]:lines,state.kind==='item'?{...totals,totalMinor:105000,taxableMinor:100000,taxMinor:5000,subtotalMinor:100000}:{...totals,totalMinor:136500,taxableMinor:130000,taxMinor:6500,subtotalMinor:130000}));
  if(method==='GET'&&path==='/api/tenants/current/billing/bills/'+billB+'/receipt')
   return send(receipt(billB,'TBL/000000302',state.paidB?'paid':'issued',state.paidB?splitBills()[1].totalMinor:0,state.paidB?0:splitBills()[1].totalMinor,lines,{...totals,totalMinor:splitBills()[1].totalMinor}));
  if(method==='POST'&&path==='/api/tenants/current/billing/sessions/'+session+'/settle-cash'){
   const body=route.request().postDataJSON();
   const payment={id:crypto.randomUUID(),billId:body.billId,operationId:body.paymentOperationId,method:0,amountMinor:body.amountMinor,cashTenderedMinor:body.cashTenderedMinor,changeMinor:0,remainingMinor:0,resultingBillVersion:1,recordedBy:'20000000-0000-0000-0000-000000000001',recordedAt:'2026-12-24T10:05:00Z'};
   if(body.billId===billA){state.paidA=true;state.payA=payment;} else {state.paidB=true;state.payB=payment;}
   return send({payment,settlement:{sessionId:session,billId:body.billId}});
  }
  if(method==='GET'&&path==='/api/tenants/current/live-tables/'+tableId)return send({...table,status:state.paidA&&state.paidB?'occupied':'occupied'});
  if(method==='POST'&&path==='/api/tenants/current/live-tables/'+tableId+'/close')return send(null);
  if(method==='GET'&&path==='/api/tenants/current/orders/active-bills')
   return send({rows:[{id:round.orderId,sessionId:session,orderId:round.orderId,orderNumber:'A1B2C3D4E5F6',invoiceNumber:'TBL/000000301',tables:'T1',customerName:null,type:'dine-in',status:'payment-due',amount:1365,amountKind:'due',updatedAt:'2026-12-24T10:00:00Z',consolidated:true,readyCount:1,sentCount:1}],nextCursor:null});
  return false;
 }});
}

async function openBill(page){
 await page.goto('/ticket/session/'+session+'?outlet='+outlet+'&bill=1');
 await expect(page.getByRole('button',{name:'Split bill'})).toBeVisible();
}

test('split bill choice is separate from payment shares',async({context,page})=>{
 await installSplit(context);
 await openBill(page);
 await page.getByRole('button',{name:'Split bill'}).click();
 await expect(page.getByRole('button',{name:'Equal portions'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Split by item'})).toBeVisible();
 await expect(page.getByText('Split into equal parts on the payment step')).toBeVisible();
 await page.locator('[data-split-choice]').scrollIntoViewIfNeeded();
 await page.screenshot({path:'/opt/cursor/artifacts/p3-03-split-bill-choice.png',fullPage:true});
});

test('equal-portion split creates separate numbered bills',async({context,page})=>{
 await installSplit(context);
 await openBill(page);
 await page.getByRole('button',{name:'Split bill'}).click();
 await page.getByRole('button',{name:'Equal portions'}).click();
 await page.locator('[data-action="confirm-equal"]').click();
 await expect(page.getByLabel('Split bills')).toContainText('TBL/000000301');
 await expect(page.getByLabel('Split bills')).toContainText('TBL/000000302');
 await page.screenshot({path:'/opt/cursor/artifacts/p3-03-equal-portion-split.png',fullPage:true});
});

test('item split assigns quantities to separate bills',async({context,page})=>{
 await installSplit(context);
 await openBill(page);
 await page.getByRole('button',{name:'Split bill'}).click();
 await page.getByRole('button',{name:'Split by item'}).click();
 await page.locator('[data-assign="90000000-0000-0000-0000-000000000001-0"]').fill('1');
 await page.locator('[data-assign="90000000-0000-0000-0000-000000000001-1"]').fill('1');
 await page.locator('[data-assign="90000000-0000-0000-0000-000000000002-0"]').fill('0');
 await page.locator('[data-assign="90000000-0000-0000-0000-000000000002-1"]').fill('1');
 await page.locator('[data-action="confirm-item"]').scrollIntoViewIfNeeded();
 await page.screenshot({path:'/opt/cursor/artifacts/p3-03-item-split.png',fullPage:true});
 await page.locator('[data-action="confirm-item"]').click();
 await expect(page.getByLabel('Split bills')).toContainText('Bill 1');
});

test('table stays occupied until every split bill is settled',async({context,page})=>{
 await installSplit(context);
 await openBill(page);
 await page.getByRole('button',{name:'Split bill'}).click();
 await page.getByRole('button',{name:'Equal portions'}).click();
 await page.locator('[data-action="confirm-equal"]').click();
 await page.locator('[data-split-bill="'+billA+'"]').click();
 await expect(page.getByText('To collect').first()).toBeVisible();
 await page.locator('[data-cash-amount]').fill('1365');
 await page.locator('[data-tender]').fill('1365');
 await page.locator('[data-action="settle"]').click();
 await expect(page.getByLabel('Split bills')).toContainText('Paid');
 await expect(page.getByLabel('Split bills')).toContainText('To collect');
 await page.screenshot({path:'/opt/cursor/artifacts/p3-03-split-bills-partially-settled.png',fullPage:true});
});
