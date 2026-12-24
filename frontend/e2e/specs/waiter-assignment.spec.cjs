const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const tenantId='10000000-0000-0000-0000-000000000001';
const outlet='30000000-0000-0000-0000-000000000001';
const session='50000000-0000-0000-0000-000000000001';
const tableId='40000000-0000-0000-0000-000000000001';
const waiterId='73000000-0000-0000-0000-000000000001';
const category={id:'60000000-0000-0000-0000-000000000001',tenantId,name:'Mains',isActive:true,archivedAt:null,sortOrder:0};
const dishes=[
 {id:'70000000-0000-0000-0000-000000000001',tenantId,categoryId:category.id,name:'Paneer',description:null,dietaryType:'veg',basePrice:125,isAvailable:true,archivedAt:null,outletOverrides:[],variants:[],modifierGroups:[]},
];
const waiters=[{memberId:waiterId,name:'Meera',role:'waiter'}];

function ticket(waiter){
 return {sessionId:session,sessionOpen:true,billIssued:false,ticketVersion:1,subtotal:125,unsentDraftCount:0,
  waiterMemberId:waiter?waiterId:null,waiterName:waiter?'Meera':null,
  rounds:[{orderId:'80000000-0000-0000-0000-000000000001',kotNumber:1,status:'confirmed',sentBy:'u',sentAt:'2026-12-20T10:00:00Z',
   kitchenTickets:[{id:'81000000-0000-0000-0000-000000000001',stationId:'82000000-0000-0000-0000-000000000001',stationName:'Hot kitchen',status:'queued',version:0}],
   prints:[],cancellations:[],
   lines:[{itemId:'90000000-0000-0000-0000-000000000001',menuItemId:dishes[0].id,variantId:null,itemName:'Paneer',variantName:null,quantity:1,notes:null,modifiers:[],modifierOptionIds:[],lineTotal:125,kitchenStatus:'queued'}]}]};
}

test('ticket header assigns a waiter and the floor bill panel shows the name',async({context,page})=>{
  let assigned=false;
  const table=()=>({tableId,areaId:'main',areaName:'Main',label:'T1',seats:4,status:'occupied',version:1,sessionId:session,guestCount:2,
    waiterMemberId:assigned?waiterId:null,waiterName:assigned?'Meera':null});
  await installOwner(context,{scopedHandler:async({route,url,respond})=>{
    const path=url.pathname,method=route.request().method();
    const send=async(data,status=200)=>{await respond(data,status);return true;};
    if(method==='GET'&&path==='/api/tenants/current/dining/waiters')return send(waiters);
    if(method==='GET'&&path==='/api/tenants/current/live-tables')return send([table()]);
    if(method==='GET'&&path==='/api/tenants/current/live-tables/'+tableId)return send(table());
    if(method==='GET'&&path==='/api/tenants/current/dining/sessions/'+session+'/ticket')return send(ticket(assigned));
    if(method==='PUT'&&path==='/api/tenants/current/dining/sessions/'+session+'/waiter'){
      assigned=route.request().postDataJSON().memberId===waiterId;
      return send(ticket(assigned));
    }
    if(method==='GET'&&path==='/api/tenants/current/menu/categories')return send([category]);
    if(method==='GET'&&path==='/api/tenants/current/menu/items')return send(dishes);
    if(method==='GET'&&path==='/api/tenants/current/orders/effective-prices')return send({variants:[],options:[]});
    if(method==='GET'&&path==='/api/tenants/current/menu/favourites')return send({available:false,itemIds:[]});
    if(method==='GET'&&path==='/api/tenants/current/live-tables/customer-capture')return send({mode:'off'});
    if(method==='GET'&&path==='/api/tenants/current/live-tables/sessions/'+session+'/customer')return send({customer:null});
    if(method==='POST'&&path==='/api/tenants/current/orders/session-summaries')
      return send([{sessionId:session,currency:'INR',draftCount:0,confirmedCount:1,cancelledCount:0,completedCount:0,draftSubtotal:0,confirmedSubtotal:125,billIssued:false,openedAt:new Date().toISOString()}]);
    if(method==='GET'&&path==='/api/tenants/current/billing/sessions/'+session+'/bill-request')return send({status:'none'});
    if(method==='GET'&&path==='/api/tenants/current/billing/sessions/'+session+'/estimate')return send({confirmedPayableMinor:13125,draftSubtotalMinor:0});
    return false;
  }});
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/ticket/session/'+session+'?outlet='+outlet);
  await expect(page.getByLabel('Waiter or captain')).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/waiter-picker-ticket.png',fullPage:true});
  await page.getByLabel('Waiter or captain').selectOption(waiterId);
  await expect(page.getByLabel('Waiter or captain')).toHaveValue(waiterId);
  await page.goto('/live-tables?outlet='+outlet);
  await expect(page.getByText('Meera')).toBeVisible();
  await page.getByRole('button',{name:'View bill for table T1'}).click();
  await expect(page.getByRole('complementary',{name:'Bill for table T1'})).toContainText('Waiter Meera');
  await page.screenshot({path:'/opt/cursor/artifacts/waiter-floor-view-bill.png',fullPage:true});
});

test('sales by waiter is listed on Reports',async({context,page})=>{
  await installOwner(context,{scopedHandler:async({route,url,respond})=>{
    if(url.pathname==='/api/tenants/current/reports/sales'){
      return respond({from:url.searchParams.get('from'),to:url.searchParams.get('to'),report:{
        from:url.searchParams.get('from'),to:url.searchParams.get('to'),outletId:outlet,
        settledBillCount:1,settledBillTotalMinor:36500,settledLineTotalMinor:36540,settledRoundingMinor:-40,
        issuedBillCount:1,issuedTaxableMinor:34800,issuedTaxMinor:1740,issuedRoundingMinor:-40,issuedTotalMinor:36500,
        discountMinor:1200,discountedBillCount:1,
        items:[{name:'Dal Makhani',variantName:null,quantity:1,taxableMinor:24000,taxMinor:1200,amountMinor:25200},{name:'Butter Naan',variantName:null,quantity:2,taxableMinor:10800,taxMinor:540,amountMinor:11340}],
        categories:[{name:'Mains',quantity:3,amountMinor:36540}],
        gst:[{rateBps:500,taxableMinor:34800,cgstMinor:870,sgstMinor:870,igstMinor:0,taxMinor:1740}],
        gstCgstMinor:870,gstSgstMinor:870,gstIgstMinor:0,
        payments:[{method:'cash',count:1,amountMinor:36500}],paymentTotalMinor:36500,dueCollectedMinor:0,dueCollectedCount:0,
        corrections:[],correctionsReady:true,duesReady:true,
        waiters:[{name:'Meera',count:1,amountMinor:36500}],
        channels:[{name:'In-house',count:1,amountMinor:36500}]
      }}),true;
    }
  }});
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/reports');
  await page.getByRole('tab',{name:'Sales by waiter'}).click();
  await expect(page.getByRole('cell',{name:'Meera'})).toBeVisible();
  await expect(page.getByText('Waiter total')).toContainText('₹365.00');
  await page.screenshot({path:'/opt/cursor/artifacts/reports-sales-by-waiter.png',fullPage:true});
});
