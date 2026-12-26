const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const tenantId='10000000-0000-0000-0000-000000000001';
const outlet='30000000-0000-0000-0000-000000000001';
const session='50000000-0000-0000-0000-000000000001';
const tableId='40000000-0000-0000-0000-000000000001';
const stationId='82000000-0000-0000-0000-000000000001';
const ticketId='81000000-0000-0000-0000-000000000001';
const category={id:'60000000-0000-0000-0000-000000000001',tenantId,name:'Mains',isActive:true,archivedAt:null,sortOrder:0};
const dish={id:'70000000-0000-0000-0000-000000000001',tenantId,categoryId:category.id,name:'Paneer',description:null,dietaryType:'veg',basePrice:125,isAvailable:true,archivedAt:null,outletOverrides:[],variants:[],modifierGroups:[]};
const table={tableId,areaId:'main',areaName:'Main',label:'T1',seats:4,status:'occupied',version:1,sessionId:session,guestCount:2};
const requestId='a1000000-0000-4000-8000-000000000001';
const revision='A'.repeat(64);
const fingerprint='b'.repeat(64);

function emptyTicket(){
  return {sessionId:session,sessionOpen:true,billIssued:false,ticketVersion:0,subtotal:0,unsentDraftCount:0,rounds:[]};
}
function sentTicket(line){
  return {sessionId:session,sessionOpen:true,billIssued:false,ticketVersion:1,subtotal:line.lineTotal,unsentDraftCount:0,
    rounds:[{orderId:line.orderId,kotNumber:1,status:'confirmed',sentBy:'u',sentAt:'2026-12-24T10:00:00Z',
      kitchenTickets:[{id:ticketId,stationId,stationName:'Tandoor',status:'queued',version:0}],
      prints:[],cancellations:[],
      lines:[{itemId:line.itemId,menuItemId:'00000000-0000-0000-0000-000000000000',variantId:null,itemName:line.itemName,variantName:null,quantity:line.quantity,notes:null,modifiers:[],modifierOptionIds:[],lineTotal:line.lineTotal,kitchenStatus:'queued'}]}]};
}

test('staff add an open item that appears on the KOT, bill and reports',async({context,page})=>{
  let sent=null;
  await installOwner(context,{scopedHandler:async({route,url,respond})=>{
    const path=url.pathname,method=route.request().method();
    const send=async(data,status=200)=>{await respond(data,status);return true;};
    if(method==='GET'&&path==='/api/tenants/current/live-tables')return send([table]);
    if(method==='GET'&&path==='/api/tenants/current/dining/sessions/'+session+'/ticket')return send(sent?sentTicket(sent):emptyTicket());
    if(method==='GET'&&path==='/api/tenants/current/menu/categories')return send([category]);
    if(method==='GET'&&path==='/api/tenants/current/menu/items')return send([dish]);
    if(method==='GET'&&path==='/api/tenants/current/orders/effective-prices')return send({variants:[],options:[]});
    if(method==='GET'&&path==='/api/tenants/current/menu/favourites')return send({available:false,itemIds:[]});
    if(method==='GET'&&path==='/api/tenants/current/kitchen-stations')return send([{id:stationId,tenantId,outletId:outlet,name:'Tandoor',sortOrder:0,isActive:true,createdAt:'2026-12-24T00:00:00Z',updatedAt:'2026-12-24T00:00:00Z'}]);
    if(method==='GET'&&path==='/api/tenants/current/dining/waiters')return send([]);
    if(method==='GET'&&path==='/api/tenants/current/live-tables/customer-capture')return send({mode:'off'});
    if(method==='GET'&&path==='/api/tenants/current/live-tables/sessions/'+session+'/customer')return send({customer:null});
    if(method==='POST'&&path==='/api/tenants/current/orders/session-summaries')
      return send([{sessionId:session,currency:'INR',draftCount:0,confirmedCount:sent?1:0,cancelledCount:0,completedCount:0,draftSubtotal:0,confirmedSubtotal:sent?sent.lineTotal:0,billIssued:false,openedAt:new Date().toISOString()}]);
    if(method==='POST'&&path==='/api/tenants/current/dining/sessions/'+session+'/rounds'){
      const body=route.request().postDataJSON();
      const line=body.lines[0];
      sent={orderId:body.roundId,itemId:line.lineId,itemName:line.openItemName,quantity:line.quantity,lineTotal:line.unitPrice*line.quantity};
      return send({replayed:false,ticket:sentTicket(sent)},201);
    }
    if(method==='GET'&&path==='/api/tenants/current/kot/tickets'){
      const status=url.searchParams.get('status');
      const tickets=sent&&status==='queued'?[{id:ticketId,stationId,stationName:'Tandoor',status:'queued',version:0}]:[];
      return send({tickets,offset:0,limit:20,hasMore:false});
    }
    if(method==='GET'&&path==='/api/tenants/current/kot/tickets/'+ticketId)
      return send({ticket:{id:ticketId,stationId,stationName:'Tandoor',status:'queued',version:0},orderId:sent.orderId,sessionId:session,kotNumber:1,placeLabel:'T1',sentAt:'2026-12-24T10:00:00Z',
        lines:[{id:sent.itemId,itemName:sent.itemName,variantName:null,quantity:sent.quantity,notes:null,modifiers:[]}]});
    if(method==='GET'&&path==='/api/tenants/current/billing-rules')return send({roundToRupee:false,cashierDiscountLimitBps:0,cashierDiscountCapMinor:null,configured:true});
    if(method==='GET'&&path==='/api/tenants/current/billing/sessions/'+session+'/bill-request')return send({status:'none',revision:null,billId:null});
    if(method==='GET'&&path==='/api/tenants/current/billing/sessions/'+session+'/estimate')return send({revision,confirmedPayableMinor:18900,draftSubtotalMinor:0});
    if(method==='POST'&&path==='/api/tenants/current/billing/sessions/'+session+'/bill-request')return send({requestId,status:'ready'});
    if(method==='POST'&&path==='/api/tenants/current/billing/sessions/'+session+'/preview')
      return send({requestId,revision,previewFingerprint:fingerprint,totals:{totalMinor:18900,taxableMinor:18000,taxMinor:900,roundingMinor:0,subtotalMinor:18000,discountMinor:0},
        lines:[{orderId:sent.orderId,line:{orderItemId:sent.itemId,itemName:sent.itemName,quantity:sent.quantity,unitMinor:18000,totalMinor:18900,taxComponents:[{code:'CGST',rateBps:250,amountMinor:450},{code:'SGST',rateBps:250,amountMinor:450}]}}]});
    if(method==='GET'&&path==='/api/tenants/current/reports/sales'){
      return send({from:url.searchParams.get('from'),to:url.searchParams.get('to'),report:{
        from:url.searchParams.get('from'),to:url.searchParams.get('to'),outletId:outlet,
        settledBillCount:1,settledBillTotalMinor:18900,settledLineTotalMinor:18900,settledRoundingMinor:0,
        issuedBillCount:1,issuedTaxableMinor:18000,issuedTaxMinor:900,issuedRoundingMinor:0,issuedTotalMinor:18900,
        discountMinor:0,discountedBillCount:0,
        items:[{name:'Chef special',variantName:null,quantity:1,taxableMinor:18000,taxMinor:900,amountMinor:18900}],
        categories:[{name:'Open items',quantity:1,amountMinor:18900}],
        gst:[{rateBps:500,taxableMinor:18000,cgstMinor:450,sgstMinor:450,igstMinor:0,taxMinor:900}],
        gstCgstMinor:450,gstSgstMinor:450,gstIgstMinor:0,
        payments:[{method:'cash',count:1,amountMinor:18900}],paymentTotalMinor:18900,dueCollectedMinor:0,dueCollectedCount:0,
        corrections:[],correctionsReady:true,duesReady:true,waiters:[{name:'Unassigned',count:1,amountMinor:18900}],
        channels:[{name:'In-house',count:1,amountMinor:18900}]
      }});
    }
    return false;
  }});
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/ticket/session/'+session+'?outlet='+outlet);
  await expect(page.getByRole('button',{name:'Open item'})).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/open-item-ticket-action.png',fullPage:true});
  await page.getByRole('button',{name:'Open item'}).click();
  await expect(page.getByRole('heading',{name:'Open item'})).toBeVisible();
  await page.getByRole('textbox',{name:'Name',exact:true}).fill('Chef special');
  await page.getByLabel('Price for one (₹)').fill('180');
  await page.getByLabel('Kitchen station').selectOption(stationId);
  await expect(page.getByLabel('Kitchen station')).toHaveValue(stationId);
  await page.screenshot({path:'/opt/cursor/artifacts/open-item-dialog.png',fullPage:true});
  await page.getByRole('button',{name:'Add to order'}).click();
  await expect(page.locator('.tk-line').filter({hasText:'Chef special'})).toBeVisible();
  await page.getByRole('button',{name:'KOT',exact:true}).click();
  await expect(page.getByText('KOT #1')).toBeVisible();
  await expect(page.getByText('Chef special')).toBeVisible();
  await page.goto('/kitchen');
  await expect(page.getByRole('region',{name:'New',exact:true})).toContainText('1 × Chef special');
  await expect(page.getByRole('region',{name:'New',exact:true})).toContainText('Tandoor');
  await page.screenshot({path:'/opt/cursor/artifacts/open-item-kot.png',fullPage:true});
  await page.goto('/ticket/session/'+session+'?outlet='+outlet+'&bill=1');
  await expect(page.getByText('Chef special',{exact:true}).first()).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/open-item-bill.png',fullPage:true});
  await page.goto('/reports');
  await page.getByRole('button',{name:'Show reports'}).click();
  await expect(page.getByRole('cell',{name:'Chef special'})).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/open-item-reports.png',fullPage:true});
  await page.getByRole('tab',{name:'Category-wise'}).click();
  await expect(page.getByRole('cell',{name:'Open items'})).toBeVisible();
});

test('a waiter without the open item grant cannot see the action',async({context,page})=>{
  await installOwner(context,{role:'waiter',permissions:['tenant:read','tables:read','orders:read','orders:create','orders:update','kot:read','kot:create','menu:read','guests:read'],
    scopedHandler:async({route,url,respond})=>{
      const path=url.pathname,method=route.request().method();
      const send=async(data,status=200)=>{await respond(data,status);return true;};
      if(method==='GET'&&path==='/api/tenants/current/live-tables')return send([table]);
      if(method==='GET'&&path==='/api/tenants/current/dining/sessions/'+session+'/ticket')return send(emptyTicket());
      if(method==='GET'&&path==='/api/tenants/current/menu/categories')return send([category]);
      if(method==='GET'&&path==='/api/tenants/current/menu/items')return send([dish]);
      if(method==='GET'&&path==='/api/tenants/current/orders/effective-prices')return send({variants:[],options:[]});
      if(method==='GET'&&path==='/api/tenants/current/menu/favourites')return send({available:false,itemIds:[]});
      if(method==='GET'&&path==='/api/tenants/current/dining/waiters')return send([]);
      if(method==='GET'&&path==='/api/tenants/current/live-tables/customer-capture')return send({mode:'off'});
      if(method==='GET'&&path==='/api/tenants/current/live-tables/sessions/'+session+'/customer')return send({customer:null});
      if(method==='POST'&&path==='/api/tenants/current/orders/session-summaries')
        return send([{sessionId:session,currency:'INR',draftCount:0,confirmedCount:0,cancelledCount:0,completedCount:0,draftSubtotal:0,confirmedSubtotal:0,billIssued:false,openedAt:new Date().toISOString()}]);
      return false;
    }});
  await page.goto('/ticket/session/'+session+'?outlet='+outlet);
  await expect(page.getByRole('button',{name:'KOT',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Open item'})).toHaveCount(0);
});
